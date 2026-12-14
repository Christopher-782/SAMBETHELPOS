-- Direct accountant payment recording. Requires migrations 001–021.
-- Preserve historical requests, payments and reversals; retire unrecorded approvals.
begin;
update public.supplier_payment_requests
 set status='cancelled',review_reason=coalesce(review_reason||'; ','')||'Retired: direct payment recording enabled'
 where status in ('pending','approved');
drop trigger if exists invalidate_supplier_approvals on public.purchase_invoices;

create or replace function public.record_supplier_invoice_payment(p_invoice uuid,p_amount numeric,p_method text,p_reference text,p_actor uuid)
returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; pay public.supplier_invoice_payments%rowtype; result jsonb; actor_role text;
begin
 perform set_config('lock_timeout','5s',true);
 select * into strict inv from public.purchase_invoices where id=p_invoice for update;
 actor_role:=public.app_assert_actor_location(p_actor,inv.location_id,'administration');
 if inv.status<>'posted' then raise exception 'Only posted invoices can receive payments';end if;
 if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_method is null or p_method not in ('cash','bank_transfer','card') or coalesce(length(trim(p_reference)),0) not between 1 and 150 then raise exception 'Invalid supplier payment details';end if;
 select * into pay from public.supplier_invoice_payments where invoice_id=inv.id and reference=trim(p_reference);
 if found then
  if exists(select 1 from public.supplier_payment_reversals where payment_id=pay.id) then raise exception 'Payment reference belongs to a reversed record; use a new reference for a new payment';end if;
  if pay.amount<>p_amount or pay.method<>p_method then raise exception 'Payment reference already used with different details';end if;
  return jsonb_build_object('id',pay.id,'invoiceId',inv.id,'replay',true);
 end if;
 -- Private validated routine enforces contractual eligibility, outstanding balance, and atomic balance update.
 result:=public.record_supplier_payment_internal(inv.id,p_amount,p_method,trim(p_reference),p_actor);
 select * into strict pay from public.supplier_invoice_payments where invoice_id=inv.id and reference=trim(p_reference);
 return jsonb_build_object('id',pay.id,'invoiceId',inv.id,'replay',false);
end $$;
revoke all on function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) from public,anon,authenticated;
grant execute on function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) to service_role;

create or replace function public.supplier_payment_action(p_invoice uuid,p_actor uuid,p_action text,p_request uuid,p_body jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; pay public.supplier_invoice_payments%rowtype; rev public.supplier_payment_reversals%rowtype; actor_role text; why text:=trim(p_body->>'reason'); ref text:=trim(p_body->>'reference');
begin
 if p_action is distinct from 'reverse' then raise exception 'Payment requests and approvals are retired; record payment directly';end if;
 perform set_config('lock_timeout','5s',true);
 select * into strict inv from public.purchase_invoices where id=p_invoice for update;
 actor_role:=public.app_assert_actor_location(p_actor,inv.location_id,'administration');
 if inv.status<>'posted' or p_request is null then raise exception 'Posted invoice and payment ID required';end if;
  if actor_role<>'director' then raise exception 'Only a director may reverse payments' using errcode='42501';end if;
  if coalesce(length(why),0) not between 5 and 500 or coalesce(length(ref),0) not between 1 and 150 then raise exception 'Reversal reason and evidence reference required';end if;
  select * into strict pay from public.supplier_invoice_payments where id=p_request and invoice_id=inv.id;
  select * into rev from public.supplier_payment_reversals where payment_id=pay.id;
  if found then if rev.reason<>why or rev.reference<>ref or rev.actor_id<>p_actor then raise exception 'Payment already reversed';end if;return to_jsonb(rev);end if;
  if inv.amount_paid<pay.amount then raise exception 'Payment balance reconciliation required';end if;
  insert into public.supplier_payment_reversals(payment_id,invoice_id,actor_id,reason,reference) values(pay.id,inv.id,p_actor,why,ref) returning * into rev;
  update public.purchase_invoices set amount_paid=amount_paid-pay.amount,payment_status=case when amount_paid-pay.amount>=total_amount then 'paid' when amount_paid-pay.amount>0 then 'partial' else 'unpaid' end,updated_by=p_actor where id=inv.id;
  return to_jsonb(rev);
end $$;
revoke all on function public.supplier_payment_action(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.supplier_payment_action(uuid,uuid,text,uuid,jsonb) to service_role;
commit;
