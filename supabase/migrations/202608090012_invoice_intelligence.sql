-- Migration 012. Apply during a maintenance window after 011. No historical sales reconstruction.
begin;
lock table public.stocks, public.stock_movements, public.stock_conversions, public.purchase_invoices, public.purchase_invoice_items, public.sales in share row exclusive mode;
alter table public.purchase_invoices add column payment_term text not null default 'legacy' check(payment_term in ('legacy','sales70','delivery','timeline','sor90')),
 add column payment_duration integer, add column payment_period text,
 add constraint invoice_term_duration_check check ((payment_term='timeline' and payment_duration is not null and payment_duration between 1 and 3650 and payment_period is not null and payment_period in ('days','weeks','months')) or (payment_term<>'timeline' and payment_duration is null and payment_period is null));
-- Each lot contains physical quantity and equivalent original invoice quantity. NULL origin = unverified stock.
create table public.invoice_stock_lots (
 id uuid primary key default gen_random_uuid(), invoice_item_id uuid references public.purchase_invoice_items(id) on delete restrict,
 product_id uuid not null references public.products(id), location_id uuid not null references public.locations(id),
 fifo_at timestamptz not null, quantity numeric not null check(quantity>=0), origin_quantity numeric not null check(origin_quantity>=0),
 check(invoice_item_id is not null or origin_quantity=0));
create index invoice_lot_fifo_idx on public.invoice_stock_lots(product_id,location_id,fifo_at,id) where quantity>0;
create index invoice_lot_origin_idx on public.invoice_stock_lots(invoice_item_id);
create table public.invoice_stock_allocations (
 id bigint generated always as identity primary key, movement_id uuid not null references public.stock_movements(id),
 invoice_item_id uuid references public.purchase_invoice_items(id), product_id uuid not null references public.products(id), location_id uuid not null references public.locations(id),
 fifo_at timestamptz not null, quantity numeric not null check(quantity>0), origin_quantity numeric not null check(origin_quantity>=0),
 sale_id uuid references public.sales(id), transfer_in_movement_id uuid references public.stock_movements(id), kind text not null check(kind in ('sale','transfer_out','purchase_void','adjustment_out')));
create index invoice_alloc_origin_idx on public.invoice_stock_allocations(invoice_item_id) where kind='sale';
create index invoice_alloc_movement_idx on public.invoice_stock_allocations(movement_id);
create index invoice_alloc_sale_idx on public.invoice_stock_allocations(sale_id,product_id);
create table public.supplier_invoice_payments (
 id uuid primary key default gen_random_uuid(), invoice_id uuid not null references public.purchase_invoices(id), amount numeric(18,4) not null check(amount>0),
 method text not null check(method in ('cash','bank_transfer','card')), reference text not null check(length(trim(reference))>0),
 recorded_by uuid not null references public.app_users(id), recorded_at timestamptz not null default now(), unique(invoice_id,reference));
-- Opening balances are deliberately unattributed and are consumed before new lots.
insert into public.invoice_stock_lots(product_id,location_id,fifo_at,quantity,origin_quantity)
select product_id,location_id,'-infinity'::timestamptz,quantity_in_stock,0 from public.stocks where quantity_in_stock>0;

create function public.invoice_reconcile_before(p_product uuid,p_location uuid,p_before numeric) returns void language plpgsql set search_path=public as $$
declare v_qty numeric; begin
 select coalesce(sum(quantity),0) into v_qty from public.invoice_stock_lots where product_id=p_product and location_id=p_location;
 if v_qty>p_before then raise exception 'Invoice stock reconciliation required: product % location % (lots %, stock %)',p_product,p_location,v_qty,p_before; end if;
 if v_qty<p_before then insert into public.invoice_stock_lots(product_id,location_id,fifo_at,quantity,origin_quantity) values(p_product,p_location,'-infinity',p_before-v_qty,0); end if;
end $$;
-- FIFO consumes locked lots; origin quantities survive splitting and conversions.
create function public.invoice_take_lots(p_product uuid,p_location uuid,p_quantity numeric,p_invoice uuid default null,p_untracked_only boolean default false,p_origin uuid default null)
returns table(origin_id uuid, received_at timestamptz, taken numeric, origin_taken numeric) language plpgsql set search_path=public as $$
declare l record; remaining numeric:=p_quantity; q numeric; o numeric; begin
 for l in select a.* from public.invoice_stock_lots a left join public.purchase_invoice_items i on i.id=a.invoice_item_id
 where a.product_id=p_product and a.location_id=p_location and a.quantity>0
 and (p_invoice is null or i.invoice_id=p_invoice) and (not p_untracked_only or a.invoice_item_id is null) and (p_origin is null or a.invoice_item_id=p_origin)
 order by a.fifo_at,a.id for update of a loop
   exit when remaining<=0;
   q:=least(remaining,l.quantity); o:=case when q=l.quantity then l.origin_quantity else l.origin_quantity*q/l.quantity end;
   update public.invoice_stock_lots set quantity=quantity-q,origin_quantity=origin_quantity-o where id=l.id;
   origin_id:=l.invoice_item_id; received_at:=l.fifo_at; taken:=q; origin_taken:=o; remaining:=remaining-q; return next;
 end loop;
 if remaining>0 then raise exception 'Invoice lot stock unavailable; reconciliation required'; end if;
end $$;

create function public.invoice_track_movement() returns trigger language plpgsql security definer set search_path=public as $$
declare rec record; v_item uuid; v_qty numeric; v_legacy boolean; v_remaining numeric; v_origin numeric; v_already numeric; begin
 if new.quantity_change=0 then return new; end if;
 perform public.invoice_reconcile_before(new.product_id,new.location_id,new.quantity_before);
 if new.type='receipt' then
   select i.id into strict v_item from public.purchase_invoice_items i where i.invoice_id=new.reference_id and i.product_id=new.product_id;
   insert into public.invoice_stock_lots(invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity)
   values(v_item,new.product_id,new.location_id,clock_timestamp(),new.quantity_change,new.quantity_change);
 elsif new.type='transfer_in' then
   select coalesce(sum(a.quantity),0) into v_qty from public.invoice_stock_allocations a join public.stock_movements m on m.id=a.movement_id
    where m.reference_type='transfer' and m.reference_id=new.reference_id and a.product_id=new.product_id and a.kind='transfer_out' and a.transfer_in_movement_id is null;
   if v_qty<>new.quantity_change then raise exception 'Transfer lot quantities do not match'; end if;
   insert into public.invoice_stock_lots(invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity)
   select a.invoice_item_id,new.product_id,new.location_id,a.fifo_at,a.quantity,a.origin_quantity from public.invoice_stock_allocations a join public.stock_movements m on m.id=a.movement_id
   where m.reference_type='transfer' and m.reference_id=new.reference_id and a.product_id=new.product_id and a.kind='transfer_out' and a.transfer_in_movement_id is null;
   update public.invoice_stock_allocations a set transfer_in_movement_id=new.id from public.stock_movements m where m.id=a.movement_id and m.reference_type='transfer' and m.reference_id=new.reference_id and a.product_id=new.product_id and a.kind='transfer_out' and a.transfer_in_movement_id is null;
 elsif new.type='sale_void' then
   -- A sale can have several movement rows for the same product. Restore exactly the next allocation slice(s), not all rows twice.
   select coalesce(sum(quantity_change),0)-new.quantity_change into v_already from public.stock_movements where reference_type='sale' and reference_id=new.reference_id and product_id=new.product_id and type='sale_void';
   v_remaining:=new.quantity_change;
   for rec in select * from public.invoice_stock_allocations where sale_id=new.reference_id and product_id=new.product_id and kind='sale' order by id loop
     if v_already>=rec.quantity then v_already:=v_already-rec.quantity; continue; end if;
     v_qty:=least(v_remaining,rec.quantity-v_already); v_origin:=case when v_qty=rec.quantity then rec.origin_quantity else rec.origin_quantity*v_qty/rec.quantity end;
     if v_qty>0 then
       perform 1 from public.purchase_invoices where id=(select invoice_id from public.purchase_invoice_items where id=rec.invoice_item_id) for update;
       insert into public.invoice_stock_lots(invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity) values(rec.invoice_item_id,new.product_id,new.location_id,rec.fifo_at,v_qty,v_origin); end if;
     v_remaining:=v_remaining-v_qty; v_already:=0; exit when v_remaining<=0;
   end loop;
   if v_remaining>0 then insert into public.invoice_stock_lots(product_id,location_id,fifo_at,quantity,origin_quantity) values(new.product_id,new.location_id,'-infinity',v_remaining,0); end if;
 elsif new.quantity_change<0 then
   if new.type='purchase_void' then
     select payment_term='legacy' and not exists(select 1 from public.invoice_stock_lots l join public.purchase_invoice_items i on i.id=l.invoice_item_id where i.invoice_id=new.reference_id) into v_legacy from public.purchase_invoices where id=new.reference_id;
     if not coalesce(v_legacy,false) then
       select id into strict v_item from public.purchase_invoice_items where invoice_id=new.reference_id and product_id=new.product_id;
       if not exists(select 1 from public.invoice_stock_lots where invoice_item_id=v_item and product_id=new.product_id and location_id=new.location_id group by invoice_item_id having sum(quantity)=-new.quantity_change and sum(origin_quantity)=-new.quantity_change) then raise exception 'Cannot void invoice: original stock was sold, adjusted, transferred or converted'; end if;
     end if;
   end if;
   for rec in select * from public.invoice_take_lots(new.product_id,new.location_id,-new.quantity_change,case when new.type='purchase_void' and not coalesce(v_legacy,false) then new.reference_id else null end,coalesce(v_legacy,false),case when new.type='purchase_void' and not coalesce(v_legacy,false) then v_item else null end) loop
     if new.type='sale' then perform 1 from public.purchase_invoices where id=(select invoice_id from public.purchase_invoice_items where id=rec.origin_id) for update; end if;
     insert into public.invoice_stock_allocations(movement_id,invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity,sale_id,kind)
     values(new.id,rec.origin_id,new.product_id,new.location_id,rec.received_at,rec.taken,rec.origin_taken,case when new.type='sale' then new.reference_id else null end,case when new.type in ('sale','transfer_out','purchase_void') then new.type else 'adjustment_out' end);
   end loop;
 else
   insert into public.invoice_stock_lots(product_id,location_id,fifo_at,quantity,origin_quantity) values(new.product_id,new.location_id,'-infinity',new.quantity_change,0);
 end if;
 return new;
end $$;
create trigger invoice_track_movement after insert on public.stock_movements for each row execute function public.invoice_track_movement();

create function public.invoice_track_conversion() returns trigger language plpgsql security definer set search_path=public as $$
declare src uuid; dst uuid; src_before numeric; dst_before numeric; src_qty numeric; dst_qty numeric; a record; remaining numeric; src_remaining numeric; q numeric; begin
 if new.direction='carton_to_pieces' then src:=new.carton_product_id; dst:=new.piece_product_id; src_before:=new.carton_quantity_before; dst_before:=new.piece_quantity_before; src_qty:=new.carton_quantity; dst_qty:=new.piece_quantity;
 else src:=new.piece_product_id; dst:=new.carton_product_id; src_before:=new.piece_quantity_before; dst_before:=new.carton_quantity_before; src_qty:=new.piece_quantity; dst_qty:=new.carton_quantity; end if;
 perform public.invoice_reconcile_before(src,new.location_id,src_before); perform public.invoice_reconcile_before(dst,new.location_id,dst_before);
 remaining:=dst_qty; src_remaining:=src_qty;
 for a in select * from public.invoice_take_lots(src,new.location_id,src_qty) loop
   src_remaining:=src_remaining-a.taken; q:=case when src_remaining=0 then remaining else least(remaining,a.taken*dst_qty/src_qty) end; remaining:=remaining-q;
   insert into public.invoice_stock_lots(invoice_item_id,product_id,location_id,fifo_at,quantity,origin_quantity) values(a.origin_id,dst,new.location_id,a.received_at,q,a.origin_taken);
 end loop;
 if abs(remaining)>0.00000001 then raise exception 'Conversion lot reconciliation failed'; end if;
 return new;
end $$;
create trigger invoice_track_conversion after insert on public.stock_conversions for each row execute function public.invoice_track_conversion();

create or replace function public.app_save_purchase_invoice_v2(
  p_invoice_id uuid,
  p_header jsonb,
  p_items jsonb,
  p_actor_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_number text;
  v_status text;
  v_current_location_id uuid;
  v_location_id uuid := (p_header->>'locationId')::uuid;
  v_key text := nullif(trim(coalesce(p_idempotency_key,'')), '');
  v_existing public.purchase_invoices%rowtype;
  v_item jsonb;
  v_subtotal numeric := 0;
  v_discount numeric := greatest(coalesce((p_header->>'discountAmount')::numeric, 0), 0);
  v_tax numeric := greatest(coalesce((p_header->>'taxAmount')::numeric, 0), 0);
  v_line_total numeric;
  v_line_discount numeric;
  v_quantity numeric;
  v_unit_cost numeric;
  v_effective numeric;
  v_amount_paid numeric := greatest(coalesce((p_header->>'amountPaid')::numeric, 0), 0);
  v_total numeric;
  v_payment_status text;
  v_term text := coalesce(nullif(p_header->>'paymentTerm',''),'legacy');
  v_duration integer := nullif(p_header->>'paymentDuration','')::integer;
  v_period text := nullif(p_header->>'paymentPeriod','');
begin
  perform public.app_assert_actor_location(p_actor_id, v_location_id, 'operations');

  if coalesce(length(trim(p_header->>'supplierInvoiceNumber')),0) > 0 and exists (
    select 1
    from public.purchase_invoices existing_invoice
    where existing_invoice.location_id = v_location_id
      and existing_invoice.status <> 'voided'
      and lower(trim(existing_invoice.supplier_invoice_number)) = lower(trim(p_header->>'supplierInvoiceNumber'))
      and lower(trim(existing_invoice.supplier_name)) = lower(trim(coalesce(p_header->>'supplierName','')))
      and (p_invoice_id is null or existing_invoice.id <> p_invoice_id)
  ) then
    raise exception 'This supplier invoice number has already been recorded for the selected location';
  end if;

  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one purchase item is required';
  end if;
  if (select count(distinct value->>'productId') from jsonb_array_elements(p_items)) <> jsonb_array_length(p_items) then
    raise exception 'A product cannot appear more than once in the same purchase invoice';
  end if;

  if p_invoice_id is null then
    if v_key is null or char_length(v_key) < 12 or char_length(v_key) > 120 then
      raise exception 'A valid idempotency key is required';
    end if;
    perform pg_advisory_xact_lock(hashtextextended(v_location_id::text || ':' || v_key, 0));
    select * into v_existing
    from public.purchase_invoices
    where location_id = v_location_id and idempotency_key = v_key;
    if found then
      return jsonb_build_object(
        'id', v_existing.id,
        'invoiceNumber', v_existing.invoice_number,
        'status', v_existing.status,
        'totalAmount', v_existing.total_amount,
        'idempotentReplay', true
      );
    end if;
    v_id := gen_random_uuid();
    v_number := public.app_reference('PINV');
  else
    select status, invoice_number, location_id into v_status, v_number, v_current_location_id
    from public.purchase_invoices where id = p_invoice_id for update;
    if not found then raise exception 'Purchase invoice not found'; end if;
    perform public.app_assert_actor_location(p_actor_id, v_current_location_id, 'operations');
    if v_status <> 'draft' then raise exception 'Only draft invoices can be edited'; end if;
    v_id := p_invoice_id;
  end if;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := greatest(coalesce((v_item->>'quantity')::numeric, 0), 0);
    v_unit_cost := greatest(coalesce((v_item->>'unitCost')::numeric, 0), 0);
    v_line_discount := greatest(coalesce((v_item->>'lineDiscount')::numeric, 0), 0);
    if v_quantity <= 0 then raise exception 'Every purchase quantity must be greater than zero'; end if;
    v_line_total := greatest((v_quantity * v_unit_cost) - v_line_discount, 0);
    v_subtotal := v_subtotal + v_line_total;
  end loop;

  if v_discount > v_subtotal then raise exception 'Invoice discount cannot exceed subtotal'; end if;
  v_total := greatest(v_subtotal - v_discount + v_tax, 0);
  if v_term not in ('legacy','sales70','delivery','timeline','sor90') then raise exception 'Invalid payment term'; end if;
  if v_term = 'legacy' and (p_invoice_id is null or not exists(select 1 from public.purchase_invoices where id=p_invoice_id and payment_term='legacy')) then raise exception 'Select an agreed payment term'; end if;
  if v_term <> 'legacy' and p_invoice_id is not null and exists(select 1 from public.purchase_invoices where id=p_invoice_id and payment_term='legacy' and amount_paid>0) then raise exception 'Legacy draft has recorded payments; reconcile before changing terms'; end if;
  if v_term <> 'legacy' and v_amount_paid > 0 then raise exception 'Record supplier payment only after delivery and eligibility'; end if;
  if v_term = 'timeline' then
    if v_duration is null or v_duration not between 1 and 3650 or v_period is null or v_period not in ('days','weeks','months') then raise exception 'Invalid agreed payment timeline'; end if;
  else v_duration := null; v_period := null; end if;
  if v_amount_paid > v_total then v_amount_paid := v_total; end if;
  v_payment_status := case when v_amount_paid <= 0 then 'unpaid' when v_amount_paid < v_total then 'partial' else 'paid' end;

  insert into public.purchase_invoices(
    id, invoice_number, supplier_id, supplier_name, supplier_phone, supplier_email,
    supplier_contact_person, supplier_address, supplier_invoice_number,
    location_id, purchase_date, due_date, subtotal, discount_amount, tax_amount,
    total_amount, amount_paid, payment_method, payment_status, payment_reference,
    status, notes, created_by, updated_by, idempotency_key, payment_term, payment_duration, payment_period
  ) values (
    v_id, v_number, nullif(p_header->>'supplierId','')::uuid,
    trim(coalesce(p_header->>'supplierName','')),
    trim(coalesce(p_header->>'supplierPhone','')),
    trim(coalesce(p_header->>'supplierEmail','')),
    trim(coalesce(p_header->>'supplierContactPerson','')),
    trim(coalesce(p_header->>'supplierAddress','')),
    trim(coalesce(p_header->>'supplierInvoiceNumber','')),
    v_location_id,
    coalesce(nullif(p_header->>'purchaseDate','')::timestamptz, now()),
    case when v_term='legacy' then nullif(p_header->>'dueDate','')::timestamptz else null end,
    v_subtotal, v_discount, v_tax, v_total, v_amount_paid,
    coalesce(nullif(p_header->>'paymentMethod',''),'credit'), v_payment_status,
    trim(coalesce(p_header->>'paymentReference','')), 'draft',
    trim(coalesce(p_header->>'notes','')), p_actor_id, p_actor_id, v_key, v_term, v_duration, v_period
  )
  on conflict (id) do update set
    supplier_id = excluded.supplier_id,
    supplier_name = excluded.supplier_name,
    supplier_phone = excluded.supplier_phone,
    supplier_email = excluded.supplier_email,
    supplier_contact_person = excluded.supplier_contact_person,
    supplier_address = excluded.supplier_address,
    supplier_invoice_number = excluded.supplier_invoice_number,
    location_id = excluded.location_id,
    purchase_date = excluded.purchase_date,
    due_date = excluded.due_date,
    payment_term = excluded.payment_term, payment_duration = excluded.payment_duration, payment_period = excluded.payment_period,
    subtotal = excluded.subtotal,
    discount_amount = excluded.discount_amount,
    tax_amount = excluded.tax_amount,
    total_amount = excluded.total_amount,
    amount_paid = excluded.amount_paid,
    payment_method = excluded.payment_method,
    payment_status = excluded.payment_status,
    payment_reference = excluded.payment_reference,
    notes = excluded.notes,
    updated_by = p_actor_id;

  delete from public.purchase_invoice_items where invoice_id = v_id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    v_unit_cost := greatest(coalesce((v_item->>'unitCost')::numeric, 0), 0);
    v_line_discount := greatest(coalesce((v_item->>'lineDiscount')::numeric, 0), 0);
    v_line_total := greatest((v_quantity * v_unit_cost) - v_line_discount, 0);
    v_effective := case when v_quantity > 0 then greatest((v_line_total - (v_discount * v_line_total / nullif(v_subtotal,0))) / v_quantity, 0) else 0 end;

    insert into public.purchase_invoice_items(
      invoice_id, product_id, product_name, sku, category, unit,
      quantity, unit_cost, line_discount, allocated_invoice_discount,
      effective_unit_cost, line_total
    ) values (
      v_id, (v_item->>'productId')::uuid,
      coalesce(v_item->>'productName',''), coalesce(v_item->>'sku',''),
      coalesce(v_item->>'category','Uncategorised'), coalesce(v_item->>'unit','piece'),
      v_quantity, v_unit_cost, v_line_discount,
      case when v_subtotal > 0 then v_discount * v_line_total / v_subtotal else 0 end,
      v_effective, v_line_total
    );
  end loop;

  return jsonb_build_object(
    'id', v_id, 'invoiceNumber', v_number, 'status', 'draft',
    'totalAmount', v_total, 'idempotentReplay', false
  );
end;
$$;


-- Delivery is confirmed by existing post action. Calculate deadlines in business-local calendar time.
create function public.invoice_delivery_terms() returns trigger language plpgsql security definer set search_path=public as $$ begin
 if old.status='draft' and new.status='posted' then
   if new.payment_term='delivery' then new.due_date:=new.posted_at;
   elsif new.payment_term='timeline' then new.due_date:=((new.posted_at at time zone 'Africa/Lagos')+case new.payment_period when 'days' then make_interval(days=>new.payment_duration) when 'weeks' then make_interval(weeks=>new.payment_duration) else make_interval(months=>new.payment_duration) end) at time zone 'Africa/Lagos'; end if;
 end if;
 if old.status='posted' and new.status='voided' and old.amount_paid>0 then raise exception 'Paid invoice cannot be voided; payment reversal is required'; end if;
 return new;
end $$;
create trigger invoice_delivery_terms before update on public.purchase_invoices for each row execute function public.invoice_delivery_terms();
create function public.invoice_refund_guard() returns trigger language plpgsql security definer set search_path=public as $$ begin
 if new.status in ('refunded','partially_refunded') and old.status is distinct from new.status and exists(select 1 from public.invoice_stock_allocations where sale_id=new.id and invoice_item_id is not null) then raise exception 'Tracked refunds require an invoice allocation reversal workflow'; end if;
 return new;
end $$;
create trigger invoice_refund_guard before update of status on public.sales for each row execute function public.invoice_refund_guard();
revoke all on function public.invoice_refund_guard() from public,anon,authenticated;

create view public.invoice_item_performance with (security_invoker=true) as
select i.id as item_id,i.invoice_id,i.product_id,i.quantity as received_quantity,
 coalesce(a.sold,0) as sold_quantity, coalesce(l.remaining,0) as remaining_quantity,
 coalesce(a.revenue,0) as sales_revenue, a.last_sale_at,
 case when exists(select 1 from public.invoice_stock_lots x where x.invoice_item_id=i.id) then true else false end as tracked
from public.purchase_invoice_items i
left join lateral (select sum(x.origin_quantity) sold, sum(x.quantity*si.unit_revenue) revenue,max(s.created_at) last_sale_at
 from public.invoice_stock_allocations x join public.sales s on s.id=x.sale_id
 left join lateral (select sum(line_total)/nullif(sum(quantity),0) unit_revenue from public.sale_items where sale_id=s.id and product_id=x.product_id) si on true
 where x.invoice_item_id=i.id and x.kind='sale' and s.status='completed') a on true
left join lateral (select sum(origin_quantity) remaining from public.invoice_stock_lots where invoice_item_id=i.id) l on true;
create view public.invoice_monitoring with (security_invoker=true) as
select p.id,p.payment_term,p.payment_duration,p.payment_period,p.due_date,p.posted_at,
 case when p.status='posted' and coalesce(t.tracked,false) then trunc(100*round(t.sold,10)/nullif(t.received,0),4) end as sales_percent,
 case when p.status='posted' and coalesce(t.tracked,false) then t.sold end as sold_quantity,
 case when p.status='posted' and coalesce(t.tracked,false) then t.received end as received_quantity,
 case when p.status='voided' then 'voided' when p.status='draft' then 'awaiting_delivery'
 when p.amount_paid>=p.total_amount then 'paid'
 when p.payment_term='legacy' then 'legacy_review'
 when p.payment_term in ('delivery','timeline') and p.due_date<=now() then case when p.due_date<now()-interval '1 day' then 'overdue' else 'due' end
 when p.payment_term in ('sales70','sor90') and not coalesce(t.tracked,false) then 'tracking_review'
 when p.payment_term='sales70' and round(t.sold,10)*100>=t.received*70 then 'due'
 when p.payment_term='sor90' and round(t.sold,10)*100>=t.received*90 then 'due'
 else 'not_due' end as eligibility
from public.purchase_invoices p left join lateral (select sum(received_quantity) received,sum(sold_quantity) sold,bool_and(tracked) tracked from public.invoice_item_performance where invoice_id=p.id) t on true;

create function public.record_supplier_invoice_payment(p_invoice uuid,p_amount numeric,p_method text,p_reference text,p_actor uuid) returns jsonb language plpgsql security definer set search_path=public as $$
declare inv public.purchase_invoices%rowtype; existing public.supplier_invoice_payments%rowtype; v_status text; v_role text; begin
 select * into inv from public.purchase_invoices where id=p_invoice for update; if not found then raise exception 'Invoice not found'; end if;
 v_role:=public.app_assert_actor_location(p_actor,inv.location_id,'operations');
 if v_role not in ('director','manager') then raise exception 'Only directors and managers can record supplier payments'; end if;
 if p_amount is null or p_amount<=0 or p_amount<>round(p_amount,2) or p_method is null or p_method not in ('cash','bank_transfer','card') or coalesce(length(trim(p_reference)),0) not between 1 and 150 then raise exception 'Invalid supplier payment details'; end if;
 select * into existing from public.supplier_invoice_payments where invoice_id=p_invoice and reference=trim(p_reference);
 if found then if existing.amount<>p_amount or existing.method<>p_method then raise exception 'Payment reference already used with different details'; end if; return jsonb_build_object('id',existing.id,'replay',true); end if;
 select eligibility into v_status from public.invoice_monitoring where id=p_invoice;
 if v_status not in ('due','overdue') then raise exception 'Invoice is not eligible for payment'; end if;
 if p_amount>inv.total_amount-inv.amount_paid then raise exception 'Payment exceeds outstanding balance'; end if;
 insert into public.supplier_invoice_payments(invoice_id,amount,method,reference,recorded_by) values(p_invoice,p_amount,p_method,trim(p_reference),p_actor);
 update public.purchase_invoices set amount_paid=amount_paid+p_amount,payment_status=case when amount_paid+p_amount>=total_amount then 'paid' else 'partial' end,payment_method=p_method,payment_reference=trim(p_reference),updated_by=p_actor where id=p_invoice;
 return jsonb_build_object('id',p_invoice,'replay',false);
end $$;

alter table public.invoice_stock_lots enable row level security;
alter table public.invoice_stock_allocations enable row level security;
alter table public.supplier_invoice_payments enable row level security;
revoke all on public.invoice_stock_lots,public.invoice_stock_allocations,public.supplier_invoice_payments,public.invoice_item_performance,public.invoice_monitoring from public,anon,authenticated;
grant select on public.invoice_stock_lots,public.invoice_stock_allocations,public.supplier_invoice_payments,public.invoice_item_performance,public.invoice_monitoring to service_role;
revoke all on function public.invoice_reconcile_before(uuid,uuid,numeric),public.invoice_take_lots(uuid,uuid,numeric,uuid,boolean,uuid),public.invoice_track_movement(),public.invoice_track_conversion(),public.invoice_delivery_terms(),public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) from public,anon,authenticated;
grant execute on function public.record_supplier_invoice_payment(uuid,numeric,text,text,uuid) to service_role;
commit;
