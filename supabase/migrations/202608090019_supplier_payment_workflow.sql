-- Request -> independent director approval -> record funds actually paid. Reversal is an accounting correction, not a refund.
begin;
create table public.supplier_payment_requests (
 id uuid primary key default gen_random_uuid(),invoice_id uuid not null references public.purchase_invoices(id),amount numeric(18,4) not null check(amount>0),
 requested_by uuid not null references public.app_users(id),requested_at timestamptz not null default clock_timestamp(),
 status text not null default 'pending' check(status in ('pending','approved','rejected','recorded','cancelled')),
 reviewed_by uuid references public.app_users(id),reviewed_at timestamptz,review_reason text,
 payment_id uuid unique references public.supplier_invoice_payments(id),recorded_by uuid references public.app_users(id),recorded_at timestamptz);
create index supplier_payment_requests_invoice_idx on public.supplier_payment_requests(invoice_id,requested_at desc);
create table public.supplier_payment_reversals (
 id uuid primary key default gen_random_uuid(),payment_id uuid not null unique references public.supplier_invoice_payments(id),invoice_id uuid not null references public.purchase_invoices(id),
 actor_id uuid not null references public.app_users(id),reason text not null,reference text not null,created_at timestamptz not null default clock_timestamp());
alter table public.supplier_payment_requests enable row level security;
alter table public.supplier_payment_reversals enable row level security;
revoke all on public.supplier_payment_requests,public.supplier_payment_reversals from public,anon,authenticated,service_role;
grant select on public.supplier_payment_requests,public.supplier_payment_reversals to service_role;
-- Retain the validated old routine as a private implementation. Old API is no longer an approval bypass.
alter function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) rename to record_supplier_payment_internal;
revoke all on function public.record_supplier_payment_internal(uuid,numeric,text,text,uuid) from public,anon,authenticated,service_role;
create function public.record_supplier_invoice_payment(p_invoice uuid,p_amount numeric,p_method text,p_reference text,p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$ begin raise exception 'Approved payment request required; use Supplier Payment workflow';end $$;
revoke all on function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) from public,anon,authenticated;
grant execute on function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) to service_role;
create function public.supplier_payment_action(p_invoice uuid,p_actor uuid,p_action text,p_request uuid,p_body jsonb) returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; r public.supplier_payment_requests%rowtype; pay public.supplier_invoice_payments%rowtype; rev public.supplier_payment_reversals%rowtype; actor_role text; eligible text; amt numeric; pending_amount numeric; why text:=trim(p_body->>'reason'); ref text:=trim(p_body->>'reference'); method text:=p_body->>'method';
begin
 perform set_config('lock_timeout','5s',true);
 select * into strict inv from public.purchase_invoices where id=p_invoice for update;
 actor_role:=public.app_assert_actor_location(p_actor,inv.location_id,'administration');
 if inv.status<>'posted' or p_request is null then raise exception 'Posted invoice and request ID required';end if;
 select eligibility into eligible from public.invoice_monitoring where id=inv.id;
 if p_action='request' then
  amt:=(p_body->>'amount')::numeric;
  if amt is null or amt<=0 or amt<>round(amt,2) then raise exception 'Invalid payment amount';end if;
  select * into r from public.supplier_payment_requests where id=p_request;
  if found then if r.invoice_id<>inv.id or r.requested_by<>p_actor or r.amount<>amt then raise exception 'Request ID reused';end if;return to_jsonb(r);end if;
  select coalesce(sum(amount),0) into pending_amount from public.supplier_payment_requests where invoice_id=inv.id and status in ('pending','approved');
  if eligible not in ('due','overdue') or amt+pending_amount>inv.total_amount-inv.amount_paid then raise exception 'Invoice not eligible or available balance already committed';end if;
  insert into public.supplier_payment_requests(id,invoice_id,amount,requested_by) values(p_request,inv.id,amt,p_actor) returning * into r;
 elsif p_action='reverse' then
  if actor_role<>'director' then raise exception 'Only a director may reverse payments' using errcode='42501';end if;
  if coalesce(length(why),0) not between 5 and 500 or coalesce(length(ref),0) not between 1 and 150 then raise exception 'Reversal reason and evidence reference required';end if;
  select * into strict pay from public.supplier_invoice_payments where id=p_request and invoice_id=inv.id;
  select * into rev from public.supplier_payment_reversals where payment_id=pay.id;
  if found then if rev.reason<>why or rev.reference<>ref or rev.actor_id<>p_actor then raise exception 'Payment already reversed';end if;return to_jsonb(rev);end if;
  if inv.amount_paid<pay.amount then raise exception 'Payment balance reconciliation required';end if;
  insert into public.supplier_payment_reversals(payment_id,invoice_id,actor_id,reason,reference) values(pay.id,inv.id,p_actor,why,ref) returning * into rev;
  update public.purchase_invoices set amount_paid=amount_paid-pay.amount,payment_status=case when amount_paid-pay.amount>=total_amount then 'paid' when amount_paid-pay.amount>0 then 'partial' else 'unpaid' end,updated_by=p_actor where id=inv.id;
  return to_jsonb(rev);
 else
  select * into strict r from public.supplier_payment_requests where id=p_request and invoice_id=inv.id for update;
  if p_action in ('approve','reject') then
   if actor_role<>'director' or r.requested_by=p_actor then raise exception 'Independent director review required' using errcode='42501';end if;
   if r.status=(case when p_action='approve' then 'approved' else 'rejected' end) and r.reviewed_by=p_actor then return to_jsonb(r);end if;
   if r.status<>'pending' then raise exception 'Request no longer pending';end if;
   if p_action='approve' and (eligible not in ('due','overdue') or r.amount>inv.total_amount-inv.amount_paid) then raise exception 'Eligibility or balance changed';end if;
   if coalesce(length(why),0) not between 5 and 500 then raise exception 'Review reason required';end if;
   update public.supplier_payment_requests set status=case when p_action='approve' then 'approved' else 'rejected' end,reviewed_by=p_actor,reviewed_at=clock_timestamp(),review_reason=why where id=r.id returning * into r;
  elsif p_action='cancel' then
   if r.requested_by<>p_actor and actor_role<>'director' then raise exception 'Cannot cancel this request' using errcode='42501';end if;
   if r.status='cancelled' then return to_jsonb(r);end if;
   if r.status not in ('pending','approved') or coalesce(length(why),0) not between 5 and 500 then raise exception 'Request cannot be cancelled or reason missing';end if;
   update public.supplier_payment_requests set status='cancelled',review_reason=coalesce(review_reason||'; ','')||'Cancelled: '||why where id=r.id returning * into r;
  elsif p_action='record' then
   if r.status='recorded' then
    select * into strict pay from public.supplier_invoice_payments where id=r.payment_id;
    if pay.reference<>ref or pay.method<>method or r.recorded_by<>p_actor then raise exception 'Recorded request details differ';end if;return to_jsonb(r);
   end if;
   if r.status<>'approved' or eligible not in ('due','overdue') or r.amount>inv.total_amount-inv.amount_paid then raise exception 'Approved eligible request required';end if;
   if coalesce(length(ref),0) not between 1 and 150 or method is null or method not in ('cash','card','bank_transfer') then raise exception 'Payment method and transaction reference required';end if;
   if exists(select 1 from public.supplier_invoice_payments where invoice_id=inv.id and reference=ref) then raise exception 'Payment reference already used';end if;
   perform public.record_supplier_payment_internal(inv.id,r.amount,method,ref,p_actor);
   select * into strict pay from public.supplier_invoice_payments where invoice_id=inv.id and reference=ref;
   update public.supplier_payment_requests set status='recorded',payment_id=pay.id,recorded_by=p_actor,recorded_at=clock_timestamp() where id=r.id returning * into r;
  else raise exception 'Unknown payment action';end if;
 end if;
 return to_jsonb(r);
end $$;
revoke all on function public.supplier_payment_action(uuid,uuid,text,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.supplier_payment_action(uuid,uuid,text,uuid,jsonb) to service_role;
create function public.invalidate_supplier_approvals() returns trigger language plpgsql set search_path=public as $$
begin
 if row(new.total_amount,new.payment_term,new.payment_duration,new.payment_period,new.due_date,new.status) is distinct from row(old.total_amount,old.payment_term,old.payment_duration,old.payment_period,old.due_date,old.status) then
  update public.supplier_payment_requests set status='cancelled',review_reason=coalesce(review_reason||'; ','')||'Invalidated by invoice change' where invoice_id=new.id and status in ('pending','approved');
 end if;return new;
end $$;
create trigger invalidate_supplier_approvals after update on public.purchase_invoices for each row execute function public.invalidate_supplier_approvals();
revoke all on function public.invalidate_supplier_approvals() from public,anon,authenticated;
commit;
