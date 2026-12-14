-- New omitted receipt line; physical removals use supplier returns, not destructive deletion.
begin;
create function public.add_posted_invoice_line(p_invoice uuid,p_actor uuid,p_request uuid,p_expected timestamptz,p_body jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; prod public.products%rowtype; st public.stocks%rowtype; prior public.invoice_amendments%rowtype; a uuid:=gen_random_uuid(); item uuid:=gen_random_uuid(); q numeric:=(p_body->>'quantity')::numeric; c numeric:=(p_body->>'unitCost')::numeric; why text:=trim(p_body->>'reason'); v numeric; before_json jsonb; after_json jsonb;
begin
 perform set_config('lock_timeout','5s',true);
 select * into strict inv from public.purchase_invoices where id=p_invoice for update;
 perform public.app_assert_actor_location(p_actor,inv.location_id,'administration');
 if p_request is null or p_expected is null or coalesce(length(why),0) not between 5 and 500 or q is null or q<=0 or q>=100000000000000 or q<>round(q,4) or c is null or c<0 or c>=100000000000000 or c<>round(c,4) then raise exception 'Invalid additional line';end if;
 select * into prior from public.invoice_amendments where invoice_id=inv.id and request_id=p_request;
 if found then if prior.actor_id<>p_actor or prior.request_body<>p_body then raise exception 'Request ID reused';end if;return jsonb_build_object('id',prior.id,'replay',true);end if;
 if inv.updated_at is distinct from p_expected then raise exception 'Invoice changed; reload' using errcode='40001';end if;
 if inv.status<>'posted' or inv.payment_term='legacy' or inv.amount_paid>0 or exists(select 1 from public.supplier_invoice_payments where invoice_id=inv.id) or inv.discount_amount<>0 or inv.tax_amount<>0 or exists(select 1 from public.supplier_invoice_notes where invoice_id=inv.id) then raise exception 'Additional line requires verified unpaid invoice without header discounts, tax or notes; use supplemental invoice otherwise';end if;
 select * into strict prod from public.products where id=(p_body->>'productId')::uuid and is_active;
 if exists(select 1 from public.purchase_invoice_items where invoice_id=inv.id and product_id=prod.id) then raise exception 'Product already on invoice; use quantity amendment';end if;
 v:=round(q*c,4);
 select jsonb_build_object('header',to_jsonb(inv),'items',coalesce(jsonb_agg(to_jsonb(i)),'[]')) into before_json from public.purchase_invoice_items i where invoice_id=inv.id;
 insert into public.stocks(product_id,location_id,created_by,updated_by) values(prod.id,inv.location_id,p_actor,p_actor) on conflict(product_id,location_id) do nothing;
 select * into strict st from public.stocks where product_id=prod.id and location_id=inv.location_id for update;
 insert into public.purchase_invoice_items(id,invoice_id,product_id,product_name,sku,category,unit,quantity,unit_cost,effective_unit_cost,line_total) values(item,inv.id,prod.id,prod.name,prod.sku,prod.category,prod.unit,q,c,c,v);
 update public.stocks set quantity_in_stock=quantity_in_stock+q,average_cost=round((quantity_in_stock*average_cost+v)/(quantity_in_stock+q),4),updated_by=p_actor where id=st.id;
 -- Treat omitted line as received now; do not overwrite newer product purchase prices.
 insert into public.stock_movements(movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,performed_by) values(public.app_reference('MOV'),prod.id,inv.location_id,'receipt',q,st.quantity_in_stock,st.quantity_in_stock+q,st.reserved_quantity,st.reserved_quantity,why,'receipt',inv.id,inv.invoice_number,p_actor);
 update public.purchase_invoices set subtotal=subtotal+v,total_amount=total_amount+v,payment_status=case when total_amount+v=0 then 'paid' else 'unpaid' end,updated_by=p_actor where id=inv.id;
 select jsonb_build_object('header',(select to_jsonb(p) from public.purchase_invoices p where p.id=inv.id),'items',coalesce(jsonb_agg(to_jsonb(i)),'[]')) into after_json from public.purchase_invoice_items i where invoice_id=inv.id;
 insert into public.invoice_amendments(id,invoice_id,request_id,actor_id,reason,before_state,after_state,request_body) values(a,inv.id,p_request,p_actor,why,before_json,after_json,p_body);
 return jsonb_build_object('id',a,'replay',false);
end $$;
revoke all on function public.add_posted_invoice_line(uuid,uuid,uuid,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.add_posted_invoice_line(uuid,uuid,uuid,timestamptz,jsonb) to service_role;
commit;
