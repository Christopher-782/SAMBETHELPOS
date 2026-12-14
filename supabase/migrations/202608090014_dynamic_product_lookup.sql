-- Unified, bounded, branch-aware autocomplete. Does not change inventory or invoice data.
begin;
create index if not exists products_lookup_sku_lower_idx on public.products (lower(sku));
create index if not exists product_barcodes_lookup_lower_idx on public.product_barcodes (lower(barcode));
create index if not exists products_lookup_name_prefix_idx on public.products (lower(name) text_pattern_ops) where is_active;
create index if not exists products_lookup_sku_prefix_idx on public.products (lower(sku) text_pattern_ops) where is_active;
create index if not exists product_barcodes_lookup_prefix_idx on public.product_barcodes (lower(barcode) text_pattern_ops);
create index if not exists product_barcodes_lookup_trgm_idx on public.product_barcodes using gin (barcode extensions.gin_trgm_ops);
create index if not exists products_lookup_category_trgm_idx on public.products using gin (category extensions.gin_trgm_ops);
create index if not exists products_lookup_brand_trgm_idx on public.products using gin (brand extensions.gin_trgm_ops);

create or replace function public.app_product_lookup(p_location_id uuid, p_query text, p_mode text default 'available', p_limit integer default 40)
returns table (
 id uuid, name text, sku text, category text, brand text, unit text,
 selling_price numeric, cost_price numeric, image_url text, stock_id uuid,
 quantity_in_stock numeric, reserved_quantity numeric, available_quantity numeric,
 average_cost numeric, last_purchase_price numeric, reorder_level numeric, maximum_stock_level numeric,
 barcodes text[], exact_code boolean, exact_code_count bigint
)
language sql stable security invoker set search_path = public, pg_catalog
as $$
 with input as (
  select left(trim(coalesce(p_query,'')),150) as q
 ), patterns as (
  select q, replace(replace(replace(q,'!','!!'),'%','!%'),'_','!_') as literal from input
 ), exact_matches as materialized (
  select p.id, 1 as rank from public.products p cross join patterns x where p.is_active and x.q<>'' and lower(p.sku)=lower(x.q)
  union all
  select b.product_id, 0 from public.product_barcodes b join public.products p on p.id=b.product_id cross join patterns x where p.is_active and x.q<>'' and lower(b.barcode)=lower(x.q)
 ), partial_patterns as (
  select * from patterns where not exists(select 1 from exact_matches)
 ), candidates as (
  select * from exact_matches
  union all
  select p.id, 2 from public.products p cross join partial_patterns x where p.is_active and x.q<>'' and lower(p.name) like lower(x.literal)||'%' escape '!'
  union all
  select p.id, 3 from public.products p cross join partial_patterns x where p.is_active and x.q<>'' and lower(p.sku) like lower(x.literal)||'%' escape '!'
  union all
  select b.product_id, 4 from public.product_barcodes b cross join partial_patterns x where x.q<>'' and lower(b.barcode) like lower(x.literal)||'%' escape '!'
  union all
  select p.id, 5 from public.products p cross join partial_patterns x where p.is_active and char_length(x.q)>=2 and (p.name ilike '%'||x.literal||'%' escape '!' or p.sku ilike '%'||x.literal||'%' escape '!')
  union all
  select b.product_id, 6 from public.product_barcodes b cross join partial_patterns x where char_length(x.q)>=3 and b.barcode ilike '%'||x.literal||'%' escape '!'
  union all
  select p.id, 7 from public.products p cross join partial_patterns x where p.is_active and char_length(x.q)>=3 and (p.category ilike '%'||x.literal||'%' escape '!' or p.brand ilike '%'||x.literal||'%' escape '!')
 ), ranked as (
  select c.id,min(c.rank) as rank from candidates c group by c.id
 ), matches as (
  select p.id,p.name,p.sku,p.category,p.brand,p.unit,p.selling_price,p.cost_price,p.image_url,
    s.id as stock_id,coalesce(s.quantity_in_stock,0) as quantity_in_stock,coalesce(s.reserved_quantity,0) as reserved_quantity,
    coalesce(s.available_quantity,0) as available_quantity,coalesce(s.average_cost,p.cost_price) as average_cost,
    s.last_purchase_price,coalesce(s.reorder_level,0) as reorder_level,s.maximum_stock_level,r.rank,
    (select count(distinct e.id) from exact_matches e) as exact_code_count
  from ranked r join public.products p on p.id=r.id
  left join public.stocks s on s.product_id=p.id and s.location_id=p_location_id
  where p.is_active and (p_mode='catalog' or (p_mode='available' and s.available_quantity>0))
    and exists(select 1 from public.locations l where l.id=p_location_id and l.is_active)
  order by r.rank,p.name,p.sku,p.id
  limit least(greatest(coalesce(p_limit,40),1),60)
 )
 select m.id,m.name,m.sku,m.category,m.brand,m.unit,m.selling_price,m.cost_price,m.image_url,m.stock_id,
   m.quantity_in_stock,m.reserved_quantity,m.available_quantity,m.average_cost,m.last_purchase_price,m.reorder_level,m.maximum_stock_level,
   coalesce(b.codes,array[]::text[]),m.rank<=1,m.exact_code_count
 from matches m
 left join lateral (select array_agg(pb.barcode order by pb.is_primary desc,pb.created_at,pb.id) as codes from public.product_barcodes pb where pb.product_id=m.id) b on true
 order by m.rank,m.name,m.sku,m.id;
$$;
revoke all on function public.app_product_lookup(uuid,text,text,integer) from public, anon, authenticated;
grant execute on function public.app_product_lookup(uuid,text,text,integer) to service_role;
commit;
