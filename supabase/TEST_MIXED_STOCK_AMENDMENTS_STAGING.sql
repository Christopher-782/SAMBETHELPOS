-- STAGING ONLY: requires active Auth-linked director. Fixtures rolled back.
begin;
do $$
declare actor uuid; loc uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); sold_product uuid:=gen_random_uuid(); token text:=replace(gen_random_uuid()::text,'-',''); inv uuid; older uuid; newer uuid; item uuid; sold_item uuid; r jsonb; patch jsonb; expected timestamptz; req uuid:=gen_random_uuid(); blocked boolean; before_q numeric; after_q numeric; avg_cost numeric; sale_percent numeric;
begin
 select id into actor from public.app_users where role='director' and is_active and auth_user_id is not null limit 1;
 if actor is null then raise exception 'Staging test requires active director'; end if;
 insert into public.locations(id,name,code,type,address) values(loc,'Mixed stock fixture '||token,'MX-'||upper(left(token,12)),'Superstore','Staging only');
 insert into public.products(id,name,sku,unit,cost_price,selling_price) values(product,'Mixed test Pepsi '||token,'MX-'||token,'piece',300,500),(sold_product,'Mixed test sold '||token,'MS-'||token,'piece',100,150);
 r:=public.app_save_purchase_invoice_v2(null,jsonb_build_object('locationId',loc,'supplierName','Older supplier '||token,'paymentTerm','sales70','paymentMethod','credit'),jsonb_build_array(jsonb_build_object('productId',product,'productName','Mixed test Pepsi','sku','MX-'||token,'unit','piece','quantity',50,'unitCost',300)),actor,gen_random_uuid()::text);
 older:=(r->>'id')::uuid;perform public.post_purchase_invoice(older,actor);
 r:=public.app_save_purchase_invoice_v2(null,jsonb_build_object('locationId',loc,'supplierName','Target supplier '||token,'paymentTerm','sales70','paymentMethod','credit'),jsonb_build_array(jsonb_build_object('productId',product,'productName','Mixed test Pepsi','sku','MX-'||token,'unit','piece','quantity',100,'unitCost',350),jsonb_build_object('productId',sold_product,'productName','Mixed test sold','sku','MS-'||token,'unit','piece','quantity',10,'unitCost',100)),actor,gen_random_uuid()::text);
 inv:=(r->>'id')::uuid;perform public.post_purchase_invoice(inv,actor);
 r:=public.app_save_purchase_invoice_v2(null,jsonb_build_object('locationId',loc,'supplierName','Newer supplier '||token,'paymentTerm','sales70','paymentMethod','credit'),jsonb_build_array(jsonb_build_object('productId',product,'productName','Mixed test Pepsi','sku','MX-'||token,'unit','piece','quantity',50,'unitCost',400)),actor,gen_random_uuid()::text);
 newer:=(r->>'id')::uuid;perform public.post_purchase_invoice(newer,actor);
 perform public.app_create_sale_v2(loc,jsonb_build_array(jsonb_build_object('productId',sold_product,'quantity',1)),0,0,'cash',150,'','','','',actor,gen_random_uuid()::text);
 select id into item from public.purchase_invoice_items where invoice_id=inv and product_id=product;
 select id into sold_item from public.purchase_invoice_items where invoice_id=inv and product_id=sold_product;
 select updated_at into expected from public.purchase_invoices where id=inv;
 select quantity_in_stock,average_cost into before_q,avg_cost from public.stocks where product_id=product and location_id=loc;
 if before_q<>200 or abs(avg_cost-350)>0.0001 then raise exception 'Unexpected mixed-stock fixture %, %',before_q,avg_cost;end if;
 patch:=jsonb_build_object('items',jsonb_build_array(jsonb_build_object('id',item,'quantity',120,'unitCost',360,'lineDiscount',0),jsonb_build_object('id',sold_item,'quantity',10,'unitCost',100,'lineDiscount',0)),'discountAmount',0,'taxAmount',0);
 perform public.amend_posted_invoice(inv,actor,req,expected,'Mixed stock delivery and price correction',patch);
 r:=public.amend_posted_invoice(inv,actor,req,expected,'Mixed stock delivery and price correction',patch);
 if r->>'replay'<>'true' then raise exception 'Expected duplicate request replay';end if;
 select quantity_in_stock,average_cost into after_q,avg_cost from public.stocks where product_id=product and location_id=loc;
 if after_q<>220 or abs(avg_cost-355.4545)>0.0001 then raise exception 'Wrong mixed stock quantity or average %, %',after_q,avg_cost;end if;
 if not exists(select 1 from public.stocks where product_id=product and location_id=loc and last_purchase_price=400) or not exists(select 1 from public.products where id=product and cost_price=400 and last_purchase_price=400) then raise exception 'Newer receipt prices overwritten';end if;
 if not exists(select 1 from public.invoice_stock_lots where invoice_item_id=item and quantity=120 and origin_quantity=120) then raise exception 'Target lot not corrected';end if;
 if (select sum(l.quantity) from public.invoice_stock_lots l join public.purchase_invoice_items i on i.id=l.invoice_item_id where i.invoice_id in(older,newer))<>100 then raise exception 'Other invoice lots changed';end if;
 if not exists(select 1 from public.purchase_invoices where id=inv and total_amount=44200) then raise exception 'Wrong invoice total';end if;
 if not exists(select 1 from public.invoice_item_performance where item_id=sold_item and received_quantity=10 and sold_quantity=1 and remaining_quantity=9) then raise exception 'Unchanged sold product corrupted';end if;
 select sales_percent into sale_percent from public.invoice_monitoring where id=inv;
 if sale_percent is null or abs(sale_percent-100.0/130)>0.0002 then raise exception 'Wrong payment sales percentage %',sale_percent;end if;
 if not exists(select 1 from public.invoice_amendments where invoice_id=inv and request_id=req and jsonb_array_length(before_state->'stockValuation')=1 and jsonb_array_length(after_state->'stockValuation')=1) then raise exception 'Missing stock valuation audit';end if;
 if (select count(*) from public.stock_movements where product_id=product and type='invoice_amendment')<>1 then raise exception 'Duplicate movement';end if;
 select updated_at into expected from public.purchase_invoices where id=inv;
 blocked:=false;
 begin
  perform public.amend_posted_invoice(inv,actor,gen_random_uuid(),expected,'Reject consumed product change',jsonb_set(jsonb_set(patch,'{items,0,quantity}','121'::jsonb),'{items,1,quantity}','11'::jsonb));
 exception when others then if sqlerrm not like '%Stock activity after receipt%' then raise;end if;blocked:=true;end;
 if not blocked then raise exception 'Consumed stock amendment accepted';end if;
 if not exists(select 1 from public.stocks where product_id=product and location_id=loc and quantity_in_stock=220) or (select count(*) from public.invoice_amendments where invoice_id=inv)<>1 then raise exception 'Failed amendment did not roll back';end if;
 if exists(select 1 from public.stocks s where s.location_id=loc and s.quantity_in_stock<>(select coalesce(sum(l.quantity),0) from public.invoice_stock_lots l where l.location_id=s.location_id and l.product_id=s.product_id)) then raise exception 'Stock reconciliation failed';end if;
 raise notice 'PASS: mixed stock, unchanged sold line, new receipt price protection, stock value, payment percentage, audit, replay and atomic rollback';
end $$;
rollback;
