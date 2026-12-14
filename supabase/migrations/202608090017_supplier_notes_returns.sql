-- Apply after 016. Credits reduce supplier liability; historical sales are immutable.
begin;
alter table public.purchase_invoices add column supplier_adjustment numeric(18,4) not null default 0;
create table public.supplier_invoice_notes (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.purchase_invoices(id), request_id uuid not null,
 kind text not null check(kind in ('credit','debit','return')), reference text not null, reason text not null,
 amount numeric(18,4) not null check(amount>0), invoice_item_id uuid references public.purchase_invoice_items(id),
 quantity numeric(18,4), stock_value numeric(18,4), actor_id uuid not null references public.app_users(id),
 created_at timestamptz not null default clock_timestamp(), request_body jsonb not null,
 unique(invoice_id,request_id),unique(invoice_id,reference));
alter table public.supplier_invoice_notes enable row level security;
revoke all on public.supplier_invoice_notes from public,anon,authenticated,service_role;
grant select on public.supplier_invoice_notes to service_role;
-- Keep legacy amendment/void paths from overwriting notes or losing recorded payments.
create function public.guard_supplier_invoice_balance() returns trigger language plpgsql set search_path=public as $$
begin
 if old.status='posted' and new.status='voided' and (old.amount_paid>0 or exists(select 1 from public.supplier_invoice_payments where invoice_id=old.id) or exists(select 1 from public.supplier_invoice_notes where invoice_id=old.id)) then raise exception 'Use audited corrections; invoice has supplier financial history'; end if;
 if new.status='posted' and new.total_amount<>new.subtotal-new.discount_amount+new.tax_amount+new.supplier_adjustment then raise exception 'Invoice total must include supplier notes; use the correction workflow'; end if;
 if new.status='posted' and new.amount_paid>new.total_amount then raise exception 'Correction would create supplier overpayment; reconcile separately'; end if;
 return new;
end $$;
create trigger guard_supplier_invoice_balance before update on public.purchase_invoices for each row execute function public.guard_supplier_invoice_balance();
-- Return movement is allocated explicitly to the original invoice, not FIFO across suppliers.
drop trigger invoice_track_movement on public.stock_movements;
create trigger invoice_track_movement after insert on public.stock_movements for each row when(new.type not in ('invoice_amendment','supplier_return')) execute function public.invoice_track_movement();
create function public.check_supplier_return_movement() returns trigger language plpgsql set search_path=public as $$
begin
 if not exists(select 1 from public.supplier_invoice_notes n join public.purchase_invoice_items i on i.id=n.invoice_item_id join public.purchase_invoices p on p.id=n.invoice_id where n.id=new.reference_id and n.kind='return' and n.quantity=-new.quantity_change and i.product_id=new.product_id and p.location_id=new.location_id and n.actor_id=new.performed_by) or new.quantity_after<>new.quantity_before+new.quantity_change or new.quantity_after<>(select coalesce(sum(quantity),0) from public.invoice_stock_lots where product_id=new.product_id and location_id=new.location_id) or not exists(select 1 from public.stocks where product_id=new.product_id and location_id=new.location_id and quantity_in_stock=new.quantity_after) then raise exception 'Supplier return movement reconciliation failed'; end if;
 return new;
end $$;
create trigger check_supplier_return_movement after insert on public.stock_movements for each row when(new.type='supplier_return') execute function public.check_supplier_return_movement();
create function public.apply_supplier_note(p_invoice uuid,p_actor uuid,p_request uuid,p_body jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; old_note public.supplier_invoice_notes%rowtype; it public.purchase_invoice_items%rowtype; st public.stocks%rowtype; n uuid:=gen_random_uuid(); mov uuid:=gen_random_uuid(); k text:=p_body->>'kind'; ref text:=trim(p_body->>'reference'); why text:=trim(p_body->>'reason'); amt numeric:=(p_body->>'amount')::numeric; q numeric; delta numeric; value_removed numeric; a record;
begin
 perform set_config('lock_timeout','5s',true);
 select * into strict inv from public.purchase_invoices where id=p_invoice for update;
 perform public.app_assert_actor_location(p_actor,inv.location_id,'administration');
 if inv.status<>'posted' or inv.payment_term='legacy' then raise exception 'Only verified posted invoices can receive notes'; end if;
 if p_request is null or jsonb_typeof(p_body) is distinct from 'object' or k is null or k not in ('credit','debit','return') or coalesce(length(ref),0) not between 1 and 150 or coalesce(length(why),0) not between 5 and 500 or amt is null or amt<=0 or amt>=100000000000000 or amt<>round(amt,2) then raise exception 'Invalid supplier note'; end if;
 select * into old_note from public.supplier_invoice_notes where invoice_id=p_invoice and request_id=p_request;
 if found then if old_note.request_body<>p_body or old_note.actor_id<>p_actor then raise exception 'Request ID reused';end if;return jsonb_build_object('id',old_note.id,'replay',true);end if;
 delta:=case when k='debit' then amt else -amt end;
 if inv.total_amount+delta<inv.amount_paid then raise exception 'Credit exceeds unpaid balance; supplier refund/credit balance requires separate reconciliation';end if;
 if k='return' then
  q:=(p_body->>'quantity')::numeric;
  if q is null or q<=0 or q>=100000000000000 or q<>round(q,4) then raise exception 'Invalid return quantity';end if;
  select * into strict it from public.purchase_invoice_items where id=(p_body->>'itemId')::uuid and invoice_id=inv.id;
  select * into strict st from public.stocks where product_id=it.product_id and location_id=inv.location_id for update;
  if st.quantity_in_stock-st.reserved_quantity<q then raise exception 'Insufficient unreserved stock';end if;
  if (select coalesce(sum(quantity),0) from public.invoice_stock_lots where product_id=it.product_id and location_id=inv.location_id)<>st.quantity_in_stock then raise exception 'Stock reconciliation required';end if;
  if exists(select 1 from public.invoice_stock_lots where invoice_item_id=it.id and product_id=it.product_id and location_id=inv.location_id and quantity>0 and quantity<>origin_quantity) or (select coalesce(sum(quantity),0) from public.invoice_stock_lots where invoice_item_id=it.id and product_id=it.product_id and location_id=inv.location_id)<q then raise exception 'Original unconverted stock not available at receiving branch';end if;
  value_removed:=round(q*st.average_cost,4);
  insert into public.supplier_invoice_notes(id,invoice_id,request_id,kind,reference,reason,amount,invoice_item_id,quantity,stock_value,actor_id,request_body) values(n,inv.id,p_request,k,ref,why,amt,it.id,q,value_removed,p_actor,p_body);
  -- Remove only this origin. Stock valuation follows current moving-average policy.
  for a in select * from public.invoice_take_lots(it.product_id,inv.location_id,q,inv.id,false,it.id) loop
   -- allocation rows require movement FK, so create them after the movement below using one equivalent total.
   if a.taken<>a.origin_taken then raise exception 'Return unit conversion mismatch';end if;
  end loop;
  update public.stocks set quantity_in_stock=quantity_in_stock-q,average_cost=case when quantity_in_stock=q then 0 else average_cost end,updated_by=p_actor where id=st.id;
  insert into public.stock_movements(id,movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,performed_by) values(mov,public.app_reference('MOV'),it.product_id,inv.location_id,'supplier_return',-q,st.quantity_in_stock,st.quantity_in_stock-q,st.reserved_quantity,st.reserved_quantity,why,'supplier_return',n,ref,p_actor);
  insert into public.invoice_stock_allocations(movement_id,invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity,kind) values(mov,it.id,it.product_id,inv.location_id,inv.posted_at,q,q,'adjustment_out');
 else
  insert into public.supplier_invoice_notes(id,invoice_id,request_id,kind,reference,reason,amount,actor_id,request_body) values(n,inv.id,p_request,k,ref,why,amt,p_actor,p_body);
 end if;
 update public.purchase_invoices set supplier_adjustment=supplier_adjustment+delta,total_amount=total_amount+delta,payment_status=case when amount_paid=total_amount+delta then 'paid' when amount_paid>0 then 'partial' else 'unpaid' end,updated_by=p_actor where id=inv.id;
 return jsonb_build_object('id',n,'replay',false);
end $$;
revoke all on function public.apply_supplier_note(uuid,uuid,uuid,jsonb),public.guard_supplier_invoice_balance(),public.check_supplier_return_movement() from public,anon,authenticated;
grant execute on function public.apply_supplier_note(uuid,uuid,uuid,jsonb) to service_role;
commit;
