begin;
create index supplier_invoice_statement_idx on public.purchase_invoices(location_id,supplier_id,purchase_date,id) where status='posted';
create function public.supplier_account_statement(p_locations uuid[],p_actor uuid,p_supplier uuid,p_name text,p_page integer,p_limit integer) returns jsonb language plpgsql stable security definer set search_path=public as $$
declare loc uuid; result jsonb; begin
 if coalesce(cardinality(p_locations),0)=0 or p_page is null or p_page not between 1 and 100000 or p_limit is null or p_limit not between 1 and 100 or (p_supplier is null and coalesce(length(trim(p_name)),0)=0) then raise exception 'Select a supplier and valid page';end if;
 foreach loc in array p_locations loop perform public.app_assert_actor_location(p_actor,loc,'administration');end loop;
 with base as materialized(select p.id,p.invoice_number,p.supplier_name,l.name location_name,p.purchase_date,p.due_date,p.subtotal-p.discount_amount+p.tax_amount original_total,p.supplier_adjustment,p.total_amount,p.amount_paid,p.total_amount-p.amount_paid balance,m.eligibility from public.purchase_invoices p join public.locations l on l.id=p.location_id join public.invoice_monitoring m on m.id=p.id where p.status='posted' and p.location_id=any(p_locations) and ((p_supplier is not null and p.supplier_id=p_supplier) or (p_supplier is null and p.supplier_id is null and lower(trim(p.supplier_name))=lower(trim(p_name))))), pg as(select * from base order by purchase_date desc,id offset ((p_page-1)::bigint*p_limit) limit p_limit)
 select jsonb_build_object('total',(select count(*) from base),'summary',(select jsonb_build_object('original',coalesce(sum(original_total),0),'adjustments',coalesce(sum(supplier_adjustment),0),'netInvoices',coalesce(sum(total_amount),0),'paid',coalesce(sum(amount_paid),0),'balance',coalesce(sum(balance),0)) from base),'rows',(select coalesce(jsonb_agg(to_jsonb(pg) order by purchase_date desc,id),'[]') from pg)) into result;
 return result;
end $$;
revoke all on function public.supplier_account_statement(uuid[],uuid,uuid,text,integer,integer) from public,anon,authenticated;
grant execute on function public.supplier_account_statement(uuid[],uuid,uuid,text,integer,integer) to service_role;
commit;
