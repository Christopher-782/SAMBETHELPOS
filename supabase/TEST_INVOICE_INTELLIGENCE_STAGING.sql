-- 3.1.9 regression: run only after 019 as DB owner on staging; internal routine tests pre-approval behavior. New workflow is tested separately.
-- Run ONLY on a staging database after migration 012. All test records roll back.
-- Requires at least one active director linked to auth.users. No live payments are made.
begin;
do $$
declare actor uuid; loc1 uuid:=gen_random_uuid(); loc2 uuid:=gen_random_uuid(); carton uuid:=gen_random_uuid(); piece uuid:=gen_random_uuid(); rule_id uuid; inv uuid; inv2 uuid; inv3 uuid; inv4 uuid; sale uuid; transfer uuid; token text:=replace(gen_random_uuid()::text,'-',''); r jsonb; v text; n numeric; blocked boolean; item jsonb; header jsonb;
begin
 select id into actor from public.app_users where role='director' and is_active and auth_user_id is not null limit 1;
 if actor is null then raise exception 'Staging test needs an active director account'; end if;
 insert into public.locations(id,name,code,type,address) values (loc1,'Invoice Test A '||token,'T-A-'||upper(left(token,12)),'Superstore','Staging only'),(loc2,'Invoice Test B '||token,'T-B-'||upper(left(token,12)),'Superstore','Staging only');
 insert into public.products(id,name,sku,unit,cost_price,selling_price) values(carton,'Test carton '||token,'C-'||token,'carton',100,150),(piece,'Test piece '||token,'P-'||token,'piece',10,15);
 -- 2 units of unattributed opening stock; new invoice contains 10 cartons.
 perform public.app_adjust_stock(carton,loc1,'increase',2,0,null,'Test opening stock',actor);
 header:=jsonb_build_object('locationId',loc1,'supplierName','Test Supplier '||token,'paymentTerm','sales70','paymentMethod','credit');
 item:=jsonb_build_array(jsonb_build_object('productId',carton,'productName','Test carton','sku','C-'||token,'unit','carton','quantity',10,'unitCost',100));
 r:=public.app_save_purchase_invoice_v2(null,header,item,actor,gen_random_uuid()::text); inv:=(r->>'id')::uuid;
 perform public.post_purchase_invoice(inv,actor);
 select eligibility into v from public.invoice_monitoring where id=inv; if v is distinct from 'not_due' then raise exception 'Initial 70%% eligibility failed: %',v; end if;
 blocked:=false; begin perform public.record_supplier_payment_internal(inv,100,'cash','early',actor); exception when others then if sqlerrm not like '%not eligible%' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'Early payment was accepted'; end if;
 -- 2 opening + 6 tracked cartons sold. Only 60% attributed to this invoice.
 r:=public.app_create_sale_v2(loc1,jsonb_build_array(jsonb_build_object('productId',carton,'quantity',8)),0,0,'cash',1200,'','','','',actor,gen_random_uuid()::text);
 select sales_percent into n from public.invoice_monitoring where id=inv; if n is distinct from 60 then raise exception 'FIFO opening stock test failed: %',n; end if;
 -- Transfer 2 of the 4 remaining tracked cartons; no sale progress change.
 r:=public.app_create_transfer(loc1,loc2,jsonb_build_array(jsonb_build_object('productId',carton,'quantity',2)),'Staging transfer',actor); transfer:=(r->>'id')::uuid;
 perform public.app_accept_transfer(transfer,'Test acceptance',actor);
 select sales_percent into n from public.invoice_monitoring where id=inv; if n is distinct from 60 then raise exception 'Transfer counted as sale: %',n; end if;
 -- Convert one transferred carton to 10 pieces; selling those pieces is 1 original carton = 70%.
 insert into public.product_conversion_rules(carton_product_id,piece_product_id,pieces_per_carton) values(carton,piece,10) returning id into rule_id;
 perform public.convert_product_stock(rule_id,loc2,'carton_to_pieces',1,'Test conversion',actor);
 r:=public.app_create_sale_v2(loc2,jsonb_build_array(jsonb_build_object('productId',piece,'quantity',10)),0,0,'cash',150,'','','','',actor,gen_random_uuid()::text); sale:=(r->>'id')::uuid;
 select sales_percent,eligibility into n,v from public.invoice_monitoring where id=inv; if n is distinct from 70 or v is distinct from 'due' then raise exception '70%% / conversion threshold failed: %, %',n,v; end if;
 perform public.app_void_sale(sale,'Test sale void',actor);
 select sales_percent,eligibility into n,v from public.invoice_monitoring where id=inv; if n is distinct from 60 or v is distinct from 'not_due' then raise exception 'Sale reversal failed: %, %',n,v; end if;
 r:=public.app_create_sale_v2(loc2,jsonb_build_array(jsonb_build_object('productId',piece,'quantity',10)),0,0,'cash',150,'','','','',actor,gen_random_uuid()::text);
 perform public.record_supplier_payment_internal(inv,200,'cash','test-payment',actor);
 perform public.record_supplier_payment_internal(inv,200,'cash','test-payment',actor);
 select amount_paid into n from public.purchase_invoices where id=inv; if n is distinct from 200 then raise exception 'Duplicate payment test failed: %',n; end if;
 -- New SOR invoice at distinct SKU/location with no older stock after selling the previous remaining carton.
 -- Use a new product so its sold quantity is unambiguous.
 insert into public.products(id,name,sku,unit,cost_price,selling_price) values(gen_random_uuid(),'SOR fixture '||token,'S-'||token,'piece',1,2) returning id into piece;
 header:=header||jsonb_build_object('paymentTerm','sor90','locationId',loc1);
 item:=jsonb_build_array(jsonb_build_object('productId',piece,'productName','SOR test','sku','S-'||token,'unit','piece','quantity',10,'unitCost',1));
 r:=public.app_save_purchase_invoice_v2(null,header,item,actor,gen_random_uuid()::text); inv2:=(r->>'id')::uuid;
 perform public.post_purchase_invoice(inv2,actor);
 perform public.app_create_sale_v2(loc1,jsonb_build_array(jsonb_build_object('productId',piece,'quantity',8)),0,0,'cash',16,'','','','',actor,gen_random_uuid()::text);
 select eligibility into v from public.invoice_monitoring where id=inv2; if v is distinct from 'not_due' then raise exception 'SOR due too early'; end if;
 perform public.app_create_sale_v2(loc1,jsonb_build_array(jsonb_build_object('productId',piece,'quantity',1)),0,0,'cash',2,'','','','',actor,gen_random_uuid()::text);
 select eligibility into v from public.invoice_monitoring where id=inv2; if v is distinct from 'due' then raise exception 'SOR 90%% threshold failed'; end if;
 r:=public.app_save_purchase_invoice_v2(null,header||jsonb_build_object('paymentTerm','delivery'),item,actor,gen_random_uuid()::text); inv3:=(r->>'id')::uuid;
 select eligibility into v from public.invoice_monitoring where id=inv3; if v is distinct from 'awaiting_delivery' then raise exception 'POD draft eligibility failed'; end if;
 perform public.post_purchase_invoice(inv3,actor); select eligibility into v from public.invoice_monitoring where id=inv3; if v is distinct from 'due' then raise exception 'POD delivery eligibility failed'; end if;
 r:=public.app_save_purchase_invoice_v2(null,header||jsonb_build_object('paymentTerm','timeline','paymentDuration',2,'paymentPeriod','weeks'),item,actor,gen_random_uuid()::text); inv4:=(r->>'id')::uuid;
 perform public.post_purchase_invoice(inv4,actor); select eligibility into v from public.invoice_monitoring where id=inv4; if v is distinct from 'not_due' then raise exception 'Timeline prematurely due'; end if;
 if not exists(select 1 from public.purchase_invoices where id=inv4 and due_date=posted_at+interval '14 days') then raise exception 'Timeline weeks calculation failed'; end if;
 if exists(select 1 from public.stocks s where s.location_id in (loc1,loc2) and s.quantity_in_stock<>(select coalesce(sum(l.quantity),0) from public.invoice_stock_lots l where l.location_id=s.location_id and l.product_id=s.product_id)) then raise exception 'Physical stock / invoice lots mismatch'; end if;
 raise notice 'PASS: FIFO opening stock, 70%%, SOR 90%%, POD, timeline, transfer, conversion, void, duplicate and early payment, and reconciliation.';
end $$;
rollback;
