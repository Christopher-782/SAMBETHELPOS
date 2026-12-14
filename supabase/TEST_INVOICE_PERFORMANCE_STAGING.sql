-- Run on staging after 013; read-only, compares fast view against full item performance.
-- Expect zero mismatches. Then run TEST_INVOICE_INTELLIGENCE_STAGING.sql as well.
select m.id,m.sales_percent,m.eligibility,t.sold,t.received,t.item_count
from public.invoice_monitoring m join public.purchase_invoices p on p.id=m.id
left join lateral (select sum(sold_quantity) sold,sum(received_quantity) received,bool_and(tracked) tracked,count(*) item_count from public.invoice_item_performance where invoice_id=m.id) t on true
where m.item_count is distinct from t.item_count
 or m.sales_percent is distinct from (case when p.status='posted' and coalesce(t.tracked,false) then trunc(100*round(t.sold,10)/nullif(t.received,0),4) end)
 or m.sold_quantity is distinct from (case when p.status='posted' and coalesce(t.tracked,false) then t.sold end)
 or m.received_quantity is distinct from (case when p.status='posted' and coalesce(t.tracked,false) then t.received end)
 or m.eligibility is distinct from (case when p.status='voided' then 'voided' when p.status='draft' then 'awaiting_delivery'
 when p.amount_paid>=p.total_amount then 'paid' when p.payment_term='legacy' then 'legacy_review'
 when p.payment_term in ('delivery','timeline') and p.due_date<=now() then case when p.due_date<now()-interval '1 day' then 'overdue' else 'due' end
 when p.payment_term in ('sales70','sor90') and not coalesce(t.tracked,false) then 'tracking_review'
 when p.payment_term='sales70' and round(t.sold,10)*100>=t.received*70 then 'due'
 when p.payment_term='sor90' and round(t.sold,10)*100>=t.received*90 then 'due' else 'not_due' end);
-- Compare actual timing and buffer reads on a representative 20-invoice page.
explain (analyze,buffers) select * from public.invoice_monitoring where id in (select id from public.purchase_invoices order by purchase_date desc limit 20);
