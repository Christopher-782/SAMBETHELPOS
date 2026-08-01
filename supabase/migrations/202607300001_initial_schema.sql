-- SAMBETHELPOS Supabase fresh-start schema
-- Creates a clean PostgreSQL database with no MongoDB legacy fields or imported data.

begin;

create extension if not exists pgcrypto with schema extensions;
create extension if not exists pg_trgm with schema extensions;

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table if not exists public.locations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  code text not null,
  type text not null check (type in ('Superstore', 'Bakery')),
  address text not null,
  region text not null default 'Lagos',
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint locations_name_unique unique (name),
  constraint locations_code_unique unique (code),
  constraint locations_code_format check (code ~ '^[A-Z0-9-]+$')
);

create table if not exists public.app_users (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  username text not null,
  first_name text not null,
  last_name text not null,
  email text not null,
  role text not null default 'sales_associate' check (
    role in ('director','admin','manager1','manager2','supervisor','sales_associate')
  ),
  is_active boolean not null default true,
  has_all_location_access boolean not null default false,
  last_login_at timestamptz,
  password_changed_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists app_users_username_lower_uidx on public.app_users (lower(username));
create unique index if not exists app_users_email_lower_uidx on public.app_users (lower(email));

create table if not exists public.user_location_access (
  user_id uuid not null references public.app_users(id) on delete cascade,
  location_id uuid not null references public.locations(id) on delete cascade,
  created_at timestamptz not null default now(),
  primary key (user_id, location_id)
);

create table if not exists public.products (
  id uuid primary key default gen_random_uuid(),
  name text not null check (char_length(name) between 2 and 150),
  sku text not null,
  category text not null default 'Uncategorised',
  brand text not null default '',
  description text not null default '',
  unit text not null default 'piece' check (
    unit in ('piece','pack','carton','bottle','sachet','bag','kg','gram','litre','millilitre','dozen')
  ),
  cost_price numeric(18,4) not null default 0 check (cost_price >= 0),
  selling_price numeric(18,4) not null default 0 check (selling_price >= 0),
  last_purchase_price numeric(18,4) check (last_purchase_price is null or last_purchase_price >= 0),
  last_purchased_at timestamptz,
  image_url text,
  is_active boolean not null default true,
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  deactivated_at timestamptz,
  deactivated_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint products_sku_unique unique (sku),
  constraint products_price_check check (selling_price >= cost_price)
);

create table if not exists public.product_barcodes (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete cascade,
  barcode text not null,
  is_primary boolean not null default false,
  created_at timestamptz not null default now(),
  constraint product_barcodes_barcode_unique unique (barcode),
  constraint product_barcodes_product_barcode_unique unique (product_id, barcode)
);
create unique index if not exists product_one_primary_barcode_uidx
  on public.product_barcodes(product_id) where is_primary;

create table if not exists public.stocks (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id) on delete restrict,
  location_id uuid not null references public.locations(id) on delete restrict,
  quantity_in_stock numeric(18,4) not null default 0 check (quantity_in_stock >= 0),
  reserved_quantity numeric(18,4) not null default 0 check (reserved_quantity >= 0),
  available_quantity numeric(18,4) generated always as (greatest(quantity_in_stock - reserved_quantity, 0)) stored,
  average_cost numeric(18,4) not null default 0 check (average_cost >= 0),
  last_purchase_price numeric(18,4) check (last_purchase_price is null or last_purchase_price >= 0),
  reorder_level numeric(18,4) not null default 5 check (reorder_level >= 0),
  maximum_stock_level numeric(18,4) check (maximum_stock_level is null or maximum_stock_level >= 0),
  last_restocked_at timestamptz,
  last_sold_at timestamptz,
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stocks_product_location_unique unique (product_id, location_id),
  constraint stocks_reserved_not_above_physical check (reserved_quantity <= quantity_in_stock)
);

create table if not exists public.suppliers (
  id uuid primary key default gen_random_uuid(),
  supplier_code text not null unique,
  name text not null,
  phone text not null default '',
  email text not null default '',
  contact_person text not null default '',
  address text not null default '',
  tax_id text not null default '',
  notes text not null default '',
  is_active boolean not null default true,
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.purchase_invoices (
  id uuid primary key default gen_random_uuid(),
  invoice_number text not null unique,
  supplier_id uuid references public.suppliers(id) on delete set null,
  supplier_name text not null,
  supplier_phone text not null default '',
  supplier_email text not null default '',
  supplier_contact_person text not null default '',
  supplier_address text not null default '',
  supplier_invoice_number text not null default '',
  location_id uuid not null references public.locations(id) on delete restrict,
  purchase_date timestamptz not null default now(),
  due_date timestamptz,
  subtotal numeric(18,4) not null default 0 check (subtotal >= 0),
  discount_amount numeric(18,4) not null default 0 check (discount_amount >= 0),
  tax_amount numeric(18,4) not null default 0 check (tax_amount >= 0),
  total_amount numeric(18,4) not null default 0 check (total_amount >= 0),
  amount_paid numeric(18,4) not null default 0 check (amount_paid >= 0),
  payment_method text not null default 'credit' check (payment_method in ('cash','bank_transfer','card','credit')),
  payment_status text not null default 'unpaid' check (payment_status in ('unpaid','partial','paid')),
  payment_reference text not null default '',
  status text not null default 'draft' check (status in ('draft','posted','voided')),
  notes text not null default '',
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  posted_by uuid references public.app_users(id) on delete set null,
  posted_at timestamptz,
  voided_by uuid references public.app_users(id) on delete set null,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.purchase_invoice_items (
  id uuid primary key default gen_random_uuid(),
  invoice_id uuid not null references public.purchase_invoices(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  sku text not null,
  category text not null default 'Uncategorised',
  unit text not null default 'piece',
  quantity numeric(18,4) not null check (quantity > 0),
  unit_cost numeric(18,4) not null check (unit_cost >= 0),
  line_discount numeric(18,4) not null default 0 check (line_discount >= 0),
  allocated_invoice_discount numeric(18,4) not null default 0 check (allocated_invoice_discount >= 0),
  effective_unit_cost numeric(18,4) not null default 0 check (effective_unit_cost >= 0),
  line_total numeric(18,4) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.sales (
  id uuid primary key default gen_random_uuid(),
  sale_number text not null unique,
  location_id uuid not null references public.locations(id) on delete restrict,
  subtotal numeric(18,4) not null default 0 check (subtotal >= 0),
  discount_amount numeric(18,4) not null default 0 check (discount_amount >= 0),
  tax_amount numeric(18,4) not null default 0 check (tax_amount >= 0),
  grand_total numeric(18,4) not null default 0 check (grand_total >= 0),
  payment_method text not null check (payment_method in ('cash','card','transfer','pos','credit','mixed')),
  amount_paid numeric(18,4) not null default 0 check (amount_paid >= 0),
  change_due numeric(18,4) not null default 0 check (change_due >= 0),
  payment_reference text,
  status text not null default 'completed' check (status in ('completed','voided','refunded','partially_refunded')),
  added_by uuid references public.app_users(id) on delete set null,
  customer_name text,
  customer_phone text,
  notes text not null default '',
  edit_history jsonb not null default '[]'::jsonb,
  last_edited_at timestamptz,
  last_edited_by uuid references public.app_users(id) on delete set null,
  void_reason text,
  voided_at timestamptz,
  voided_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.sale_items (
  id uuid primary key default gen_random_uuid(),
  sale_id uuid not null references public.sales(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  sku text not null,
  category text not null default 'Uncategorised',
  brand text not null default '',
  unit text not null default 'piece',
  quantity numeric(18,4) not null check (quantity > 0),
  unit_price numeric(18,4) not null check (unit_price >= 0),
  cost_price numeric(18,4) not null check (cost_price >= 0),
  discount_amount numeric(18,4) not null default 0 check (discount_amount >= 0),
  line_total numeric(18,4) not null check (line_total >= 0),
  created_at timestamptz not null default now()
);

create table if not exists public.expenses (
  id uuid primary key default gen_random_uuid(),
  expense_number text not null unique,
  location_id uuid not null references public.locations(id) on delete restrict,
  expense_date timestamptz not null default now(),
  category text not null,
  description text not null,
  vendor text not null default '',
  amount numeric(18,4) not null default 0 check (amount >= 0),
  tax_amount numeric(18,4) not null default 0 check (tax_amount >= 0),
  total_amount numeric(18,4) not null default 0 check (total_amount >= 0),
  payment_method text not null default 'cash' check (payment_method in ('cash','bank_transfer','card','credit','other')),
  payment_reference text not null default '',
  receipt_number text not null default '',
  notes text not null default '',
  status text not null default 'posted' check (status in ('posted','voided')),
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  edit_history jsonb not null default '[]'::jsonb,
  voided_by uuid references public.app_users(id) on delete set null,
  voided_at timestamptz,
  void_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.stock_movements (
  id uuid primary key default gen_random_uuid(),
  movement_number text not null unique,
  product_id uuid not null references public.products(id) on delete restrict,
  location_id uuid not null references public.locations(id) on delete restrict,
  type text not null,
  quantity_change numeric(18,4) not null default 0,
  quantity_before numeric(18,4) not null default 0 check (quantity_before >= 0),
  quantity_after numeric(18,4) not null default 0 check (quantity_after >= 0),
  reserved_change numeric(18,4) not null default 0,
  reserved_before numeric(18,4) not null default 0 check (reserved_before >= 0),
  reserved_after numeric(18,4) not null default 0 check (reserved_after >= 0),
  reason text not null,
  reference_type text not null default 'adjustment',
  reference_id uuid,
  legacy_reference_id text,
  reference_number text,
  source_location_id uuid references public.locations(id) on delete set null,
  destination_location_id uuid references public.locations(id) on delete set null,
  performed_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.stock_transfers (
  id uuid primary key default gen_random_uuid(),
  transfer_number text not null unique,
  source_location_id uuid not null references public.locations(id) on delete restrict,
  destination_location_id uuid not null references public.locations(id) on delete restrict,
  status text not null default 'pending' check (status in ('pending','accepted','rejected','cancelled')),
  notes text not null default '',
  sent_by uuid references public.app_users(id) on delete set null,
  sent_at timestamptz not null default now(),
  updated_by uuid references public.app_users(id) on delete set null,
  accepted_by uuid references public.app_users(id) on delete set null,
  accepted_at timestamptz,
  rejected_by uuid references public.app_users(id) on delete set null,
  rejected_at timestamptz,
  rejection_reason text,
  cancelled_by uuid references public.app_users(id) on delete set null,
  cancelled_at timestamptz,
  cancellation_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint stock_transfers_different_locations check (source_location_id <> destination_location_id)
);

create table if not exists public.stock_transfer_items (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete cascade,
  product_id uuid not null references public.products(id) on delete restrict,
  product_name text not null,
  sku text not null,
  unit text not null,
  quantity numeric(18,4) not null check (quantity > 0)
);

create table if not exists public.stock_transfer_history (
  id uuid primary key default gen_random_uuid(),
  transfer_id uuid not null references public.stock_transfers(id) on delete cascade,
  event text not null check (event in ('sent','edited','accepted','rejected','cancelled')),
  performed_by uuid references public.app_users(id) on delete set null,
  note text not null default '',
  occurred_at timestamptz not null default now()
);

create table if not exists public.product_conversion_rules (
  id uuid primary key default gen_random_uuid(),
  carton_product_id uuid not null references public.products(id) on delete restrict,
  piece_product_id uuid not null references public.products(id) on delete restrict,
  pieces_per_carton integer not null check (pieces_per_carton between 2 and 100000),
  is_active boolean not null default true,
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint product_conversion_rule_unique unique (carton_product_id, piece_product_id),
  constraint product_conversion_different_products check (carton_product_id <> piece_product_id)
);

create table if not exists public.stock_conversions (
  id uuid primary key default gen_random_uuid(),
  conversion_number text not null unique,
  rule_id uuid not null references public.product_conversion_rules(id) on delete restrict,
  location_id uuid not null references public.locations(id) on delete restrict,
  direction text not null check (direction in ('carton_to_pieces','pieces_to_carton')),
  carton_product_id uuid not null references public.products(id) on delete restrict,
  piece_product_id uuid not null references public.products(id) on delete restrict,
  pieces_per_carton integer not null check (pieces_per_carton >= 2),
  carton_quantity numeric(18,4) not null check (carton_quantity > 0),
  piece_quantity numeric(18,4) not null check (piece_quantity > 0),
  carton_quantity_before numeric(18,4) not null check (carton_quantity_before >= 0),
  carton_quantity_after numeric(18,4) not null check (carton_quantity_after >= 0),
  piece_quantity_before numeric(18,4) not null check (piece_quantity_before >= 0),
  piece_quantity_after numeric(18,4) not null check (piece_quantity_after >= 0),
  carton_average_cost_before numeric(18,4) not null check (carton_average_cost_before >= 0),
  carton_average_cost_after numeric(18,4) not null check (carton_average_cost_after >= 0),
  piece_average_cost_before numeric(18,4) not null check (piece_average_cost_before >= 0),
  piece_average_cost_after numeric(18,4) not null check (piece_average_cost_after >= 0),
  reason text not null,
  performed_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.product_imports (
  id uuid primary key default gen_random_uuid(),
  import_number text not null unique,
  file_name text not null,
  duplicate_mode text not null default 'skip' check (duplicate_mode in ('skip','update','reject')),
  status text not null check (status in ('completed','completed_with_errors','failed')),
  total_rows integer not null default 0,
  created_count integer not null default 0,
  updated_count integer not null default 0,
  skipped_count integer not null default 0,
  failed_count integer not null default 0,
  stock_records_created integer not null default 0,
  created_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.product_import_errors (
  id uuid primary key default gen_random_uuid(),
  import_id uuid not null references public.product_imports(id) on delete cascade,
  row_number integer not null,
  sku text not null default '',
  name text not null default '',
  message text not null
);

create table if not exists public.staff (
  id uuid primary key default gen_random_uuid(),
  staff_number text not null unique,
  user_account_id uuid unique references public.app_users(id) on delete set null,
  first_name text not null,
  middle_name text not null default '',
  last_name text not null,
  gender text not null default 'prefer_not_to_say' check (gender in ('male','female','other','prefer_not_to_say')),
  date_of_birth date,
  phone text not null,
  email text not null default '',
  address text not null default '',
  department text not null,
  job_title text not null,
  employment_type text not null default 'permanent' check (employment_type in ('permanent','contract','temporary','casual','intern')),
  employment_status text not null default 'active' check (employment_status in ('active','on_leave','suspended','terminated')),
  hire_date date not null default current_date,
  termination_date date,
  location_id uuid not null references public.locations(id) on delete restrict,
  supervisor_id uuid references public.app_users(id) on delete set null,
  monthly_salary numeric(18,4) not null default 0 check (monthly_salary >= 0),
  national_id_number text not null default '',
  bank_name text not null default '',
  bank_account_name text not null default '',
  bank_account_number text not null default '',
  next_of_kin_name text not null default '',
  next_of_kin_relationship text not null default '',
  next_of_kin_phone text not null default '',
  passport jsonb,
  notes text not null default '',
  is_archived boolean not null default false,
  created_by uuid references public.app_users(id) on delete set null,
  updated_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  message_type text not null default 'chat' check (message_type in ('chat','announcement')),
  scope text not null default 'general' check (scope in ('general','location','direct')),
  sender_id uuid references public.app_users(id) on delete set null,
  recipient_user_id uuid references public.app_users(id) on delete set null,
  location_id uuid references public.locations(id) on delete set null,
  target_type text check (target_type is null or target_type in ('all','location','role','user')),
  target_role text,
  title text not null default '',
  body text not null,
  priority text not null default 'normal' check (priority in ('normal','important','urgent')),
  popup boolean not null default false,
  is_deleted boolean not null default false,
  deleted_at timestamptz,
  deleted_by uuid references public.app_users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.chat_read_receipts (
  message_id uuid not null references public.chat_messages(id) on delete cascade,
  user_id uuid not null references public.app_users(id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (message_id, user_id)
);

-- Search and reporting indexes.
create index if not exists locations_active_name_idx on public.locations(is_active, name);
create index if not exists products_active_name_idx on public.products(is_active, name);
create index if not exists products_category_active_name_idx on public.products(category, is_active, name);
create index if not exists products_name_trgm_idx on public.products using gin (name extensions.gin_trgm_ops);
create index if not exists products_sku_trgm_idx on public.products using gin (sku extensions.gin_trgm_ops);
create index if not exists product_barcodes_product_idx on public.product_barcodes(product_id);
create index if not exists stocks_location_available_idx on public.stocks(location_id, available_quantity desc);
create index if not exists stocks_location_product_idx on public.stocks(location_id, product_id);
create index if not exists suppliers_active_name_idx on public.suppliers(is_active, name);
create index if not exists suppliers_name_trgm_idx on public.suppliers using gin (name extensions.gin_trgm_ops);
create index if not exists purchase_invoices_location_date_idx on public.purchase_invoices(location_id, purchase_date desc);
create index if not exists purchase_invoices_supplier_date_idx on public.purchase_invoices(supplier_id, purchase_date desc);
create index if not exists purchase_invoice_items_invoice_idx on public.purchase_invoice_items(invoice_id);
create index if not exists sales_location_date_idx on public.sales(location_id, created_at desc);
create index if not exists sales_location_status_date_idx on public.sales(location_id, status, created_at desc);
create index if not exists sale_items_sale_idx on public.sale_items(sale_id);
create index if not exists sale_items_product_idx on public.sale_items(product_id);
create index if not exists expenses_location_status_date_idx on public.expenses(location_id, status, expense_date desc);
create index if not exists stock_movements_product_location_date_idx on public.stock_movements(product_id, location_id, created_at desc);
create index if not exists stock_movements_reference_idx on public.stock_movements(reference_type, reference_id);
create index if not exists stock_transfers_source_status_date_idx on public.stock_transfers(source_location_id, status, created_at desc);
create index if not exists stock_transfers_destination_status_date_idx on public.stock_transfers(destination_location_id, status, created_at desc);
create index if not exists stock_conversions_location_date_idx on public.stock_conversions(location_id, created_at desc);
create index if not exists staff_location_status_idx on public.staff(location_id, employment_status, is_archived);
create index if not exists chat_messages_scope_location_date_idx on public.chat_messages(scope, location_id, created_at desc);

-- Automatic updated_at triggers.
do $$
declare
  table_name text;
begin
  foreach table_name in array array[
    'locations','app_users','products','stocks','suppliers','purchase_invoices',
    'sales','expenses','stock_transfers','product_conversion_rules','product_imports',
    'staff','chat_messages'
  ]
  loop
    execute format('drop trigger if exists set_updated_at on public.%I', table_name);
    execute format(
      'create trigger set_updated_at before update on public.%I for each row execute function public.set_updated_at()',
      table_name
    );
  end loop;
end $$;

commit;
