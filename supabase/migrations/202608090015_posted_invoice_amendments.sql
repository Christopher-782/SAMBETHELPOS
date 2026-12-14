-- 015: audited amendments and supplier payment centre. Apply after 014 on staging first.
begin;
set local lock_timeout='10s';
create table public.invoice_amendments (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.purchase_invoices(id),
 request_id uuid not null, actor_id uuid not null references public.app_users(id), reason text not null check(length(trim(reason)) between 5 and 500),
 amended_at timestamptz not null default clock_timestamp(), before_state jsonb not null, after_state jsonb not null, request_body jsonb not null,
 unique(invoice_id,request_id)
);
create index invoice_amendments_invoice_idx on public.invoice_amendments(invoice_id,amended_at desc);
alter table public.invoice_amendments enable row level security;
revoke all on public.invoice_amendments from public,anon,authenticated,service_role;
grant select on public.invoice_amendments to service_role;

-- Existing movement tracking handles every type except this new controlled correction.
-- Only the amendment RPC creates this type; it adjusts the exact original lot and then verifies the balance.
drop trigger invoice_track_movement on public.stock_movements;
create trigger invoice_track_movement after insert on public.stock_movements for each row
 when (new.type <> 'invoice_amendment') execute function public.invoice_track_movement();
create function public.check_invoice_amendment_movement() returns trigger language plpgsql set search_path=public as $$
begin
 if new.reference_type<>'invoice_amendment' or not exists(select 1 from public.invoice_amendments a where a.id=new.reference_id and a.actor_id=new.performed_by) then
   raise exception 'Invoice amendment movement requires an audit record';
 end if;
 if new.quantity_after<>new.quantity_before+new.quantity_change or new.quantity_after<>(select coalesce(sum(quantity),0) from public.invoice_stock_lots where product_id=new.product_id and location_id=new.location_id) or not exists(select 1 from public.stocks where product_id=new.product_id and location_id=new.location_id and quantity_in_stock=new.quantity_after) then raise exception 'Invoice amendment stock reconciliation failed'; end if;
 return new;
end $$;
create trigger check_invoice_amendment_movement after insert on public.stock_movements for each row when(new.type='invoice_amendment') execute function public.check_invoice_amendment_movement();
revoke all on function public.check_invoice_amendment_movement() from public,anon,authenticated;

create function public.amend_posted_invoice(p_invoice uuid,p_actor uuid,p_request uuid,p_expected timestamptz,p_reason text,p_patch jsonb) returns jsonb
language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; prior public.invoice_amendments%rowtype; it public.purchase_invoice_items%rowtype; st public.stocks%rowtype; prod public.products%rowtype; a_id uuid:=gen_random_uuid();
 before_json jsonb; after_json jsonb; role_name text; term text; duration integer; period text; deadline timestamptz; ref text; memo text; line jsonb; financial boolean; subtotal_new numeric:=0; discount_new numeric; tax_new numeric; total_new numeric; q numeric; cost numeric; disc numeric; line_total_new numeric; allocated numeric; eff numeric; old_eff numeric; old_value numeric; new_qty numeric; new_avg numeric; lot_id uuid; receipt_time timestamptz; line_count integer;
begin
 perform set_config('lock_timeout','5s',true);
 select * into inv from public.purchase_invoices where id=p_invoice for update;
 if not found then raise exception 'Invoice not found' using errcode='P0002'; end if;
 role_name:=public.app_assert_actor_location(p_actor,inv.location_id,'operations');
 if role_name not in ('director','manager') then raise exception 'Only directors and managers may amend posted invoices' using errcode='42501'; end if;
 if p_request is null or p_expected is null or coalesce(length(trim(p_reason)),0) not between 5 and 500 or jsonb_typeof(p_patch) is distinct from 'object' then raise exception 'Invalid amendment request'; end if;
 if exists(select 1 from jsonb_object_keys(p_patch) as k(key) where key not in ('supplierInvoiceNumber','notes','paymentTerm','paymentDuration','paymentPeriod','items','discountAmount','taxAmount')) then raise exception 'Unsupported amendment field'; end if;
 select * into prior from public.invoice_amendments where invoice_id=p_invoice and request_id=p_request;
 if found then
  if prior.actor_id<>p_actor or prior.reason<>trim(p_reason) or prior.request_body<>p_patch then raise exception 'Amendment request ID reused with different details'; end if;
  return jsonb_build_object('id',p_invoice,'amendmentId',prior.id,'replay',true);
 end if;
 if inv.status<>'posted' then raise exception 'Only posted invoices can be amended'; end if;
 if inv.updated_at is distinct from p_expected then raise exception 'Invoice changed since it was opened; reload before editing' using errcode='40001'; end if;
 ref:=case when p_patch?'supplierInvoiceNumber' then trim(coalesce(p_patch->>'supplierInvoiceNumber','')) else inv.supplier_invoice_number end;
 memo:=case when p_patch?'notes' then trim(coalesce(p_patch->>'notes','')) else inv.notes end;
 if length(ref)>100 or length(memo)>1000 then raise exception 'Invoice reference or notes too long'; end if;
 if ref<>inv.supplier_invoice_number and ref<>'' then
  perform pg_advisory_xact_lock(hashtextextended(inv.location_id::text||':'||lower(trim(inv.supplier_name))||':'||lower(ref),0));
  if exists(select 1 from public.purchase_invoices where id<>inv.id and location_id=inv.location_id and status<>'voided' and lower(trim(supplier_name))=lower(trim(inv.supplier_name)) and lower(trim(supplier_invoice_number))=lower(ref)) then raise exception 'Supplier invoice reference already exists at this branch'; end if;
 end if;
 term:=coalesce(p_patch->>'paymentTerm',inv.payment_term); duration:=case when p_patch?'paymentDuration' then (p_patch->>'paymentDuration')::integer else inv.payment_duration end; period:=case when p_patch?'paymentPeriod' then p_patch->>'paymentPeriod' else inv.payment_period end;
 if term not in ('legacy','sales70','sor90','delivery','timeline') or (term='legacy' and inv.payment_term<>'legacy') then raise exception 'Invalid payment term'; end if;
 if term='timeline' then if duration is null or duration not between 1 and 3650 or period is null or period not in ('days','weeks','months') then raise exception 'Invalid timeline'; end if; else duration:=null;period:=null; end if;
 deadline:=inv.due_date;
 if row(term,duration,period) is distinct from row(inv.payment_term,inv.payment_duration,inv.payment_period) then
  if inv.amount_paid>0 or exists(select 1 from public.supplier_invoice_payments where invoice_id=inv.id) then raise exception 'Payment terms cannot change after payment'; end if;
  if inv.posted_at is null then raise exception 'Original delivery date unavailable'; end if;
  if term in ('sales70','sor90') and not coalesce((select bool_and(tracked) from public.invoice_item_performance where invoice_id=inv.id),false) then raise exception 'Sales-based terms require verified invoice stock'; end if;
  deadline:=case when term='delivery' then inv.posted_at when term='timeline' then ((inv.posted_at at time zone 'Africa/Lagos')+case period when 'days' then make_interval(days=>duration) when 'weeks' then make_interval(weeks=>duration) else make_interval(months=>duration) end) at time zone 'Africa/Lagos' else null end;
 end if;
 select jsonb_build_object('header',to_jsonb(inv),'items',coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb)) into before_json from public.purchase_invoice_items i where i.invoice_id=inv.id;
 financial:=p_patch?'items' or p_patch?'discountAmount' or p_patch?'taxAmount';
 -- Audit row precedes stock movements; transaction rollback removes it if any validation fails.
 insert into public.invoice_amendments(id,invoice_id,request_id,actor_id,reason,before_state,after_state,request_body) values(a_id,inv.id,p_request,p_actor,trim(p_reason),before_json,before_json,p_patch);
 if financial then
  if inv.amount_paid>0 or exists(select 1 from public.supplier_invoice_payments where invoice_id=inv.id) then raise exception 'Financial changes require an unpaid invoice'; end if;
  if inv.payment_term='legacy' or inv.posted_at is null then raise exception 'Unverified historical invoices cannot have stock or financial corrections'; end if;
  select count(*) into line_count from public.purchase_invoice_items where invoice_id=inv.id;
  if jsonb_typeof(p_patch->'items') is distinct from 'array' then raise exception 'Submit all existing invoice lines'; end if;
  if line_count=0 or jsonb_array_length(p_patch->'items')<>line_count or (select count(distinct value->>'id') from jsonb_array_elements(p_patch->'items'))<>line_count then raise exception 'Adding or removing products requires a separate correction workflow'; end if;
  discount_new:=coalesce((p_patch->>'discountAmount')::numeric,inv.discount_amount);tax_new:=coalesce((p_patch->>'taxAmount')::numeric,inv.tax_amount);
  if discount_new<0 or tax_new<0 or discount_new>=100000000000000 or tax_new>=100000000000000 or discount_new<>round(discount_new,4) or tax_new<>round(tax_new,4) then raise exception 'Invalid invoice discount or tax'; end if;
  -- Lock affected stock in consistent order. No network calls inside this transaction.
  perform 1 from public.stocks s where s.location_id=inv.location_id and s.product_id in(select product_id from public.purchase_invoice_items where invoice_id=inv.id) order by s.product_id for update;
  for it in select * from public.purchase_invoice_items where invoice_id=inv.id order by product_id,id loop
   select value into line from jsonb_array_elements(p_patch->'items') where value->>'id'=it.id::text;
   if not found then raise exception 'Unknown or missing invoice line'; end if;
   q:=(line->>'quantity')::numeric;cost:=(line->>'unitCost')::numeric;disc:=(line->>'lineDiscount')::numeric;
   if q is null or cost is null or disc is null or q<=0 or cost<0 or disc<0 or q>=100000000000000 or cost>=100000000000000 or disc>=100000000000000 or q<>round(q,4) or cost<>round(cost,4) or disc<>round(disc,4) or disc>q*cost then raise exception 'Invalid quantity, cost or line discount'; end if;
   subtotal_new:=subtotal_new+round(q*cost-disc,4);
  end loop;
  if discount_new>subtotal_new then raise exception 'Invoice discount exceeds subtotal'; end if;
  total_new:=subtotal_new-discount_new+tax_new;
  for it in select * from public.purchase_invoice_items where invoice_id=inv.id order by product_id,id loop
   select value into line from jsonb_array_elements(p_patch->'items') where value->>'id'=it.id::text;
   q:=(line->>'quantity')::numeric;cost:=(line->>'unitCost')::numeric;disc:=(line->>'lineDiscount')::numeric;
   line_total_new:=round(q*cost-disc,4);allocated:=case when subtotal_new>0 then round(discount_new*line_total_new/subtotal_new,4) else 0 end;
   eff:=round(greatest((line_total_new-allocated)/q,0),4);
   -- Even tax-only corrections are restricted to untouched invoices; no silent historical revaluation.
   select * into st from public.stocks where product_id=it.product_id and location_id=inv.location_id for update;
   if not found or st.reserved_quantity<>0 then raise exception 'Stock missing or reserved; financial amendment blocked'; end if;
   select * into prod from public.products where id=it.product_id for update;
   select max(created_at) into receipt_time from public.stock_movements where reference_id=inv.id and product_id=it.product_id and location_id=inv.location_id and type='receipt';
   if receipt_time is null or exists(select 1 from public.invoice_stock_allocations where invoice_item_id=it.id) or exists(select 1 from public.stock_movements m where m.product_id=it.product_id and m.location_id=inv.location_id and m.created_at>=receipt_time and not(m.type='receipt' and m.reference_id=inv.id) and not(m.type='invoice_amendment' and exists(select 1 from public.invoice_amendments a where a.id=m.reference_id and a.invoice_id=inv.id))) or exists(select 1 from public.stock_conversions c where c.location_id=inv.location_id and (c.carton_product_id=it.product_id or c.piece_product_id=it.product_id) and c.created_at>=receipt_time) then raise exception 'Stock activity after receipt; financial amendment blocked for %',it.product_name; end if;
   -- One untouched original lot must still hold all received units. No FIFO dates are reset.
   select id into lot_id from public.invoice_stock_lots where invoice_item_id=it.id and product_id=it.product_id and location_id=inv.location_id and quantity=it.quantity and origin_quantity=it.quantity for update;
   if not found or (select count(*) from public.invoice_stock_lots where invoice_item_id=it.id)<>1 then raise exception 'Original lot not intact for %',it.product_name; end if;
   if st.quantity_in_stock<>(select coalesce(sum(quantity),0) from public.invoice_stock_lots where product_id=it.product_id and location_id=inv.location_id) then raise exception 'Stock reconciliation required'; end if;
   old_eff:=it.effective_unit_cost;
   -- Conservative valuation guard: only amend stock when this invoice is the entire branch balance
   -- and the master/branch purchase cost has not changed. Mixed-cost stock requires a separate revaluation.
   if st.quantity_in_stock<>it.quantity or st.average_cost<>old_eff or st.last_purchase_price is distinct from it.unit_cost or prod.cost_price<>old_eff or prod.last_purchase_price is distinct from it.unit_cost or prod.last_purchased_at is distinct from inv.purchase_date or exists(select 1 from public.stock_movements m where m.product_id=it.product_id and m.location_id<>inv.location_id and m.type='receipt' and m.created_at>=receipt_time) then raise exception 'Mixed stock or changed purchase cost; financial amendment blocked for %',it.product_name; end if;
   if row(q,cost,disc,allocated,eff,line_total_new) is distinct from row(it.quantity,it.unit_cost,it.line_discount,it.allocated_invoice_discount,it.effective_unit_cost,it.line_total) then
    update public.invoice_stock_lots set quantity=q,origin_quantity=q where id=lot_id;
    update public.stocks set quantity_in_stock=q,average_cost=eff,last_purchase_price=cost,updated_by=p_actor where id=st.id;
    update public.products set cost_price=eff,last_purchase_price=cost,updated_by=p_actor where id=prod.id;
    update public.purchase_invoice_items set quantity=q,unit_cost=cost,line_discount=disc,allocated_invoice_discount=allocated,effective_unit_cost=eff,line_total=line_total_new where id=it.id;
    insert into public.stock_movements(movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,performed_by)
    values(public.app_reference('MOV'),it.product_id,inv.location_id,'invoice_amendment',q-it.quantity,it.quantity,q,0,0,'Invoice amendment: '||trim(p_reason),'invoice_amendment',a_id,inv.invoice_number,p_actor);
   end if;
  end loop;
 else subtotal_new:=inv.subtotal;discount_new:=inv.discount_amount;tax_new:=inv.tax_amount;total_new:=inv.total_amount;
 end if;
 update public.purchase_invoices set supplier_invoice_number=ref,notes=memo,payment_term=term,payment_duration=duration,payment_period=period,due_date=deadline,subtotal=subtotal_new,discount_amount=discount_new,tax_amount=tax_new,total_amount=total_new,payment_status=case when financial then case when total_new=0 then 'paid' else 'unpaid' end else inv.payment_status end,updated_by=p_actor where id=inv.id;
 select jsonb_build_object('header',(select to_jsonb(p) from public.purchase_invoices p where p.id=inv.id),'items',coalesce(jsonb_agg(to_jsonb(i) order by i.id),'[]'::jsonb)) into after_json from public.purchase_invoice_items i where i.invoice_id=inv.id;
 update public.invoice_amendments set after_state=after_json where id=a_id;
 return jsonb_build_object('id',inv.id,'amendmentId',a_id,'replay',false);
end $$;
revoke all on function public.amend_posted_invoice(uuid,uuid,uuid,timestamptz,text,jsonb) from public,anon,authenticated;
grant execute on function public.amend_posted_invoice(uuid,uuid,uuid,timestamptz,text,jsonb) to service_role;

-- On-demand, branch-scoped payment queue. One RPC, no extra background polling.
create function public.supplier_payment_queue(p_locations uuid[],p_actor uuid,p_filter text,p_page integer,p_limit integer) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare loc uuid; payload jsonb; begin
 if p_locations is null or cardinality(p_locations)=0 or p_filter is null or p_filter not in ('actionable','due','overdue','not_due','review','paid','all') or p_page is null or p_page not between 1 and 100000 or p_limit is null or p_limit not between 1 and 100 then raise exception 'Invalid payment queue filters'; end if;
 foreach loc in array p_locations loop perform public.app_assert_actor_location(p_actor,loc,'operations'); end loop;
 with base as materialized (
 select p.id,p.invoice_number,p.supplier_name,p.location_id,l.name location_name,p.payment_term,p.due_date,p.total_amount,p.amount_paid,greatest(p.total_amount-p.amount_paid,0) balance,m.sales_percent,m.eligibility
 from public.purchase_invoices p join public.invoice_monitoring m on m.id=p.id join public.locations l on l.id=p.location_id
 where p.status='posted' and p.location_id=any(p_locations)
 ), filtered as materialized (select * from base where p_filter='all' or eligibility=p_filter or (p_filter='actionable' and eligibility in ('due','overdue')) or (p_filter='review' and eligibility in ('legacy_review','tracking_review'))), page_rows as (
 select * from filtered order by case eligibility when 'overdue' then 0 when 'due' then 1 else 2 end,due_date nulls last,invoice_number,id offset ((p_page-1)::bigint*p_limit) limit p_limit)
 select jsonb_build_object('summary',(select jsonb_build_object('outstanding',coalesce(sum(balance),0),'due',coalesce(sum(balance) filter(where eligibility='due'),0),'overdue',coalesce(sum(balance) filter(where eligibility='overdue'),0),'notDue',coalesce(sum(balance) filter(where eligibility='not_due'),0),'review',coalesce(sum(balance) filter(where eligibility in ('legacy_review','tracking_review')),0),'paid',coalesce(sum(amount_paid),0)) from base),'total',(select count(*) from filtered),'rows',(select coalesce(jsonb_agg(to_jsonb(r) order by case r.eligibility when 'overdue' then 0 when 'due' then 1 else 2 end,r.due_date nulls last,r.invoice_number,r.id),'[]'::jsonb) from page_rows r)) into payload;
 return payload;
end $$;
revoke all on function public.supplier_payment_queue(uuid[],uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.supplier_payment_queue(uuid[],uuid,text,integer,integer) to service_role;
commit;
