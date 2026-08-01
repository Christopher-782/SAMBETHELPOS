begin;

alter table public.product_imports
  add column if not exists stage text not null default 'queued',
  add column if not exists progress_percent integer not null default 0,
  add column if not exists processed_rows integer not null default 0,
  add column if not exists message text not null default '',
  add column if not exists error_message text,
  add column if not exists file_size_bytes bigint not null default 0,
  add column if not exists started_at timestamptz,
  add column if not exists completed_at timestamptz,
  add column if not exists duration_milliseconds bigint not null default 0;

alter table public.product_imports
  drop constraint if exists product_imports_status_check;

alter table public.product_imports
  add constraint product_imports_status_check
  check (
    status in (
      'queued',
      'validating',
      'processing',
      'finalizing',
      'completed',
      'completed_with_errors',
      'failed',
      'cancelled'
    )
  );

alter table public.product_imports
  drop constraint if exists product_imports_progress_percent_check;

alter table public.product_imports
  add constraint product_imports_progress_percent_check
  check (progress_percent between 0 and 100);

alter table public.product_imports
  drop constraint if exists product_imports_processed_rows_check;

alter table public.product_imports
  add constraint product_imports_processed_rows_check
  check (processed_rows >= 0);

update public.product_imports
set
  stage = case
    when status = 'completed' then 'completed'
    when status = 'completed_with_errors' then 'completed_with_errors'
    when status = 'failed' then 'failed'
    else status
  end,
  progress_percent = case
    when status in ('completed', 'completed_with_errors') then 100
    else progress_percent
  end,
  processed_rows = case
    when status in ('completed', 'completed_with_errors') then total_rows
    else processed_rows
  end,
  message = case
    when message <> '' then message
    when status = 'completed' then 'Product import completed successfully.'
    when status = 'completed_with_errors' then 'Product import completed with row errors.'
    when status = 'failed' then 'Product import failed.'
    else message
  end,
  completed_at = case
    when status in ('completed', 'completed_with_errors', 'failed') then coalesce(completed_at, updated_at)
    else completed_at
  end;

create index if not exists product_imports_status_updated_idx
  on public.product_imports(status, updated_at desc);

create index if not exists product_imports_creator_status_idx
  on public.product_imports(created_by, status, created_at desc);

create or replace function public.app_import_progress_capabilities()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_catalog
as $$
  select jsonb_build_object(
    'ok',
      exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'product_imports'
          and column_name = 'progress_percent'
      ) and
      exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'product_imports'
          and column_name = 'processed_rows'
      ) and
      exists (
        select 1
        from information_schema.columns
        where table_schema = 'public'
          and table_name = 'product_imports'
          and column_name = 'stage'
      ),
    'schemaVersion', 'full-202607310008',
    'dynamicProgress', true,
    'backgroundJobs', true,
    'downloadableErrorReport', true
  );
$$;

revoke all on function public.app_import_progress_capabilities() from public;
grant execute on function public.app_import_progress_capabilities() to service_role;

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
    'schemaVersion', 'full-202607310008'
  );
$$;

revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon, authenticated, service_role;

commit;

notify pgrst, 'reload schema';
