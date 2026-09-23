-- Transactional stock operations. These functions keep multi-row operations atomic.

begin;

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
  select * into inv
  from public.purchase_invoices
  where id = p_invoice_id
  for update;

  if not found then
    raise exception 'Purchase invoice not found' using errcode = 'P0002';
  end if;
  if inv.status <> 'draft' then
    raise exception 'Only draft purchase invoices can be posted';
  end if;

  for item in
    select * from public.purchase_invoice_items where invoice_id = inv.id order by created_at, id
  loop
    effective_cost := case
      when item.effective_unit_cost > 0 then item.effective_unit_cost
      else greatest((item.line_total - item.allocated_invoice_discount) / nullif(item.quantity, 0), 0)
    end;

    insert into public.stocks (
      product_id, location_id, quantity_in_stock, reserved_quantity,
      average_cost, last_purchase_price, last_restocked_at, created_by, updated_by
    ) values (
      item.product_id, inv.location_id, 0, 0, 0, item.unit_cost, now(), p_actor_id, p_actor_id
    )
    on conflict (product_id, location_id) do nothing;

    select * into stock_row
    from public.stocks
    where product_id = item.product_id and location_id = inv.location_id
    for update;

    before_qty := stock_row.quantity_in_stock;
    after_qty := before_qty + item.quantity;
    new_average := case
      when after_qty <= 0 then 0
      else ((before_qty * stock_row.average_cost) + (item.quantity * effective_cost)) / after_qty
    end;

    update public.stocks
    set quantity_in_stock = after_qty,
        average_cost = new_average,
        last_purchase_price = item.unit_cost,
        last_restocked_at = now(),
        updated_by = p_actor_id
    where id = stock_row.id;

    update public.products
    set cost_price = effective_cost,
        last_purchase_price = item.unit_cost,
        last_purchased_at = inv.purchase_date,
        updated_by = p_actor_id
    where id = item.product_id;

    movement_no := 'MOV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
    insert into public.stock_movements (
      movement_number, product_id, location_id, type,
      quantity_change, quantity_before, quantity_after,
      reserved_change, reserved_before, reserved_after,
      reason, reference_type, reference_id, reference_number, performed_by
    ) values (
      movement_no, item.product_id, inv.location_id, 'receipt',
      item.quantity, before_qty, after_qty,
      0, stock_row.reserved_quantity, stock_row.reserved_quantity,
      'Purchase invoice ' || inv.invoice_number,
      'receipt', inv.id, inv.invoice_number, p_actor_id
    );
  end loop;

  update public.purchase_invoices
  set status = 'posted', posted_by = p_actor_id, posted_at = now(), updated_by = p_actor_id
  where id = inv.id;

  return jsonb_build_object('id', inv.id, 'invoiceNumber', inv.invoice_number, 'status', 'posted');
end;
$$;
revoke all on function public.post_purchase_invoice(uuid,uuid) from public;
grant execute on function public.post_purchase_invoice(uuid,uuid) to service_role;

create or replace function public.convert_product_stock(
  p_rule_id uuid,
  p_location_id uuid,
  p_direction text,
  p_carton_quantity numeric,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  rule_row public.product_conversion_rules%rowtype;
  carton_stock public.stocks%rowtype;
  piece_stock public.stocks%rowtype;
  piece_quantity numeric;
  transfer_value numeric;
  carton_after numeric;
  piece_after numeric;
  carton_cost_after numeric;
  piece_cost_after numeric;
  conversion_id uuid;
  conversion_no text;
begin
  if p_direction not in ('carton_to_pieces','pieces_to_carton') then
    raise exception 'Invalid conversion direction';
  end if;
  if p_carton_quantity <= 0 then
    raise exception 'Carton quantity must be greater than zero';
  end if;

  select * into rule_row from public.product_conversion_rules
  where id = p_rule_id and is_active = true;
  if not found then raise exception 'Active conversion rule not found'; end if;

  -- A conversion rule can be created before both product/location stock rows exist.
  -- Ensure zero-balance rows exist so the destination side can be created atomically.
  -- If a missing row is the source side, the subsequent availability check still
  -- rejects the conversion and the transaction rolls this insert back.
  insert into public.stocks (
    product_id, location_id, quantity_in_stock, reserved_quantity,
    average_cost, created_by, updated_by
  ) values (
    rule_row.carton_product_id, p_location_id, 0, 0, 0, p_actor_id, p_actor_id
  ) on conflict (product_id, location_id) do nothing;

  insert into public.stocks (
    product_id, location_id, quantity_in_stock, reserved_quantity,
    average_cost, created_by, updated_by
  ) values (
    rule_row.piece_product_id, p_location_id, 0, 0, 0, p_actor_id, p_actor_id
  ) on conflict (product_id, location_id) do nothing;

  -- Always lock in the same carton-then-piece order to reduce deadlock risk when
  -- opposite conversion directions are posted concurrently.
  select * into carton_stock from public.stocks
  where product_id = rule_row.carton_product_id and location_id = p_location_id
  for update;

  select * into piece_stock from public.stocks
  where product_id = rule_row.piece_product_id and location_id = p_location_id
  for update;

  piece_quantity := p_carton_quantity * rule_row.pieces_per_carton;

  if p_direction = 'carton_to_pieces' then
    if carton_stock.available_quantity < p_carton_quantity then
      raise exception 'Insufficient available carton stock';
    end if;
    transfer_value := p_carton_quantity * carton_stock.average_cost;
    carton_after := carton_stock.quantity_in_stock - p_carton_quantity;
    piece_after := piece_stock.quantity_in_stock + piece_quantity;
    carton_cost_after := carton_stock.average_cost;
    piece_cost_after := case when piece_after = 0 then 0 else
      ((piece_stock.quantity_in_stock * piece_stock.average_cost) + transfer_value) / piece_after end;
  else
    if piece_stock.available_quantity < piece_quantity then
      raise exception 'Insufficient available piece stock';
    end if;
    transfer_value := piece_quantity * piece_stock.average_cost;
    piece_after := piece_stock.quantity_in_stock - piece_quantity;
    carton_after := carton_stock.quantity_in_stock + p_carton_quantity;
    piece_cost_after := piece_stock.average_cost;
    carton_cost_after := case when carton_after = 0 then 0 else
      ((carton_stock.quantity_in_stock * carton_stock.average_cost) + transfer_value) / carton_after end;
  end if;

  update public.stocks set quantity_in_stock = carton_after, average_cost = carton_cost_after, updated_by = p_actor_id
  where id = carton_stock.id;
  update public.stocks set quantity_in_stock = piece_after, average_cost = piece_cost_after, updated_by = p_actor_id
  where id = piece_stock.id;

  conversion_no := 'CNV-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 20));
  insert into public.stock_conversions (
    conversion_number, rule_id, location_id, direction,
    carton_product_id, piece_product_id, pieces_per_carton,
    carton_quantity, piece_quantity,
    carton_quantity_before, carton_quantity_after,
    piece_quantity_before, piece_quantity_after,
    carton_average_cost_before, carton_average_cost_after,
    piece_average_cost_before, piece_average_cost_after,
    reason, performed_by
  ) values (
    conversion_no, rule_row.id, p_location_id, p_direction,
    rule_row.carton_product_id, rule_row.piece_product_id, rule_row.pieces_per_carton,
    p_carton_quantity, piece_quantity,
    carton_stock.quantity_in_stock, carton_after,
    piece_stock.quantity_in_stock, piece_after,
    carton_stock.average_cost, carton_cost_after,
    piece_stock.average_cost, piece_cost_after,
    trim(p_reason), p_actor_id
  ) returning id into conversion_id;

  return jsonb_build_object(
    'id', conversion_id,
    'conversionNumber', conversion_no,
    'direction', p_direction,
    'cartonQuantity', p_carton_quantity,
    'pieceQuantity', piece_quantity,
    'cartonQuantityAfter', carton_after,
    'pieceQuantityAfter', piece_after
  );
end;
$$;
revoke all on function public.convert_product_stock(uuid,uuid,text,numeric,text,uuid) from public;
grant execute on function public.convert_product_stock(uuid,uuid,text,numeric,text,uuid) to service_role;

commit;
