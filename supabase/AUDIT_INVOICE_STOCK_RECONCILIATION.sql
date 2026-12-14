-- Read-only audit. Expected first and second result: zero mismatches.
with lots as (select product_id, location_id, sum(quantity) qty from public.invoice_stock_lots group by product_id, location_id)
select coalesce(s.product_id,l.product_id) product_id,coalesce(s.location_id,l.location_id) location_id,
 coalesce(s.quantity_in_stock,0) physical_stock,coalesce(l.qty,0) invoice_lot_stock
from public.stocks s full join lots l on s.product_id=l.product_id and s.location_id=l.location_id
where abs(coalesce(s.quantity_in_stock,0)-coalesce(l.qty,0))>0.00000001;
select i.item_id,i.invoice_id,i.received_quantity,i.sold_quantity,i.remaining_quantity,
 coalesce(a.removed,0) other_removals
from public.invoice_item_performance i
join public.purchase_invoices p on p.id=i.invoice_id
left join lateral (select sum(origin_quantity) removed from public.invoice_stock_allocations where invoice_item_id=i.item_id and kind in ('adjustment_out','purchase_void')) a on true
where i.tracked and p.status='posted' and abs(i.received_quantity-i.sold_quantity-i.remaining_quantity-coalesce(a.removed,0))>0.00000001;
select eligibility,payment_term,count(*) invoice_count from public.invoice_monitoring group by eligibility,payment_term order by eligibility,payment_term;
