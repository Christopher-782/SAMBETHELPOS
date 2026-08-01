
begin;

create or replace function public.app_reference(p_prefix text)
returns text
language sql
volatile
set search_path = public
as $$
  select upper(trim(p_prefix)) || '-' || to_char(clock_timestamp() at time zone 'Africa/Lagos', 'YYYYMMDDHH24MISS') || '-' || upper(substr(replace(gen_random_uuid()::text, '-', ''), 1, 6));
$$;

create or replace function public.app_adjust_stock(
  p_product_id uuid,
  p_location_id uuid,
  p_mode text,
  p_quantity numeric,
  p_reorder_level numeric,
  p_maximum_stock_level numeric,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stock public.stocks%rowtype;
  v_before numeric;
  v_after numeric;
  v_change numeric;
  v_type text;
  v_movement text;
begin
  if p_mode not in ('set','increase','decrease') then
    raise exception 'Adjustment mode must be set, increase or decrease';
  end if;
  if p_quantity < 0 then raise exception 'Quantity cannot be negative'; end if;
  if coalesce(length(trim(p_reason)), 0) < 3 then raise exception 'Enter an adjustment reason'; end if;

  insert into public.stocks(
    product_id, location_id, quantity_in_stock, reserved_quantity,
    average_cost, reorder_level, maximum_stock_level, created_by, updated_by
  )
  select p_product_id, p_location_id, 0, 0, coalesce(p.cost_price,0),
         coalesce(p_reorder_level,5), p_maximum_stock_level, p_actor_id, p_actor_id
  from public.products p where p.id = p_product_id
  on conflict (product_id, location_id) do nothing;

  select * into v_stock from public.stocks
  where product_id = p_product_id and location_id = p_location_id
  for update;
  if not found then raise exception 'Product or location stock record not found'; end if;

  v_before := v_stock.quantity_in_stock;
  v_after := case p_mode
    when 'set' then p_quantity
    when 'increase' then v_before + p_quantity
    else v_before - p_quantity
  end;

  if v_after < v_stock.reserved_quantity then
    raise exception 'Adjustment would reduce stock below reserved quantity';
  end if;
  if v_after < 0 then raise exception 'Adjustment would create negative stock'; end if;

  v_change := v_after - v_before;
  v_type := case when v_change > 0 then 'adjustment_in' when v_change < 0 then 'adjustment_out' else 'opening_stock' end;

  update public.stocks
  set quantity_in_stock = v_after,
      reorder_level = coalesce(p_reorder_level, reorder_level),
      maximum_stock_level = p_maximum_stock_level,
      updated_by = p_actor_id,
      last_restocked_at = case when v_change > 0 then now() else last_restocked_at end
  where id = v_stock.id;

  v_movement := public.app_reference('MOV');
  insert into public.stock_movements(
    movement_number, product_id, location_id, type,
    quantity_change, quantity_before, quantity_after,
    reserved_change, reserved_before, reserved_after,
    reason, reference_type, reference_number, performed_by
  ) values (
    v_movement, p_product_id, p_location_id, v_type,
    v_change, v_before, v_after,
    0, v_stock.reserved_quantity, v_stock.reserved_quantity,
    trim(p_reason), 'adjustment', v_movement, p_actor_id
  );

  return jsonb_build_object(
    'stockId', v_stock.id,
    'quantityBefore', v_before,
    'quantityAfter', v_after,
    'quantityChange', v_change,
    'movementNumber', v_movement
  );
end;
$$;

create or replace function public.app_save_purchase_invoice(
  p_invoice_id uuid,
  p_header jsonb,
  p_items jsonb,
  p_actor_id uuid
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
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'At least one purchase item is required';
  end if;

  if p_invoice_id is not null then
    select status, invoice_number into v_status, v_number
    from public.purchase_invoices where id = p_invoice_id for update;
    if not found then raise exception 'Purchase invoice not found'; end if;
    if v_status <> 'draft' then raise exception 'Only draft invoices can be edited'; end if;
    v_id := p_invoice_id;
  else
    v_id := gen_random_uuid();
    v_number := public.app_reference('PINV');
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
    status, notes, created_by, updated_by
  ) values (
    v_id, v_number, nullif(p_header->>'supplierId','')::uuid,
    trim(coalesce(p_header->>'supplierName','')),
    trim(coalesce(p_header->>'supplierPhone','')),
    trim(coalesce(p_header->>'supplierEmail','')),
    trim(coalesce(p_header->>'supplierContactPerson','')),
    trim(coalesce(p_header->>'supplierAddress','')),
    trim(coalesce(p_header->>'supplierInvoiceNumber','')),
    (p_header->>'locationId')::uuid,
    coalesce(nullif(p_header->>'purchaseDate','')::timestamptz, now()),
    nullif(p_header->>'dueDate','')::timestamptz,
    v_subtotal, v_discount, v_tax, v_total, v_amount_paid,
    coalesce(nullif(p_header->>'paymentMethod',''),'credit'), v_payment_status,
    trim(coalesce(p_header->>'paymentReference','')), 'draft',
    trim(coalesce(p_header->>'notes','')), p_actor_id, p_actor_id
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

  return jsonb_build_object('id', v_id, 'invoiceNumber', v_number, 'status', 'draft', 'totalAmount', v_total);
end;
$$;

create or replace function public.app_void_purchase_invoice(
  p_invoice_id uuid,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_invoice public.purchase_invoices%rowtype;
  v_item record;
  v_stock public.stocks%rowtype;
  v_before numeric;
  v_after numeric;
  v_movement text;
begin
  if coalesce(length(trim(p_reason)),0) < 5 then raise exception 'Enter a void reason containing at least five characters'; end if;
  select * into v_invoice from public.purchase_invoices where id = p_invoice_id for update;
  if not found then raise exception 'Purchase invoice not found'; end if;
  if v_invoice.status = 'voided' then raise exception 'Purchase invoice is already voided'; end if;

  if v_invoice.status = 'posted' then
    for v_item in select * from public.purchase_invoice_items where invoice_id = v_invoice.id
    loop
      select * into v_stock from public.stocks
      where product_id = v_item.product_id and location_id = v_invoice.location_id
      for update;
      if not found then raise exception 'Stock record required to reverse invoice is missing'; end if;
      if v_stock.quantity_in_stock - v_item.quantity < v_stock.reserved_quantity then
        raise exception 'Invoice cannot be voided because some received stock has been sold or reserved';
      end if;
      v_before := v_stock.quantity_in_stock;
      v_after := v_before - v_item.quantity;
      update public.stocks set quantity_in_stock = v_after, updated_by = p_actor_id where id = v_stock.id;
      v_movement := public.app_reference('MOV');
      insert into public.stock_movements(
        movement_number, product_id, location_id, type,
        quantity_change, quantity_before, quantity_after,
        reserved_change, reserved_before, reserved_after,
        reason, reference_type, reference_id, reference_number, performed_by
      ) values (
        v_movement, v_item.product_id, v_invoice.location_id, 'purchase_void',
        -v_item.quantity, v_before, v_after, 0, v_stock.reserved_quantity,
        v_stock.reserved_quantity, 'Voided purchase invoice ' || v_invoice.invoice_number,
        'receipt', v_invoice.id, v_invoice.invoice_number, p_actor_id
      );
    end loop;
  end if;

  update public.purchase_invoices
  set status='voided', voided_by=p_actor_id, voided_at=now(), void_reason=trim(p_reason), updated_by=p_actor_id
  where id=v_invoice.id;
  return jsonb_build_object('id',v_invoice.id,'invoiceNumber',v_invoice.invoice_number,'status','voided');
end;
$$;

create or replace function public.app_create_sale(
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
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale_id uuid := gen_random_uuid();
  v_sale_number text := public.app_reference('SALE');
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
begin
  if p_payment_method not in ('cash','card','transfer','pos','credit','mixed') then raise exception 'Invalid payment method'; end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items)=0 then raise exception 'Add at least one product to the sale'; end if;

  -- First pass locks and validates every stock row, then calculates subtotal.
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
    v_unit_price := greatest(coalesce(nullif(v_item->>'unitPrice','')::numeric,v_product.selling_price),0);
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
    customer_name,customer_phone,notes
  ) values (
    v_sale_id,v_sale_number,p_location_id,v_subtotal,greatest(coalesce(p_order_discount,0),0),
    greatest(coalesce(p_tax_amount,0),0),v_total,p_payment_method,v_paid,v_change,
    nullif(trim(p_payment_reference),''),'completed',p_actor_id,nullif(trim(p_customer_name),''),
    nullif(trim(p_customer_phone),''),trim(coalesce(p_notes,''))
  );

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity := (v_item->>'quantity')::numeric;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid;
    select * into v_stock from public.stocks where product_id=v_product.id and location_id=p_location_id for update;
    v_unit_price := greatest(coalesce(nullif(v_item->>'unitPrice','')::numeric,v_product.selling_price),0);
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

  return jsonb_build_object('id',v_sale_id,'saleNumber',v_sale_number,'grandTotal',v_total,'amountPaid',v_paid,'changeDue',v_change,'status','completed');
end;
$$;

create or replace function public.app_void_sale(
  p_sale_id uuid,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_sale public.sales%rowtype;
  v_item record;
  v_stock public.stocks%rowtype;
  v_before numeric;
  v_after numeric;
  v_movement text;
begin
  if coalesce(length(trim(p_reason)),0)<5 then raise exception 'Enter a reason containing at least five characters'; end if;
  select * into v_sale from public.sales where id=p_sale_id for update;
  if not found then raise exception 'Sale not found'; end if;
  if v_sale.status='voided' then raise exception 'Sale is already voided'; end if;
  if v_sale.status<>'completed' then raise exception 'Only a completed sale can be voided'; end if;

  for v_item in select * from public.sale_items where sale_id=v_sale.id
  loop
    insert into public.stocks(product_id,location_id,quantity_in_stock,reserved_quantity,average_cost,created_by,updated_by)
    values(v_item.product_id,v_sale.location_id,0,0,v_item.cost_price,p_actor_id,p_actor_id)
    on conflict(product_id,location_id) do nothing;
    select * into v_stock from public.stocks where product_id=v_item.product_id and location_id=v_sale.location_id for update;
    v_before:=v_stock.quantity_in_stock;
    v_after:=v_before+v_item.quantity;
    update public.stocks set quantity_in_stock=v_after,updated_by=p_actor_id where id=v_stock.id;
    v_movement:=public.app_reference('MOV');
    insert into public.stock_movements(
      movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,
      reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,performed_by
    ) values(
      v_movement,v_item.product_id,v_sale.location_id,'sale_void',v_item.quantity,v_before,v_after,
      0,v_stock.reserved_quantity,v_stock.reserved_quantity,'Voided sale '||v_sale.sale_number,
      'sale',v_sale.id,v_sale.sale_number,p_actor_id
    );
  end loop;

  update public.sales set status='voided',void_reason=trim(p_reason),voided_at=now(),voided_by=p_actor_id,updated_at=now() where id=v_sale.id;
  return jsonb_build_object('id',v_sale.id,'saleNumber',v_sale.sale_number,'status','voided');
end;
$$;

create or replace function public.app_create_transfer(
  p_source_location_id uuid,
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
  v_id uuid:=gen_random_uuid();
  v_number text:=public.app_reference('TRF');
  v_item jsonb;
  v_product public.products%rowtype;
  v_stock public.stocks%rowtype;
  v_quantity numeric;
  v_movement text;
begin
  if p_source_location_id=p_destination_location_id then raise exception 'Source and destination locations must be different'; end if;
  if jsonb_typeof(p_items)<>'array' or jsonb_array_length(p_items)=0 then raise exception 'Add at least one transfer item'; end if;
  insert into public.stock_transfers(id,transfer_number,source_location_id,destination_location_id,status,notes,sent_by,updated_by)
  values(v_id,v_number,p_source_location_id,p_destination_location_id,'pending',trim(coalesce(p_notes,'')),p_actor_id,p_actor_id);

  for v_item in select * from jsonb_array_elements(p_items)
  loop
    v_quantity:=greatest(coalesce((v_item->>'quantity')::numeric,0),0);
    if v_quantity<=0 then raise exception 'Transfer quantity must be greater than zero'; end if;
    select * into v_product from public.products where id=(v_item->>'productId')::uuid and is_active=true;
    if not found then raise exception 'Transfer product not found'; end if;
    select * into v_stock from public.stocks where product_id=v_product.id and location_id=p_source_location_id for update;
    if not found or v_stock.available_quantity<v_quantity then raise exception 'Insufficient available stock for %',v_product.name; end if;
    update public.stocks set reserved_quantity=reserved_quantity+v_quantity,updated_by=p_actor_id where id=v_stock.id;
    insert into public.stock_transfer_items(transfer_id,product_id,product_name,sku,unit,quantity)
    values(v_id,v_product.id,v_product.name,v_product.sku,v_product.unit,v_quantity);
    v_movement:=public.app_reference('MOV');
    insert into public.stock_movements(
      movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,
      reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,
      source_location_id,destination_location_id,performed_by
    ) values(
      v_movement,v_product.id,p_source_location_id,'transfer_reserved',0,v_stock.quantity_in_stock,v_stock.quantity_in_stock,
      v_quantity,v_stock.reserved_quantity,v_stock.reserved_quantity+v_quantity,'Reserved for transfer '||v_number,
      'transfer',v_id,v_number,p_source_location_id,p_destination_location_id,p_actor_id
    );
  end loop;
  insert into public.stock_transfer_history(transfer_id,event,performed_by,note) values(v_id,'sent',p_actor_id,'Transfer created and stock reserved.');
  return jsonb_build_object('id',v_id,'transferNumber',v_number,'status','pending');
end;
$$;

create or replace function public.app_accept_transfer(
  p_transfer_id uuid,
  p_note text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_transfer public.stock_transfers%rowtype;
  v_item record;
  v_source public.stocks%rowtype;
  v_destination public.stocks%rowtype;
  v_source_before numeric;
  v_dest_before numeric;
  v_new_average numeric;
  v_movement text;
begin
  select * into v_transfer from public.stock_transfers where id=p_transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if v_transfer.status<>'pending' then raise exception 'Only a pending transfer can be accepted'; end if;

  for v_item in select * from public.stock_transfer_items where transfer_id=v_transfer.id
  loop
    select * into v_source from public.stocks where product_id=v_item.product_id and location_id=v_transfer.source_location_id for update;
    if not found or v_source.reserved_quantity<v_item.quantity or v_source.quantity_in_stock<v_item.quantity then raise exception 'Reserved source stock is unavailable'; end if;
    insert into public.stocks(product_id,location_id,quantity_in_stock,reserved_quantity,average_cost,last_purchase_price,reorder_level,created_by,updated_by)
    values(v_item.product_id,v_transfer.destination_location_id,0,0,v_source.average_cost,v_source.last_purchase_price,v_source.reorder_level,p_actor_id,p_actor_id)
    on conflict(product_id,location_id) do nothing;
    select * into v_destination from public.stocks where product_id=v_item.product_id and location_id=v_transfer.destination_location_id for update;
    v_source_before:=v_source.quantity_in_stock;
    v_dest_before:=v_destination.quantity_in_stock;
    v_new_average:=case when v_dest_before+v_item.quantity=0 then 0 else ((v_dest_before*v_destination.average_cost)+(v_item.quantity*v_source.average_cost))/(v_dest_before+v_item.quantity) end;
    update public.stocks set quantity_in_stock=quantity_in_stock-v_item.quantity,reserved_quantity=reserved_quantity-v_item.quantity,updated_by=p_actor_id where id=v_source.id;
    update public.stocks set quantity_in_stock=quantity_in_stock+v_item.quantity,average_cost=v_new_average,last_restocked_at=now(),updated_by=p_actor_id where id=v_destination.id;

    v_movement:=public.app_reference('MOV');
    insert into public.stock_movements(movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,source_location_id,destination_location_id,performed_by)
    values(v_movement,v_item.product_id,v_transfer.source_location_id,'transfer_out',-v_item.quantity,v_source_before,v_source_before-v_item.quantity,-v_item.quantity,v_source.reserved_quantity,v_source.reserved_quantity-v_item.quantity,'Transfer accepted '||v_transfer.transfer_number,'transfer',v_transfer.id,v_transfer.transfer_number,v_transfer.source_location_id,v_transfer.destination_location_id,p_actor_id);
    v_movement:=public.app_reference('MOV');
    insert into public.stock_movements(movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,source_location_id,destination_location_id,performed_by)
    values(v_movement,v_item.product_id,v_transfer.destination_location_id,'transfer_in',v_item.quantity,v_dest_before,v_dest_before+v_item.quantity,0,v_destination.reserved_quantity,v_destination.reserved_quantity,'Received transfer '||v_transfer.transfer_number,'transfer',v_transfer.id,v_transfer.transfer_number,v_transfer.source_location_id,v_transfer.destination_location_id,p_actor_id);
  end loop;
  update public.stock_transfers set status='accepted',accepted_by=p_actor_id,accepted_at=now(),updated_by=p_actor_id where id=v_transfer.id;
  insert into public.stock_transfer_history(transfer_id,event,performed_by,note) values(v_transfer.id,'accepted',p_actor_id,trim(coalesce(p_note,'Transfer received and accepted.')));
  return jsonb_build_object('id',v_transfer.id,'transferNumber',v_transfer.transfer_number,'status','accepted');
end;
$$;

create or replace function public.app_close_transfer(
  p_transfer_id uuid,
  p_action text,
  p_reason text,
  p_actor_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_transfer public.stock_transfers%rowtype;
  v_item record;
  v_stock public.stocks%rowtype;
  v_movement text;
  v_status text;
  v_event text;
begin
  if p_action not in ('reject','cancel') then raise exception 'Transfer action must be reject or cancel'; end if;
  if coalesce(length(trim(p_reason)),0)<5 then raise exception 'Enter a reason containing at least five characters'; end if;
  select * into v_transfer from public.stock_transfers where id=p_transfer_id for update;
  if not found then raise exception 'Transfer not found'; end if;
  if v_transfer.status<>'pending' then raise exception 'Only a pending transfer can be closed'; end if;
  for v_item in select * from public.stock_transfer_items where transfer_id=v_transfer.id
  loop
    select * into v_stock from public.stocks where product_id=v_item.product_id and location_id=v_transfer.source_location_id for update;
    if found then
      update public.stocks set reserved_quantity=greatest(reserved_quantity-v_item.quantity,0),updated_by=p_actor_id where id=v_stock.id;
      v_movement:=public.app_reference('MOV');
      insert into public.stock_movements(movement_number,product_id,location_id,type,quantity_change,quantity_before,quantity_after,reserved_change,reserved_before,reserved_after,reason,reference_type,reference_id,reference_number,source_location_id,destination_location_id,performed_by)
      values(v_movement,v_item.product_id,v_transfer.source_location_id,'transfer_reservation_released',0,v_stock.quantity_in_stock,v_stock.quantity_in_stock,-least(v_item.quantity,v_stock.reserved_quantity),v_stock.reserved_quantity,greatest(v_stock.reserved_quantity-v_item.quantity,0),'Transfer reservation released '||v_transfer.transfer_number,'transfer',v_transfer.id,v_transfer.transfer_number,v_transfer.source_location_id,v_transfer.destination_location_id,p_actor_id);
    end if;
  end loop;
  v_status:=case when p_action='reject' then 'rejected' else 'cancelled' end;
  v_event:=v_status;
  if p_action='reject' then
    update public.stock_transfers set status='rejected',rejected_by=p_actor_id,rejected_at=now(),rejection_reason=trim(p_reason),updated_by=p_actor_id where id=v_transfer.id;
  else
    update public.stock_transfers set status='cancelled',cancelled_by=p_actor_id,cancelled_at=now(),cancellation_reason=trim(p_reason),updated_by=p_actor_id where id=v_transfer.id;
  end if;
  insert into public.stock_transfer_history(transfer_id,event,performed_by,note) values(v_transfer.id,v_event,p_actor_id,trim(p_reason));
  return jsonb_build_object('id',v_transfer.id,'transferNumber',v_transfer.transfer_number,'status',v_status);
end;
$$;

revoke all on function public.app_reference(text) from public;
revoke all on function public.app_adjust_stock(uuid,uuid,text,numeric,numeric,numeric,text,uuid) from public;
revoke all on function public.app_save_purchase_invoice(uuid,jsonb,jsonb,uuid) from public;
revoke all on function public.app_void_purchase_invoice(uuid,text,uuid) from public;
revoke all on function public.app_create_sale(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid) from public;
revoke all on function public.app_void_sale(uuid,text,uuid) from public;
revoke all on function public.app_create_transfer(uuid,uuid,jsonb,text,uuid) from public;
revoke all on function public.app_accept_transfer(uuid,text,uuid) from public;
revoke all on function public.app_close_transfer(uuid,text,text,uuid) from public;

grant execute on function public.app_reference(text) to service_role;
grant execute on function public.app_adjust_stock(uuid,uuid,text,numeric,numeric,numeric,text,uuid) to service_role;
grant execute on function public.app_save_purchase_invoice(uuid,jsonb,jsonb,uuid) to service_role;
grant execute on function public.app_void_purchase_invoice(uuid,text,uuid) to service_role;
grant execute on function public.app_create_sale(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid) to service_role;
grant execute on function public.app_void_sale(uuid,text,uuid) to service_role;
grant execute on function public.app_create_transfer(uuid,uuid,jsonb,text,uuid) to service_role;
grant execute on function public.app_accept_transfer(uuid,text,uuid) to service_role;
grant execute on function public.app_close_transfer(uuid,text,text,uuid) to service_role;

commit;

-- ===============================================================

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

-- ===============================================================

-- Private staff passport storage and chat indexes.
begin;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'staff-passports',
  'staff-passports',
  false,
  5242880,
  array['image/jpeg','image/png','image/webp']
)
on conflict (id) do update set
  public = false,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create index if not exists chat_messages_general_date_idx
  on public.chat_messages(created_at desc)
  where message_type='chat' and scope='general' and is_deleted=false;
create index if not exists chat_messages_direct_sender_recipient_date_idx
  on public.chat_messages(sender_id,recipient_user_id,created_at desc)
  where message_type='chat' and scope='direct' and is_deleted=false;
create index if not exists chat_messages_announcement_date_idx
  on public.chat_messages(created_at desc)
  where message_type='announcement' and is_deleted=false;
create index if not exists chat_read_receipts_user_message_idx
  on public.chat_read_receipts(user_id,message_id);
create index if not exists product_import_errors_import_row_idx
  on public.product_import_errors(import_id,row_number);

-- Data-free operational capability check used by the deployment validator.
create or replace function public.app_full_capabilities()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'ok',
      to_regprocedure('public.app_adjust_stock(uuid,uuid,text,numeric,numeric,numeric,text,uuid)') is not null and
      to_regprocedure('public.app_save_purchase_invoice(uuid,jsonb,jsonb,uuid)') is not null and
      to_regprocedure('public.app_create_sale(uuid,jsonb,numeric,numeric,text,numeric,text,text,text,text,uuid)') is not null and
      to_regprocedure('public.app_void_sale(uuid,text,uuid)') is not null and
      to_regprocedure('public.app_create_transfer(uuid,uuid,jsonb,text,uuid)') is not null and
      to_regprocedure('public.app_update_transfer(uuid,uuid,jsonb,text,uuid)') is not null and
      to_regprocedure('public.app_accept_transfer(uuid,text,uuid)') is not null and
      to_regprocedure('public.app_close_transfer(uuid,text,text,uuid)') is not null,
    'schemaVersion', 'full-202607310007',
    'storageBucket', exists(select 1 from storage.buckets where id='staff-passports')
  );
$$;
revoke all on function public.app_full_capabilities() from public;
grant execute on function public.app_full_capabilities() to service_role;

-- Update the public, data-free health function after the operational migrations.
create or replace function public.app_health()
returns jsonb
language sql
stable
security definer
set search_path = public
as $$
  select jsonb_build_object(
    'ok', true,
    'application', 'SAMBETHELPOS',
    'database', current_database(),
    'serverTime', now(),
    'schemaVersion', 'full-202607310007'
  );
$$;
revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon, authenticated, service_role;

commit;
