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
