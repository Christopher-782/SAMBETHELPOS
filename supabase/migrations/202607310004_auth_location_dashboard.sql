-- SAMBETHELPOS Supabase Phase 2
-- Fast dashboard data for the trusted Express backend.

begin;

create index if not exists sales_location_status_created_idx
  on public.sales(location_id, status, created_at desc);

create index if not exists stocks_location_reorder_idx
  on public.stocks(location_id, available_quantity, reorder_level);

create index if not exists user_location_access_user_idx
  on public.user_location_access(user_id, location_id);

create or replace function public.dashboard_home(
  p_location_ids uuid[],
  p_selected_location_id uuid default null,
  p_days integer default 30
)
returns jsonb
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_days integer := least(greatest(coalesce(p_days, 30), 1), 30);
  v_location_ids uuid[] := coalesce(p_location_ids, array[]::uuid[]);
  v_effective_location_ids uuid[];
  v_today date := (now() at time zone 'Africa/Lagos')::date;
  v_start_date date;
  v_start_at timestamptz;
  v_trend jsonb := '[]'::jsonb;
  v_summary jsonb := '{}'::jsonb;
  v_reorder_alerts jsonb := '[]'::jsonb;
begin
  if cardinality(v_location_ids) = 0 then
    raise exception 'No accessible locations were supplied';
  end if;

  if p_selected_location_id is not null
     and not (p_selected_location_id = any(v_location_ids)) then
    raise exception 'The selected location is not accessible';
  end if;

  v_effective_location_ids := case
    when p_selected_location_id is null then v_location_ids
    else array[p_selected_location_id]::uuid[]
  end;

  v_start_date := v_today - (v_days - 1);
  v_start_at := v_start_date::timestamp at time zone 'Africa/Lagos';

  with calendar as (
    select generate_series(v_start_date, v_today, interval '1 day')::date as day
  ),
  sales_by_day as (
    select
      (s.created_at at time zone 'Africa/Lagos')::date as day,
      coalesce(sum(s.grand_total), 0)::numeric as total_sales,
      count(*)::integer as transactions
    from public.sales s
    where s.location_id = any(v_effective_location_ids)
      and s.status = 'completed'
      and s.created_at >= v_start_at
    group by 1
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'date', to_char(c.day, 'YYYY-MM-DD'),
        'label', to_char(c.day, 'DD Mon'),
        'totalSales', coalesce(d.total_sales, 0),
        'transactions', coalesce(d.transactions, 0),
        'transactionCount', coalesce(d.transactions, 0)
      )
      order by c.day
    ),
    '[]'::jsonb
  )
  into v_trend
  from calendar c
  left join sales_by_day d on d.day = c.day;

  select jsonb_build_object(
    'salesToday', coalesce(sum(s.grand_total) filter (
      where (s.created_at at time zone 'Africa/Lagos')::date = v_today
    ), 0),
    'transactionsToday', count(*) filter (
      where (s.created_at at time zone 'Africa/Lagos')::date = v_today
    ),
    'averageTransaction', case
      when count(*) filter (
        where (s.created_at at time zone 'Africa/Lagos')::date = v_today
      ) = 0 then 0
      else coalesce(sum(s.grand_total) filter (
        where (s.created_at at time zone 'Africa/Lagos')::date = v_today
      ), 0) / count(*) filter (
        where (s.created_at at time zone 'Africa/Lagos')::date = v_today
      )
    end,
    'periodSales', coalesce(sum(s.grand_total), 0),
    'dailyAverage', coalesce(sum(s.grand_total), 0) / v_days
  )
  into v_summary
  from public.sales s
  where s.location_id = any(v_effective_location_ids)
    and s.status = 'completed'
    and s.created_at >= v_start_at;

  with reorder_rows as (
    select
      s.id as stock_id,
      s.product_id,
      p.name,
      p.sku,
      p.category,
      p.brand,
      p.selling_price,
      p.image_url,
      s.location_id,
      l.name as location_name,
      l.code as location_code,
      l.type as location_type,
      s.quantity_in_stock,
      s.reserved_quantity,
      s.available_quantity,
      s.reorder_level,
      s.last_restocked_at,
      s.last_sold_at,
      coalesce((
        select jsonb_agg(b.barcode order by b.is_primary desc, b.created_at, b.id)
        from public.product_barcodes b
        where b.product_id = p.id
      ), '[]'::jsonb) as barcodes,
      (
        select b.barcode
        from public.product_barcodes b
        where b.product_id = p.id
        order by b.is_primary desc, b.created_at, b.id
        limit 1
      ) as primary_barcode
    from public.stocks s
    join public.products p on p.id = s.product_id
    join public.locations l on l.id = s.location_id
    where s.location_id = any(v_effective_location_ids)
      and p.is_active = true
      and l.is_active = true
      and s.available_quantity <= s.reorder_level
    order by s.available_quantity asc, p.name asc
    limit 100
  )
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'stockId', r.stock_id,
        'productId', r.product_id,
        'name', r.name,
        'sku', r.sku,
        'barcode', r.primary_barcode,
        'barcodes', r.barcodes,
        'category', r.category,
        'brand', r.brand,
        'sellingPrice', r.selling_price,
        'imageUrl', r.image_url,
        'locationId', r.location_id,
        'locationName', r.location_name,
        'locationCode', r.location_code,
        'locationType', r.location_type,
        'location', jsonb_build_object(
          '_id', r.location_id,
          'id', r.location_id,
          'name', r.location_name,
          'code', r.location_code,
          'type', r.location_type
        ),
        'physicalStock', r.quantity_in_stock,
        'reservedQuantity', r.reserved_quantity,
        'currentStock', r.available_quantity,
        'quantityInStock', r.available_quantity,
        'reorderLevel', r.reorder_level,
        'shortage', greatest(r.reorder_level - r.available_quantity, 0),
        'lastRestockedAt', r.last_restocked_at,
        'lastSoldAt', r.last_sold_at
      )
    ),
    '[]'::jsonb
  )
  into v_reorder_alerts
  from reorder_rows r;

  v_summary := v_summary || jsonb_build_object(
    'reorderCount', jsonb_array_length(v_reorder_alerts)
  );

  return jsonb_build_object(
    'days', v_days,
    'summary', v_summary,
    'salesTrend', v_trend,
    'reorderAlerts', v_reorder_alerts
  );
end;
$$;

revoke all on function public.dashboard_home(uuid[], uuid, integer) from public;
grant execute on function public.dashboard_home(uuid[], uuid, integer) to service_role;

commit;
