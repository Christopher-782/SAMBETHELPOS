-- 3.1.9 regression: run only after 019 as DB owner on staging; internal routine tests pre-approval behavior. New workflow is tested separately.
-- STAGING ONLY. Requires an active Auth-linked director. All fixtures roll back.
begin;
do $$
declare actor uuid; loc uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); token text:=replace(gen_random_uuid()::text,'-',''); inv uuid; item uuid; r jsonb; patch jsonb; expected timestamptz; request_id uuid:=gen_random_uuid(); blocked boolean; n numeric; v text; before_delivery timestamptz;
begin
 select id into actor from public.app_users where role='director' and is_active and auth_user_id is not null limit 1;
 if actor is null then raise exception 'Staging test requires active director'; end if;
 insert into public.locations(id,name,code,type,address) values(loc,'Amendment fixture '||token,'AM-'||upper(left(token,12)),'Superstore','Staging only');
 insert into public.products(id,name,sku,unit,cost_price,selling_price) values(product,'Amendment product '||token,'AM-'||token,'piece',100,150);
 r:=public.app_save_purchase_invoice_v2(null,jsonb_build_object('locationId',loc,'supplierName','Amendment supplier '||token,'paymentTerm','sales70','paymentMethod','credit'),jsonb_build_array(jsonb_build_object('productId',product,'productName','Amendment product','sku','AM-'||token,'unit','piece','quantity',10,'unitCost',100)),actor,gen_random_uuid()::text);
 inv:=(r->>'id')::uuid;perform public.post_purchase_invoice(inv,actor);
 select updated_at,posted_at into expected,before_delivery from public.purchase_invoices where id=inv;
 select id into item from public.purchase_invoice_items where invoice_id=inv;
 patch:=jsonb_build_object('notes','Corrected delivered quantity','items',jsonb_build_array(jsonb_build_object('id',item,'quantity',12,'unitCost',110,'lineDiscount',0)),'discountAmount',0,'taxAmount',10);
 perform public.amend_posted_invoice(inv,actor,request_id,expected,'Supplier quantity correction',patch);
 r:=public.amend_posted_invoice(inv,actor,request_id,expected,'Supplier quantity correction',patch);
 if r->>'replay'<>'true' then raise exception 'Expected amendment replay'; end if;
 if not exists(select 1 from public.purchase_invoices where id=inv and total_amount=1330 and status='posted' and posted_at=before_delivery) then raise exception 'Incorrect invoice total or delivery date'; end if;
 if not exists(select 1 from public.stocks where product_id=product and location_id=loc and quantity_in_stock=12 and average_cost=110) then raise exception 'Incorrect stock/valuation'; end if;
 if not exists(select 1 from public.invoice_stock_lots where invoice_item_id=item and quantity=12 and origin_quantity=12) then raise exception 'Incorrect invoice lot'; end if;
 if (select count(*) from public.invoice_amendments where invoice_id=inv)<>1 or (select count(*) from public.stock_movements where type='invoice_amendment' and product_id=product)<>1 then raise exception 'Duplicate amendment'; end if;
 blocked:=false;begin perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected-interval '1 second','Stale correction','{"notes":"stale"}'::jsonb);exception when serialization_failure then blocked:=true;end;if not blocked then raise exception 'Stale amendment accepted';end if;
 perform public.app_create_sale_v2(loc,jsonb_build_array(jsonb_build_object('productId',product,'quantity',9)),0,0,'cash',1350,'','','','',actor,gen_random_uuid()::text);
 select sales_percent,eligibility into n,v from public.invoice_monitoring where id=inv;
 if n is distinct from 75 or v is distinct from 'due' then raise exception 'Amended quantity threshold wrong: %, %',n,v;end if;
 select updated_at into expected from public.purchase_invoices where id=inv;
 blocked:=false;begin perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected,'Cannot amend sold stock',jsonb_set(patch,'{items,0,quantity}','13'::jsonb));exception when others then if sqlerrm not like '%Stock activity after receipt%' then raise;end if;blocked:=true;end;if not blocked then raise exception 'Sold invoice financial amendment accepted';end if;
 perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected,'Supplier agreed new SOR terms','{"paymentTerm":"sor90","notes":"SOR agreed"}'::jsonb);
 select eligibility into v from public.invoice_monitoring where id=inv;if v is distinct from 'not_due' then raise exception 'Term amendment not reflected';end if;
 perform public.app_create_sale_v2(loc,jsonb_build_array(jsonb_build_object('productId',product,'quantity',2)),0,0,'cash',300,'','','','',actor,gen_random_uuid()::text);
 r:=public.supplier_payment_queue(array[loc],actor,'actionable',1,20);
 if (r->>'total')::integer<>1 or (r->'summary'->>'due')::numeric<>1330 then raise exception 'Payment queue totals incorrect: %',r;end if;
 perform public.record_supplier_payment_internal(inv,100,'cash','amendment-test',actor);
 select updated_at into expected from public.purchase_invoices where id=inv;
 blocked:=false;begin perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected,'Attempt to change paid term','{"paymentTerm":"delivery"}'::jsonb);exception when others then if sqlerrm not like '%Payment terms cannot change after payment%' then raise;end if;blocked:=true;end;if not blocked then raise exception 'Paid term amendment accepted';end if;
 perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected,'Correct reference after payment','{"supplierInvoiceNumber":"CORRECTED"}'::jsonb);
 if not exists(select 1 from public.purchase_invoices where id=inv and amount_paid=100 and supplier_invoice_number='CORRECTED') then raise exception 'Payment record changed unexpectedly';end if;
 if exists(select 1 from public.stocks s where s.location_id=loc and s.quantity_in_stock<>(select coalesce(sum(l.quantity),0) from public.invoice_stock_lots l where l.location_id=s.location_id and l.product_id=s.product_id)) then raise exception 'Stock reconciliation failed';end if;
 raise notice 'PASS: posted amendments, audit, replay, stock, valuation, stale write, sales thresholds, payment queue and paid invoice protection';
end $$;
rollback;
