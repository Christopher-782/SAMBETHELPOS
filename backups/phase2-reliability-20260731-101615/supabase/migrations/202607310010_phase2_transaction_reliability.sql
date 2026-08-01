-- SAMBETHELPOS Phase 2: transaction and data reliability.
-- Requires Phase 1 migration phase1-202607310009.
-- Adds idempotent sales and purchases, stable stock locking, restart-safe imports,
-- row-atomic import processing, database actor/location checks and integrity reporting.

begin;

-- A later purchase cost can exceed the current selling price. Keep both prices
-- non-negative and report below-cost products for management review instead of
-- blocking an otherwise valid purchase posting.
alter table public.products drop constraint if exists products_price_check;

create or replace function public.app_assert_actor_location(
  p_actor_id uuid,
  p_location_id uuid,
  p_capability text
)
returns text
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor public.app_users%rowtype;
  v_capability text := lower(trim(coalesce(p_capability, '')));
begin
  if p_actor_id is null then
    raise exception 'An authenticated application actor is required';
  end if;
  if p_location_id is null then
    raise exception 'A valid location is required';
  end if;

  select * into v_actor
  from public.app_users
  where id = p_actor_id and is_active = true;

  if not found or v_actor.auth_user_id is null then
    raise exception 'The application actor is inactive or unavailable';
  end if;

  if v_capability = 'pos' then
    if v_actor.role not in ('director','manager','supervisor','cashier') then
      raise exception 'The application actor does not have POS permission';
    end if;
  elsif v_capability = 'operations' then
    if v_actor.role not in ('director','manager','supervisor') then
      raise exception 'The application actor does not have operational permission';
    end if;
  elsif v_capability = 'administration' then
    if v_actor.role not in ('director','manager') then
      raise exception 'The application actor does not have administration permission';
    end if;
  else
    raise exception 'Unknown application capability';
  end if;

  if not exists (
    select 1 from public.locations
    where id = p_location_id and is_active = true
  ) then
    raise exception 'The selected location is inactive or unavailable';
  end if;

  if v_actor.role <> 'director' and not exists (
    select 1
    from public.user_location_access
    where user_id = v_actor.id and location_id = p_location_id
  ) then
    raise exception 'The application actor is not assigned to the selected location';
  end if;

  return v_actor.role;
end;
$$;

revoke all on function public.app_assert_actor_location(uuid,uuid,text) from public;
grant execute on function public.app_assert_actor_location(uuid,uuid,text) to service_role;


-- ---------------------------------------------------------------------------
-- Idempotent sales and purchase invoices
-- ---------------------------------------------------------------------------
alter table public.sales
  add column if not exists idempotency_key text;
alter table public.purchase_invoices
  add column if not exists idempotency_key text;

create unique index if not exists sales_location_idempotency_uidx
  on public.sales(location_id, idempotency_key)
  where idempotency_key is not null;
create unique index if not exists purchase_location_idempotency_uidx
  on public.purchase_invoices(location_id, idempotency_key)
  where idempotency_key is not null;

create or replace function public.app_create_sale_v2(
  p_location_id uuid,
  p_items jsonb,
  p_order_discount numeric,
  p_tax_amount numeric,
  p_payment_method text,
  p_amount_paid numeric,
  p_payment_reference text,
  p_customer_name text,
  p_customer_phone text,
  p_notes text,
  p_actor_id uuid,
  p_idempotency_key text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale_id uuid := gen_random_uuid();
  v_sale_number text := public.app_reference('SALE');
  v_existing public.sales%rowtype;
  v_key text := nullif(trim(coalesce(p_idempotency_key,'')), '');
  v_item jsonb;
  v_product public.products%rowtype;
  v_stock public.stocks%rowtype;
  v_quantity numeric;
  v_unit_price numeric;
  v_item_discount numeric;
  v_line_total numeric;
  v_subtotal numeric := 0;
  v_total numeric;
  v_paid numeric := greatest(coalesce(p_amount_paid,0),0);
  v_change numeric := 0;
  v_before numeric;
  v_after numeric;
  v_movement text;
  v_actor_role text;
begin
  v_actor_role := public.app_assert_actor_location(p_actor_id, p_location_id, 'pos');

  if v_key is null or char_length(v_key) < 12 or char_length(v_key) > 120 then
    raise exception 'A valid idempotency key is required';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_location_id::text || ':' || v_key, 0));

  select * into v_existing
  from public.sales
  where location_id = p_location_id and idempotency_key = v_key;

  if found then
    return jsonb_build_object(
      'id', v_existing.id,
      'saleNumber', v_existing.sale_number,
      'grandTotal', v_existing.grand_total,
      'amountPaid', v_existing.amount_paid,
      'changeDue', v_existing.change_due,
      'status', v_existing.status,
      'idempotentReplay', true
    );
  end if;

  if p_payment_method not in ('cash','card','transfer','pos','credit','mixed') then
    raise exception 'Invalid payment method';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then
    raise exception 'Add at least one product to the sale';
  end if;
  if (select count(distinct value->>'productId') from jsonb_array_elements(p_items)) <> jsonb_array_length(p_items) then
    raise exception 'A product cannot appear more than once in the same sale';
  end if;

  -- Acquire stock locks in a stable order to prevent concurrent multi-item sales from deadlocking.
  for v_stock in
    select s.* from public.stocks s
    where s.location_id = p_location_id
      and s.product_id in (select (value->>'productId')::uuid from jsonb_array_elements(p_items))
    order by s.product_id
    for update
  loop
    null;
  end loop;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := greatest(coalesce((v_item->>'quantity')::numeric,0),0);
    if v_quantity <= 0 then raise exception 'Sale quantity must be greater than zero'; end if;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active=true;
    if not found then raise exception 'An active sale product was not found'; end if;
    select * into v_stock from public.stocks
      where product_id=v_product.id and location_id=p_location_id for update;
    if not found then raise exception 'A product is not assigned to the selected location'; end if;
    if v_stock.available_quantity < v_quantity then raise exception 'Insufficient available stock for %', v_product.name; end if;
    v_unit_price := greatest(coalesce(v_product.selling_price,0),0);
    v_item_discount := greatest(coalesce((v_item->>'discountAmount')::numeric,0),0);
    if v_item_discount > v_quantity*v_unit_price then raise exception 'Item discount exceeds line value'; end if;
    v_subtotal := v_subtotal + (v_quantity*v_unit_price-v_item_discount);
  end loop;

  if greatest(coalesce(p_order_discount,0),0) > v_subtotal then raise exception 'Order discount cannot exceed subtotal'; end if;
  v_total := greatest(v_subtotal - greatest(coalesce(p_order_discount,0),0) + greatest(coalesce(p_tax_amount,0),0),0);
  if p_payment_method='cash' and v_paid < v_total then raise exception 'Amount received is less than the sale total'; end if;
  if p_payment_method <> 'cash' and p_payment_method <> 'credit' and coalesce(length(trim(p_payment_reference)),0)=0 then raise exception 'Payment reference is required'; end if;
  if p_payment_method <> 'credit' and v_paid < v_total then v_paid := v_total; end if;
  v_change := case when p_payment_method='cash' then greatest(v_paid-v_total,0) else 0 end;

  insert into public.sales(
    id,sale_number,location_id,subtotal,discount_amount,tax_amount,grand_total,
    payment_method,amount_paid,change_due,payment_reference,status,added_by,
    customer_name,customer_phone,notes,idempotency_key
  ) values (
    v_sale_id,v_sale_number,p_location_id,v_subtotal,greatest(coalesce(p_order_discount,0),0),
    greatest(coalesce(p_tax_amount,0),0),v_total,p_payment_method,v_paid,v_change,
    nullif(trim(p_payment_reference),''),'completed',p_actor_id,nullif(trim(p_customer_name),''),
    nullif(trim(p_customer_phone),''),trim(coalesce(p_notes,'')),v_key
  );

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid;
    select * into v_stock from public.stocks where product_id=v_product.id and location_id=p_location_id for update;
    v_unit_price := greatest(coalesce(v_product.selling_price,0),0);
    v_item_discount := greatest(coalesce((v_item->>'discountAmount')::numeric,0),0);
    v_line_total := greatest(v_quantity*v_unit_price-v_item_discount,0);

    insert into public.sale_items(
      sale_id,product_id,product_name,sku,category,brand,unit,quantity,
      unit_price,cost_price,discount_amount,line_total
    ) values (
      v_sale_id,v_product.id,v_product.name,v_product.sku,v_product.category,v_product.brand,
      v_product.unit,v_quantity,v_unit_price,coalesce(nullif(v_stock.average_cost,0),v_product.cost_price),
      v_item_discount,v_line_total
    );

    v_before := v_stock.quantity_in_stock;
    v_after := v_before-v_quantity;
    update public.stocks set quantity_in_stock=v_after,last_sold_at=now(),updated_by=p_actor_id where id=v_stock.id;
    v_movement := public.app_reference('MOV');
    insert into public.stock_movements(
      movement_number,product_id,location_id,type,quantity_change,quantity_before,
      quantity_after,reserved_change,reserved_before,reserved_after,reason,
      reference_type,reference_id,reference_number,performed_by
    ) values (
      v_movement,v_product.id,p_location_id,'sale',-v_quantity,v_before,v_after,0,
      v_stock.reserved_quantity,v_stock.reserved_quantity,'Sale '||v_sale_number,
      'sale',v_sale_id,v_sale_number,p_actor_id
    );
  end loop;

  return jsonb_build_object(
    'id',v_sale_id,'saleNumber',v_sale_number,'grandTotal',v_total,
    'amountPaid',v_paid,'changeDue',v_change,'status','completed','idempotentReplay',false
  );
end;
$$;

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
  if v_amount_paid > v_total then v_amount_paid := v_total; end if;
  v_payment_status := case when v_amount_paid <= 0 then 'unpaid' when v_amount_paid < v_total then 'partial' else 'paid' end;

  insert into public.purchase_invoices(
    id, invoice_number, supplier_id, supplier_name, supplier_phone, supplier_email,
    supplier_contact_person, supplier_address, supplier_invoice_number,
    location_id, purchase_date, due_date, subtotal, discount_amount, tax_amount,
    total_amount, amount_paid, payment_method, payment_status, payment_reference,
    status, notes, created_by, updated_by, idempotency_key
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
    nullif(p_header->>'dueDate','')::timestamptz,
    v_subtotal, v_discount, v_tax, v_total, v_amount_paid,
    coalesce(nullif(p_header->>'paymentMethod',''),'credit'), v_payment_status,
    trim(coalesce(p_header->>'paymentReference','')), 'draft',
    trim(coalesce(p_header->>'notes','')), p_actor_id, p_actor_id, v_key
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

revoke all on function public.app_create_sale_v2(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid,text) from public;
revoke all on function public.app_save_purchase_invoice_v2(uuid,jsonb,jsonb,uuid,text) from public;
grant execute on function public.app_create_sale_v2(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid,text) to service_role;
grant execute on function public.app_save_purchase_invoice_v2(uuid,jsonb,jsonb,uuid,text) to service_role;


-- Idempotent, deadlock-resistant purchase posting.
create or replace function public.post_purchase_invoice(
  p_invoice_id uuid,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  inv public.purchase_invoices%rowtype;
  item record;
  stock_row public.stocks%rowtype;
  before_qty numeric;
  after_qty numeric;
  new_average numeric;
  effective_cost numeric;
  movement_no text;
begin
  select * into inv from public.purchase_invoices where id = p_invoice_id for update;
  if not found then raise exception 'Purchase invoice not found' using errcode = 'P0002'; end if;
  perform public.app_assert_actor_location(p_actor_id, inv.location_id, 'operations');
  if inv.status = 'posted' then
    return jsonb_build_object('id', inv.id, 'invoiceNumber', inv.invoice_number, 'status', 'posted', 'idempotentReplay', true);
  end if;
  if inv.status <> 'draft' then raise exception 'Only draft purchase invoices can be posted'; end if;
  if exists (
    select 1 from public.purchase_invoice_items where invoice_id = inv.id
    group by product_id having count(*) > 1
  ) then raise exception 'A product cannot appear more than once in the same purchase invoice'; end if;

  insert into public.stocks(product_id, location_id, quantity_in_stock, reserved_quantity, average_cost, last_purchase_price, last_restocked_at, created_by, updated_by)
  select i.product_id, inv.location_id, 0, 0, 0, i.unit_cost, now(), p_actor_id, p_actor_id
  from public.purchase_invoice_items i where i.invoice_id = inv.id
  on conflict (product_id, location_id) do nothing;

  -- Lock all affected stock rows in a stable product order.
  for stock_row in
    select s.* from public.stocks s
    where s.location_id = inv.location_id
      and s.product_id in (select i.product_id from public.purchase_invoice_items i where i.invoice_id = inv.id)
    order by s.product_id
    for update
  loop
    null;
  end loop;

  for item in
    select * from public.purchase_invoice_items where invoice_id = inv.id order by product_id, id
  loop
    effective_cost := case when item.effective_unit_cost > 0 then item.effective_unit_cost else greatest((item.line_total - item.allocated_invoice_discount) / nullif(item.quantity, 0), 0) end;
    select * into stock_row from public.stocks where product_id = item.product_id and location_id = inv.location_id for update;
    before_qty := stock_row.quantity_in_stock;
    after_qty := before_qty + item.quantity;
    new_average := case when after_qty <= 0 then 0 else ((before_qty * stock_row.average_cost) + (item.quantity * effective_cost)) / after_qty end;
    update public.stocks set quantity_in_stock = after_qty, average_cost = new_average, last_purchase_price = item.unit_cost, last_restocked_at = now(), updated_by = p_actor_id where id = stock_row.id;
    update public.products set cost_price = effective_cost, last_purchase_price = item.unit_cost, last_purchased_at = inv.purchase_date, updated_by = p_actor_id where id = item.product_id;
    movement_no := public.app_reference('MOV');
    insert into public.stock_movements(movement_number, product_id, location_id, type, quantity_change, quantity_before, quantity_after, reserved_change, reserved_before, reserved_after, reason, reference_type, reference_id, reference_number, performed_by)
    values (movement_no, item.product_id, inv.location_id, 'receipt', item.quantity, before_qty, after_qty, 0, stock_row.reserved_quantity, stock_row.reserved_quantity, 'Purchase invoice ' || inv.invoice_number, 'receipt', inv.id, inv.invoice_number, p_actor_id);
  end loop;

  update public.purchase_invoices set status = 'posted', posted_by = p_actor_id, posted_at = now(), updated_by = p_actor_id where id = inv.id;
  return jsonb_build_object('id', inv.id, 'invoiceNumber', inv.invoice_number, 'status', 'posted', 'idempotentReplay', false);
end;
$$;
revoke all on function public.post_purchase_invoice(uuid,uuid) from public;
grant execute on function public.post_purchase_invoice(uuid,uuid) to service_role;


-- ---------------------------------------------------------------------------
-- Restart-safe, row-atomic import queue
-- ---------------------------------------------------------------------------
alter table public.product_imports
  add column if not exists source_object_path text,
  add column if not exists source_mime_type text,
  add column if not exists actor_snapshot jsonb not null default '{}'::jsonb,
  add column if not exists lease_owner text,
  add column if not exists lease_expires_at timestamptz,
  add column if not exists heartbeat_at timestamptz,
  add column if not exists cancellation_requested boolean not null default false,
  add column if not exists retry_count integer not null default 0;

create table if not exists public.product_import_row_results (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.product_imports(id) on delete cascade,
  row_number integer not null,
  sku text not null default '',
  name text not null default '',
  outcome text not null check (outcome in ('created','updated','skipped','failed')),
  stock_record_created boolean not null default false,
  message text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique(import_id, row_number)
);

create index if not exists product_import_row_results_import_outcome_idx
  on public.product_import_row_results(import_id, outcome, row_number);
create index if not exists product_imports_lease_idx
  on public.product_imports(status, lease_expires_at, updated_at)
  where status in ('queued','validating','processing','finalizing');

alter table public.product_import_row_results enable row level security;
grant all on table public.product_import_row_results to service_role;
revoke all on table public.product_import_row_results from anon, authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'product-imports',
  'product-imports',
  false,
  10485760,
  array[
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    'application/vnd.ms-excel.sheet.macroEnabled.12',
    'text/csv',
    'application/csv',
    'application/octet-stream'
  ]
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.app_claim_product_import(
  p_import_id uuid,
  p_worker_id text,
  p_lease_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.product_imports
  set lease_owner = p_worker_id,
      lease_expires_at = now() + make_interval(secs => greatest(coalesce(p_lease_seconds,120),30)),
      heartbeat_at = now(),
      retry_count = case when lease_owner is null then retry_count else retry_count + 1 end,
      updated_at = now()
  where id = p_import_id
    and status in ('queued','validating','processing','finalizing')
    and cancellation_requested = false
    and (
      lease_owner is null
      or lease_expires_at is null
      or lease_expires_at < now()
      or lease_owner = p_worker_id
    );
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.app_heartbeat_product_import(
  p_import_id uuid,
  p_worker_id text,
  p_lease_seconds integer default 120
)
returns boolean
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer := 0;
begin
  update public.product_imports
  set heartbeat_at = now(),
      lease_expires_at = now() + make_interval(secs => greatest(coalesce(p_lease_seconds,120),30)),
      updated_at = now()
  where id = p_import_id
    and lease_owner = p_worker_id
    and status in ('queued','validating','processing','finalizing');
  get diagnostics v_count = row_count;
  return v_count > 0;
end;
$$;

create or replace function public.app_release_product_import(
  p_import_id uuid,
  p_worker_id text
)
returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.product_imports
  set lease_owner = null,
      lease_expires_at = null,
      heartbeat_at = now(),
      updated_at = now()
  where id = p_import_id and lease_owner = p_worker_id;
end;
$$;

create or replace function public.app_import_product_row(
  p_import_id uuid,
  p_row jsonb,
  p_duplicate_mode text,
  p_actor_id uuid,
  p_import_number text
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row_number integer := (p_row->>'rowNumber')::integer;
  v_name text := trim(coalesce(p_row->>'name',''));
  v_sku text := upper(trim(coalesce(p_row->>'sku','')));
  v_product public.products%rowtype;
  v_existing_result public.product_import_row_results%rowtype;
  v_barcode text;
  v_owner uuid;
  v_outcome text;
  v_stock_created boolean := false;
  v_location_id uuid := (p_row->>'initialLocationId')::uuid;
  v_barcodes jsonb := coalesce(p_row->'barcodes','[]'::jsonb);
  v_error text;
begin
  perform public.app_assert_actor_location(p_actor_id, v_location_id, 'operations');

  if p_duplicate_mode not in ('skip','update','reject') then
    raise exception 'Invalid duplicate mode';
  end if;

  select * into v_existing_result
  from public.product_import_row_results
  where import_id = p_import_id and row_number = v_row_number;

  if found then
    return jsonb_build_object(
      'ok', v_existing_result.outcome <> 'failed',
      'outcome', v_existing_result.outcome,
      'stockRecordCreated', v_existing_result.stock_record_created,
      'message', v_existing_result.message,
      'resumed', true
    );
  end if;

  begin
    perform pg_advisory_xact_lock(hashtextextended(v_sku, 0));
    select * into v_product from public.products where sku = v_sku for update;

    if found and p_duplicate_mode = 'reject' then
      raise exception 'SKU % already exists', v_sku;
    elsif found and p_duplicate_mode = 'skip' then
      v_outcome := 'skipped';
    elsif found then
      update public.products
      set name = v_name,
          category = coalesce(nullif(trim(p_row->>'category'),''),'Uncategorised'),
          brand = trim(coalesce(p_row->>'brand','')),
          description = trim(coalesce(p_row->>'description','')),
          unit = coalesce(nullif(trim(p_row->>'unit'),''),'piece'),
          cost_price = greatest(coalesce((p_row->>'costPrice')::numeric,0),0),
          selling_price = greatest(coalesce((p_row->>'sellingPrice')::numeric,0),0),
          image_url = nullif(trim(coalesce(p_row->>'imageUrl','')),''),
          is_active = coalesce((p_row->>'isActive')::boolean,true),
          updated_by = p_actor_id,
          updated_at = now()
      where id = v_product.id
      returning * into v_product;
      v_outcome := 'updated';
    else
      insert into public.products(
        name,sku,category,brand,description,unit,cost_price,selling_price,image_url,
        is_active,created_by,updated_by
      ) values (
        v_name,v_sku,coalesce(nullif(trim(p_row->>'category'),''),'Uncategorised'),
        trim(coalesce(p_row->>'brand','')),trim(coalesce(p_row->>'description','')),
        coalesce(nullif(trim(p_row->>'unit'),''),'piece'),
        greatest(coalesce((p_row->>'costPrice')::numeric,0),0),
        greatest(coalesce((p_row->>'sellingPrice')::numeric,0),0),
        nullif(trim(coalesce(p_row->>'imageUrl','')),''),
        coalesce((p_row->>'isActive')::boolean,true),p_actor_id,p_actor_id
      ) returning * into v_product;
      v_outcome := 'created';
    end if;

    if jsonb_array_length(v_barcodes) > 0 and (v_outcome = 'created' or p_duplicate_mode = 'update') then
      for v_barcode in select jsonb_array_elements_text(v_barcodes)
      loop
        select product_id into v_owner
        from public.product_barcodes
        where barcode = v_barcode;
        if found and v_owner <> v_product.id then
          raise exception 'Barcode % belongs to another product', v_barcode;
        end if;
      end loop;

      if v_outcome = 'updated' then
        delete from public.product_barcodes where product_id = v_product.id;
      end if;

      insert into public.product_barcodes(product_id,barcode,is_primary)
      select v_product.id, value, ordinality = 1
      from jsonb_array_elements_text(v_barcodes) with ordinality as b(value, ordinality)
      on conflict (barcode) do nothing;
    end if;

    if not exists (
      select 1 from public.stocks
      where product_id = v_product.id and location_id = v_location_id
    ) then
      perform public.app_adjust_stock(
        v_product.id,
        v_location_id,
        'set',
        greatest(coalesce((p_row->>'initialQuantity')::numeric,0),0),
        greatest(coalesce((p_row->>'reorderLevel')::numeric,5),0),
        nullif(p_row->>'maximumStockLevel','')::numeric,
        coalesce(nullif(trim(p_row->>'uploadNote'),''),'Opening stock from ' || p_import_number),
        p_actor_id
      );
      v_stock_created := true;
    end if;

    insert into public.product_import_row_results(
      import_id,row_number,sku,name,outcome,stock_record_created,message
    ) values (
      p_import_id,v_row_number,v_sku,v_name,v_outcome,v_stock_created,''
    );

    return jsonb_build_object(
      'ok', true,
      'outcome', v_outcome,
      'stockRecordCreated', v_stock_created,
      'message', '',
      'resumed', false
    );
  exception when others then
    v_error := sqlerrm;
    insert into public.product_import_row_results(
      import_id,row_number,sku,name,outcome,stock_record_created,message
    ) values (
      p_import_id,v_row_number,v_sku,v_name,'failed',false,v_error
    )
    on conflict (import_id,row_number) do nothing;

    return jsonb_build_object(
      'ok', false,
      'outcome', 'failed',
      'stockRecordCreated', false,
      'message', v_error,
      'resumed', false
    );
  end;
end;
$$;

revoke all on function public.app_claim_product_import(uuid,text,integer) from public;
revoke all on function public.app_heartbeat_product_import(uuid,text,integer) from public;
revoke all on function public.app_release_product_import(uuid,text) from public;
revoke all on function public.app_import_product_row(uuid,jsonb,text,uuid,text) from public;
grant execute on function public.app_claim_product_import(uuid,text,integer) to service_role;
grant execute on function public.app_heartbeat_product_import(uuid,text,integer) to service_role;
grant execute on function public.app_release_product_import(uuid,text) to service_role;
grant execute on function public.app_import_product_row(uuid,jsonb,text,uuid,text) to service_role;




-- Production integrity report
-- ---------------------------------------------------------------------------
create or replace function public.app_phase2_integrity_report()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  with metrics as (
    select
      (select count(*) from public.app_users where is_active = true and role = 'director') as active_directors,
      (select count(*) from public.app_users where is_active = true and auth_user_id is null) as active_users_without_auth,
      (select count(*) from public.app_users where is_active = true and role = 'director' and has_all_location_access is not true) as director_scope_violations,
      (select count(*) from public.app_users where is_active = true and role <> 'director' and has_all_location_access is true) as non_director_scope_violations,
      (
        select count(*)
        from public.app_users u
        where u.is_active = true
          and u.role <> 'director'
          and (
            select count(*)
            from public.user_location_access ula
            join public.locations l on l.id = ula.location_id and l.is_active = true
            where ula.user_id = u.id
          ) <> 1
      ) as non_director_assignment_violations,
      (select count(*) from public.stocks where quantity_in_stock < 0) as negative_stock_records,
      (select count(*) from public.stocks where reserved_quantity < 0 or reserved_quantity > quantity_in_stock) as invalid_reservations,
      (select count(*) from public.products where is_active = true and selling_price < cost_price) as products_below_cost,
      (
        select count(*)
        from public.stock_movements
        where abs(quantity_after - (quantity_before + quantity_change)) > 0.0001
           or abs(reserved_after - (reserved_before + reserved_change)) > 0.0001
      ) as movement_balance_violations,
      (
        select count(*)
        from public.sales
        where abs(grand_total - greatest(subtotal - discount_amount + tax_amount, 0)) > 0.01
      ) as sale_total_violations,
      (
        select count(*)
        from public.purchase_invoices
        where abs(total_amount - greatest(subtotal - discount_amount + tax_amount, 0)) > 0.01
      ) as purchase_total_violations
  )
  select jsonb_build_object(
    'ok',
      active_directors >= 1 and
      active_users_without_auth = 0 and
      director_scope_violations = 0 and
      non_director_scope_violations = 0 and
      non_director_assignment_violations = 0 and
      negative_stock_records = 0 and
      invalid_reservations = 0 and
      movement_balance_violations = 0 and
      sale_total_violations = 0 and
      purchase_total_violations = 0,
    'metrics', jsonb_build_object(
      'activeDirectors', active_directors,
      'activeUsersWithoutAuth', active_users_without_auth,
      'directorScopeViolations', director_scope_violations,
      'nonDirectorScopeViolations', non_director_scope_violations,
      'nonDirectorAssignmentViolations', non_director_assignment_violations,
      'negativeStockRecords', negative_stock_records,
      'invalidReservations', invalid_reservations,
      'productsBelowCost', products_below_cost,
      'movementBalanceViolations', movement_balance_violations,
      'saleTotalViolations', sale_total_violations,
      'purchaseTotalViolations', purchase_total_violations
    )
  )
  from metrics;
$$;

revoke all on function public.app_phase2_integrity_report() from public;
grant execute on function public.app_phase2_integrity_report() to service_role;

-- ---------------------------------------------------------------------------


-- ---------------------------------------------------------------------------
-- Phase 2 capability and health checks
-- ---------------------------------------------------------------------------
create or replace function public.phase2_reliability_capabilities()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'ok',
      to_regprocedure('public.app_assert_actor_location(uuid,uuid,text)') is not null and
      to_regprocedure('public.app_create_sale_v2(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid,text)') is not null and
      to_regprocedure('public.app_save_purchase_invoice_v2(uuid,jsonb,jsonb,uuid,text)') is not null and
      to_regprocedure('public.app_import_product_row(uuid,jsonb,text,uuid,text)') is not null and
      to_regprocedure('public.app_phase2_integrity_report()') is not null and
      to_regclass('public.product_import_row_results') is not null,
    'schemaVersion','phase2-202607310010',
    'idempotentSales',to_regprocedure('public.app_create_sale_v2(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid,text)') is not null,
    'idempotentPurchases',to_regprocedure('public.app_save_purchase_invoice_v2(uuid,jsonb,jsonb,uuid,text)') is not null,
    'atomicPurchasePosting',to_regprocedure('public.post_purchase_invoice(uuid,uuid)') is not null,
    'durableImports',to_regclass('public.product_import_row_results') is not null,
    'databaseActorChecks',to_regprocedure('public.app_assert_actor_location(uuid,uuid,text)') is not null,
    'integrityReport',to_regprocedure('public.app_phase2_integrity_report()') is not null
  );
$$;
revoke all on function public.phase2_reliability_capabilities() from public;
grant execute on function public.phase2_reliability_capabilities() to service_role;

create or replace function public.app_health()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
select jsonb_build_object(
  'ok',true,
  'application','SAMBETHELPOS',
  'database',current_database(),
  'serverTime',now(),
  'schemaVersion','phase2-202607310010'
);
$$;
revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon,authenticated,service_role;

commit;

notify pgrst, 'reload schema';
