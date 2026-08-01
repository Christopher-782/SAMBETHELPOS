-- SAMBETHELPOS Phase 1: production security, final roles, login lockout and audit logging.
begin;

-- Normalize legacy roles before replacing the constraint.
update public.app_users set role = 'manager' where role in ('admin','manager1','manager2');
update public.app_users set role = 'cashier' where role = 'sales_associate';
update public.app_users set has_all_location_access = (role = 'director');

alter table public.app_users drop constraint if exists app_users_role_check;
alter table public.app_users alter column role set default 'cashier';
alter table public.app_users add constraint app_users_role_check
  check (role in ('director','manager','supervisor','cashier'));

alter table public.app_users
  add column if not exists failed_login_attempts integer not null default 0,
  add column if not exists last_failed_login_at timestamptz,
  add column if not exists locked_until timestamptz,
  add column if not exists session_version integer not null default 0,
  add column if not exists must_change_password boolean not null default false,
  add column if not exists last_login_ip text;

alter table public.app_users drop constraint if exists app_users_all_location_director_check;
alter table public.app_users add constraint app_users_all_location_director_check
  check (has_all_location_access = (role = 'director'));

-- Keep one assigned location for every non-Director account.
with ranked as (
  select user_id, location_id,
         row_number() over (partition by user_id order by created_at, location_id) as position
  from public.user_location_access
)
delete from public.user_location_access ula
using ranked r, public.app_users u
where ula.user_id = r.user_id and ula.location_id = r.location_id
  and u.id = ula.user_id and u.role <> 'director' and r.position > 1;

delete from public.user_location_access ula
using public.app_users u
where u.id = ula.user_id and u.role = 'director';

create table if not exists public.app_roles (
  code text primary key,
  name text not null,
  description text not null default '',
  rank integer not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table if not exists public.permissions (
  code text primary key,
  module text not null,
  name text not null,
  description text not null default '',
  created_at timestamptz not null default now()
);

create table if not exists public.role_permissions (
  role_code text not null references public.app_roles(code) on delete cascade,
  permission_code text not null references public.permissions(code) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (role_code, permission_code)
);

insert into public.app_roles(code,name,description,rank) values
  ('director','Director','All locations and all functions',400),
  ('manager','Manager','All functions for one assigned location',300),
  ('supervisor','Supervisor','Operational functions for one location; no dashboard or administration',200),
  ('cashier','Cashier','POS only for one assigned location',100)
on conflict(code) do update set name=excluded.name,description=excluded.description,rank=excluded.rank,is_active=true;

insert into public.permissions(code,module,name) values
  ('dashboard.view','dashboard','View dashboard'),
  ('pos.use','sales','Use POS'),
  ('sales.view','sales','View sales history'),
  ('sales.manage','sales','Edit or void sales'),
  ('inventory.manage','inventory','Manage inventory'),
  ('purchases.manage','purchases','Manage purchase invoices'),
  ('expenses.manage','accounting','Manage expenses'),
  ('reports.view','reports','View reports'),
  ('chat.use','communication','Use staff chat'),
  ('announcements.send','communication','Send announcements'),
  ('users.manage','administration','Manage users'),
  ('hr.manage','administration','Manage human resources'),
  ('locations.manage','administration','Manage locations'),
  ('settings.manage','administration','Manage company settings'),
  ('audit.view','security','View audit logs'),
  ('discounts.apply','sales','Apply POS discounts')
on conflict(code) do update set module=excluded.module,name=excluded.name;

truncate table public.role_permissions;
insert into public.role_permissions(role_code,permission_code)
select 'director',code from public.permissions;
insert into public.role_permissions(role_code,permission_code) values
  ('manager','dashboard.view'),('manager','pos.use'),('manager','sales.view'),('manager','sales.manage'),
  ('manager','inventory.manage'),('manager','purchases.manage'),('manager','expenses.manage'),('manager','reports.view'),
  ('manager','chat.use'),('manager','announcements.send'),('manager','users.manage'),('manager','hr.manage'),
  ('manager','audit.view'),('manager','discounts.apply'),
  ('supervisor','pos.use'),('supervisor','sales.view'),('supervisor','sales.manage'),
  ('supervisor','inventory.manage'),('supervisor','purchases.manage'),('supervisor','expenses.manage'),
  ('supervisor','reports.view'),('supervisor','chat.use'),('supervisor','audit.view'),('supervisor','discounts.apply'),
  ('cashier','pos.use');

create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_user_id uuid references public.app_users(id) on delete set null,
  actor_role text,
  location_id uuid references public.locations(id) on delete set null,
  action text not null,
  entity_type text not null,
  entity_id uuid,
  request_id text,
  ip_address text,
  user_agent text,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists audit_logs_created_idx on public.audit_logs(created_at desc);
create index if not exists audit_logs_actor_idx on public.audit_logs(actor_user_id,created_at desc);
create index if not exists audit_logs_location_idx on public.audit_logs(location_id,created_at desc);
create index if not exists audit_logs_action_idx on public.audit_logs(action,created_at desc);

alter table public.app_roles enable row level security;
alter table public.permissions enable row level security;
alter table public.role_permissions enable row level security;
alter table public.audit_logs enable row level security;
revoke all on public.app_roles,public.permissions,public.role_permissions,public.audit_logs from anon,authenticated;
grant all on public.app_roles,public.permissions,public.role_permissions,public.audit_logs to service_role;

create or replace function public.enforce_single_assigned_location()
returns trigger language plpgsql security definer set search_path=public as $$
declare v_role text; v_count integer;
begin
  select role into v_role from public.app_users where id=new.user_id;
  if v_role='director' then raise exception 'Directors use all-location access and must not have assigned location rows'; end if;
  select count(*) into v_count from public.user_location_access where user_id=new.user_id;
  if v_count>1 then raise exception 'Non-Director users may be assigned to only one location'; end if;
  return new;
end;$$;
drop trigger if exists user_location_single_assignment on public.user_location_access;
create constraint trigger user_location_single_assignment
after insert or update on public.user_location_access
deferrable initially immediate for each row execute function public.enforce_single_assigned_location();

create or replace function public.record_login_failure(
  p_user_id uuid,p_ip_address text default null,p_max_attempts integer default 5,p_lock_minutes integer default 15
) returns jsonb language plpgsql security definer set search_path=public as $$
declare v_attempts integer; v_locked_until timestamptz;
begin
  update public.app_users
  set failed_login_attempts=failed_login_attempts+1,last_failed_login_at=now(),last_login_ip=coalesce(p_ip_address,last_login_ip),
      locked_until=case when failed_login_attempts+1>=greatest(p_max_attempts,3) then now()+(greatest(p_lock_minutes,5)||' minutes')::interval else locked_until end
  where id=p_user_id
  returning failed_login_attempts,locked_until into v_attempts,v_locked_until;
  return jsonb_build_object('failedAttempts',coalesce(v_attempts,0),'lockedUntil',v_locked_until);
end;$$;

create or replace function public.record_login_success(p_user_id uuid,p_ip_address text default null)
returns jsonb language plpgsql security definer set search_path=public as $$
declare v_version integer;
begin
  update public.app_users set failed_login_attempts=0,last_failed_login_at=null,locked_until=null,last_login_at=now(),last_login_ip=p_ip_address
  where id=p_user_id returning session_version into v_version;
  return jsonb_build_object('sessionVersion',coalesce(v_version,0));
end;$$;

create or replace function public.increment_session_version(p_user_id uuid)
returns integer language plpgsql security definer set search_path=public as $$
declare v_version integer;
begin
  update public.app_users set session_version=session_version+1 where id=p_user_id returning session_version into v_version;
  return coalesce(v_version,0);
end;$$;

revoke all on function public.record_login_failure(uuid,text,integer,integer) from public;
revoke all on function public.record_login_success(uuid,text) from public;
revoke all on function public.increment_session_version(uuid) from public;
grant execute on function public.record_login_failure(uuid,text,integer,integer) to service_role;
grant execute on function public.record_login_success(uuid,text) to service_role;
grant execute on function public.increment_session_version(uuid) to service_role;

create or replace function public.phase1_security_capabilities()
returns jsonb language sql stable security definer set search_path=public as $$
select jsonb_build_object(
  'ok',true,
  'schemaVersion','phase1-202607310009',
  'roles',(select jsonb_agg(code order by rank desc) from public.app_roles where is_active),
  'permissionCount',(select count(*) from public.permissions),
  'auditLogging',to_regclass('public.audit_logs') is not null,
  'loginLockout',exists(select 1 from information_schema.columns where table_schema='public' and table_name='app_users' and column_name='locked_until'),
  'sessionInvalidation',exists(select 1 from information_schema.columns where table_schema='public' and table_name='app_users' and column_name='session_version')
);$$;
revoke all on function public.phase1_security_capabilities() from public;
grant execute on function public.phase1_security_capabilities() to service_role;

create or replace function public.app_health()
returns jsonb language sql stable security definer set search_path=public as $$
select jsonb_build_object('ok',true,'application','SAMBETHELPOS','database',current_database(),'serverTime',now(),'schemaVersion','phase1-202607310009');$$;
revoke all on function public.app_health() from public;
grant execute on function public.app_health() to anon,authenticated,service_role;

commit;
