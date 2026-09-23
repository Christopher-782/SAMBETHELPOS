-- Fix carton/piece conversion when one side has no stock row at the selected location.
-- Safe to run on an existing installation.

begin;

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
