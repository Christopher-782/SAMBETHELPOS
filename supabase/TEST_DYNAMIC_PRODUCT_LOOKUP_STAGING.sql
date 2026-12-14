-- Read-only checks using existing staging data. No fixtures or stock changes.
begin read only;
do $$
declare loc uuid; sample record; hits integer;
begin
 select id into loc from public.locations where is_active order by id limit 1;
 if loc is null then raise exception 'No active location: create staging data first'; end if;
 if exists(select 1 from public.app_product_lookup(loc,'','catalog',40)) then raise exception 'Blank query returned rows'; end if;
 if exists(select 1 from public.app_product_lookup(null,'a','catalog',40)) then raise exception 'Invalid branch returned rows'; end if;
 select p.id, p.sku into sample from public.products p where p.is_active order by p.id limit 1;
 if not found then raise exception 'No active products: create staging data first'; end if;
 if not exists(select 1 from public.app_product_lookup(loc,sample.sku,'catalog',60) r where r.id=sample.id and r.exact_code) then raise exception 'Exact SKU not found (check ambiguous codes if >60 matches)'; end if;
 if exists(select 1 from public.app_product_lookup(loc,sample.sku,'available',60) r where r.available_quantity<=0) then raise exception 'Unavailable stock returned in POS mode'; end if;
 if exists(select 1 from public.app_product_lookup(loc,sample.sku,'catalog',60) r where r.stock_id is not null and not exists(select 1 from public.stocks s where s.id=r.stock_id and s.location_id=loc and s.product_id=r.id and s.available_quantity=r.available_quantity)) then raise exception 'Branch stock mismatch'; end if;
 select p.id,b.barcode into sample from public.product_barcodes b join public.products p on p.id=b.product_id where p.is_active order by b.id limit 1;
 if found then
  if not exists(select 1 from public.app_product_lookup(loc,sample.barcode,'catalog',60) r where r.id=sample.id and r.exact_code and sample.barcode=any(r.barcodes)) then raise exception 'Exact barcode not found'; end if;
 else raise notice 'No barcode in staging; barcode test skipped'; end if;
 select count(*) into hits from public.app_product_lookup(loc,'a','catalog',1);
 if hits>1 then raise exception 'Result limit not honored'; end if;
 raise notice 'PASS: available staging lookup checks';
end $$;
-- Supply representative terms to benchmark with the actual catalogue.
explain (analyze,buffers) select * from public.app_product_lookup((select id from public.locations where is_active limit 1),'rice','catalog',40);
rollback;
