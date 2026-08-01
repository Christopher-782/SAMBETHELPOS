-- Transfer editing and richer POS catalogue.
begin;

create or replace function public.app_update_transfer(
  p_transfer_id uuid,
  p_destination_location_id uuid,
  p_items jsonb,
  p_notes text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_transfer public.stock_transfers%rowtype;
  v_old record;
  v_item jsonb;
  v_product public.products%rowtype;
  v_stock public.stocks%rowtype;
  v_quantity numeric;
  v_movement text;
begin
  select * into v_transfer from public.stock_transfers where id=p_transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if v_transfer.status <> 'pending' then raise exception 'Only a pending transfer can be edited'; end if;
  if v_transfer.source_location_id=p_destination_location_id then raise exception 'Source and destination locations must be different'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'Add at least one transfer item'; end if;

  -- Release reservations for the old lines.
  for v_old in select * from public.stock_transfer_items where transfer_id=v_transfer.id
  loop
    select * into v_stock from public.stocks
      where product_id=v_old.product_id and location_id=v_transfer.source_location_id for update;
    if found then
      update public.stocks set reserved_quantity=greatest(reserved_quantity-v_old.quantity,0),updated_by=p_actor_id where id=v_stock.id;
      v_movement:=public.app_reference('MOV');
      insert into public.stock_movements(
        movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,
        reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,
        source_location_id,destination_location_id,performed_by
      ) values(
        v_movement,v_old.product_id,v_transfer.source_location_id,'transfer_reservation_released',0,
        v_stock.quantity_in_stock,v_stock.quantity_in_stock,-least(v_old.quantity,v_stock.reserved_quantity),
        v_stock.reserved_quantity,greatest(v_stock.reserved_quantity-v_old.quantity,0),
        'Transfer reservation recalculated for '||v_transfer.transfer_number,'transfer',v_transfer.id,
        v_transfer.transfer_number,v_transfer.source_location_id,v_transfer.destination_location_id,p_actor_id
      );
    end if;
  end loop;

  delete from public.stock_transfer_items where transfer_id=v_transfer.id;

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity:=greatest(coalesce((v_item->>'quantity')::numeric,0),0);
    if v_quantity<=0 then raise exception 'Transfer quantity must be greater than zero'; end if;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active=true;
    if not found then raise exception 'Transfer product not found'; end if;
    select * into v_stock from public.stocks where product_id=v_product.id and location_id=v_transfer.source_location_id for update;
    if not found or v_stock.available_quantity<v_quantity then raise exception 'Insufficient available stock for %',v_product.name; end if;
    update public.stocks set reserved_quantity=reserved_quantity+v_quantity,updated_by=p_actor_id where id=v_stock.id;
    insert into public.stock_transfer_items(transfer_id,product_id,product_name,sku,unit,quantity)
      values(v_transfer.id,v_product.id,v_product.name,v_product.sku,v_product.unit,v_quantity);
    v_movement:=public.app_reference('MOV');
    insert into public.stock_movements(
      movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,
      reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,
      source_location_id,destination_location_id,performed_by
    ) values(
      v_movement,v_product.id,v_transfer.source_location_id,'transfer_reserved',0,v_stock.quantity_in_stock,
      v_stock.quantity_in_stock,v_quantity,v_stock.reserved_quantity,v_stock.reserved_quantity+v_quantity,
      'Reserved after transfer edit '||v_transfer.transfer_number,'transfer',v_transfer.id,v_transfer.transfer_number,
      v_transfer.source_location_id,p_destination_location_id,p_actor_id
    );
  end loop;

  update public.stock_transfers set destination_location_id=p_destination_location_id,
    notes=trim(coalesce(p_notes,'')),updated_by=p_actor_id where id=v_transfer.id;
  insert into public.stock_transfer_history(transfer_id,event,performed_by,note)
    values(v_transfer.id,'edited',p_actor_id,'Pending transfer items were updated.');
  return jsonb_build_object('id',v_transfer.id,'transferNumber',v_transfer.transfer_number,'status','pending');
end;
$$;

revoke all on function public.app_update_transfer(uuid,uuid,jsonb,text,uuid) from public;
grant execute on function public.app_update_transfer(uuid,uuid,jsonb,text,uuid) to service_role;

-- Recreate the POS function with full stock and image fields.
drop function if exists public.pos_catalog(uuid,text,integer);
create function public.pos_catalog(
  p_location_id uuid,
  p_query text default '',
  p_limit integer default 100
)
returns table (
  id uuid,
  name text,
  sku text,
  category text,
  brand text,
  unit text,
  selling_price numeric,
  cost_price numeric,
  image_url text,
  quantity_in_stock numeric,
  reserved_quantity numeric,
  available_quantity numeric,
  reorder_level numeric,
  maximum_stock_level numeric,
  primary_barcode text
)
language sql
stable
security definer
set search_path = public
as $$
  with cleaned as (select trim(coalesce(p_query,'')) q)
  select p.id,p.name,p.sku,p.category,p.brand,p.unit,p.selling_price,p.cost_price,p.image_url,
         s.quantity_in_stock,s.reserved_quantity,s.available_quantity,s.reorder_level,s.maximum_stock_level,
         pb.barcode
  from public.stocks s
  join public.products p on p.id=s.product_id
  left join lateral (
    select b.barcode from public.product_barcodes b where b.product_id=p.id
    order by b.is_primary desc,b.created_at,b.id limit 1
  ) pb on true
  cross join cleaned c
  where s.location_id=p_location_id and p.is_active=true and s.available_quantity>0
    and (c.q='' or lower(p.sku)=lower(c.q)
      or exists(select 1 from public.product_barcodes bx where bx.product_id=p.id and bx.barcode=c.q)
      or p.name ilike '%'||c.q||'%' or p.sku ilike '%'||c.q||'%'
      or p.category ilike '%'||c.q||'%' or p.brand ilike '%'||c.q||'%')
  order by case when lower(p.sku)=lower(c.q) then 0 else 1 end,p.name,p.sku
  limit least(greatest(coalesce(p_limit,100),1),250);
$$;
revoke all on function public.pos_catalog(uuid,text,integer) from public;
grant execute on function public.pos_catalog(uuid,text,integer) to service_role;

commit;
