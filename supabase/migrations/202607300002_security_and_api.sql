-- Fresh-start security: the trusted server is the only privileged operational client.
-- Browser/public keys cannot read or mutate operational tables directly.

begin;

-- Enable RLS on every exposed operational table.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'locations','app_users','user_location_access','products','product_barcodes','stocks',
    'suppliers','purchase_invoices','purchase_invoice_items','sales','sale_items','expenses',
    'stock_movements','stock_transfers','stock_transfer_items','stock_transfer_history',
    'product_conversion_rules','stock_conversions','product_imports','product_import_errors',
    'staff','chat_messages','chat_read_receipts'
  ]
  loop
    execute format('alter table public.%I enable row level security', table_name);
    execute format('revoke all on table public.%I from anon, authenticated', table_name);
    execute format('grant all on table public.%I to service_role', table_name);
  end loop;
end $$;

-- Safe public connection test. It exposes no business data.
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
    'schemaVersion', 'fresh-202607300003'
  );
$$;
revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon, authenticated, service_role;

-- Fast, location-scoped POS catalogue. Only the trusted backend can call it.
create or replace function public.pos_catalog(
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
  available_quantity numeric,
  primary_barcode text
)
language sql
stable
security definer
set search_path = public
as $$
  with cleaned as (
    select trim(coalesce(p_query, '')) as q
  )
  select
    p.id,
    p.name,
    p.sku,
    p.category,
    p.brand,
    p.unit,
    p.selling_price,
    p.cost_price,
    s.available_quantity,
    pb.barcode as primary_barcode
  from public.stocks s
  join public.products p on p.id = s.product_id
  left join lateral (
    select b.barcode
    from public.product_barcodes b
    where b.product_id = p.id
    order by b.is_primary desc, b.created_at asc
    limit 1
  ) pb on true
  cross join cleaned c
  where s.location_id = p_location_id
    and p.is_active = true
    and s.available_quantity > 0
    and (
      c.q = ''
      or lower(p.sku) = lower(c.q)
      or exists (
        select 1 from public.product_barcodes bx
        where bx.product_id = p.id and bx.barcode = c.q
      )
      or p.name ilike '%' || c.q || '%'
      or p.sku ilike '%' || c.q || '%'
    )
  order by
    case when lower(p.sku) = lower(c.q) then 0 else 1 end,
    p.name asc
  limit least(greatest(coalesce(p_limit, 100), 1), 250);
$$;
revoke all on function public.pos_catalog(uuid,text,integer) from public;
grant execute on function public.pos_catalog(uuid,text,integer) to service_role;

commit;
