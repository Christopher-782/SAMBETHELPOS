-- Migration 013: non-destructive query optimizations. Apply after 012.
-- Run during maintenance; index creation can block writes. No historical allocations are changed.
begin;
set local lock_timeout='10s';
create index if not exists invoice_lot_active_balance_idx on public.invoice_stock_lots(product_id,location_id) include(quantity) where quantity>0;
create index if not exists invoice_alloc_sale_origin_cover_idx on public.invoice_stock_allocations(invoice_item_id,sale_id) include(origin_quantity) where kind='sale';
create index if not exists sale_items_sale_product_idx on public.sale_items(sale_id,product_id) include(quantity,line_total);
create index if not exists purchase_register_location_order_idx on public.purchase_invoices(location_id,purchase_date desc,created_at desc,id desc);
create or replace function public.invoice_reconcile_before(p_product uuid,p_location uuid,p_before numeric) returns void language plpgsql set search_path=public as $$
declare v_qty numeric; begin
 select coalesce(sum(quantity),0) into v_qty from public.invoice_stock_lots where product_id=p_product and location_id=p_location and quantity>0;
 if v_qty>p_before then raise exception 'Invoice stock reconciliation required: product % location % (lots %, stock %)',p_product,p_location,v_qty,p_before; end if;
 if v_qty<p_before then insert into public.invoice_stock_lots(product_id,location_id,fifo_at,quantity,origin_quantity) values(p_product,p_location,'-infinity',p_before-v_qty,0); end if;
end $$;
create or replace view public.invoice_monitoring with (security_invoker=true) as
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
 else 'not_due' end as eligibility,t.item_count
from public.purchase_invoices p left join lateral (select sum(i.quantity) received,sum(coalesce(a.sold,0)) sold,
 bool_and(exists(select 1 from public.invoice_stock_lots l where l.invoice_item_id=i.id)) tracked,count(*) item_count
 from public.purchase_invoice_items i
 left join lateral (select sum(x.origin_quantity) sold from public.invoice_stock_allocations x
 join public.sales s on s.id=x.sale_id and s.status='completed'
 where x.invoice_item_id=i.id and x.kind='sale') a on true
 where i.invoice_id=p.id) t on true;

-- Aggregate in PostgreSQL, not by downloading every invoice (which can silently hit API row limits).
create or replace function public.invoice_register_summary(p_locations uuid[],p_from timestamptz default null,p_to timestamptz default null)
returns jsonb language sql stable security invoker set search_path=public as $$
 select jsonb_build_object('totalInvoices',count(*),'draftCount',count(*) filter(where status='draft'),
 'postedPurchases',coalesce(sum(total_amount) filter(where status='posted'),0),
 'unpaidBalance',coalesce(sum(greatest(total_amount-amount_paid,0)) filter(where status='posted'),0))
 from public.purchase_invoices where location_id=any(p_locations)
 and (p_from is null or purchase_date>=p_from) and (p_to is null or purchase_date<=p_to);
$$;
revoke all on function public.invoice_register_summary(uuid[],timestamptz,timestamptz) from public,anon,authenticated;
grant execute on function public.invoice_register_summary(uuid[],timestamptz,timestamptz) to service_role;
commit;
