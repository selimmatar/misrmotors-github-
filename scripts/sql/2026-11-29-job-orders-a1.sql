-- WRITTEN, NOT APPLIED. Maintenance job orders, phase A1 (tables only). The owner applies this file later.
-- Additive only: eight new tables and their indexes, nothing existing is changed. Safe to run twice (create table if not exists).
-- Row level security is on with no policies: the tables are reached only through the server routes (service role).

create table if not exists public.customer_sites (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  customer_id bigint not null references public.customers(customer_id),
  name text not null,
  address text,
  zone text check (zone in ('near', 'medium', 'far', 'outside_cairo')),
  contact text
);

create table if not exists public.job_orders (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_number varchar(50) unique not null,
  customer_id bigint not null references public.customers(customer_id) on delete restrict,
  site_id bigint references public.customer_sites(id),
  machine text,
  problem text,
  status text not null default 'open',
  sales_order_id bigint, -- optional link
  repeat_of bigint references public.job_orders(id),
  job_type text,
  created_by int references public.users(user_id) on delete set null,
  updated_at timestamptz,
  closed_by int references public.users(user_id) on delete set null, -- who closed or cancelled it
  closed_at timestamptz,
  close_reason text
);

create table if not exists public.job_order_assignments (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id),
  employee_id bigint not null,
  visit_date date,
  answer text default 'pending' check (answer in ('pending', 'accepted', 'declined')),
  decline_reason text,
  assigned_by int references public.users(user_id) on delete set null,
  unique (job_id, employee_id, visit_date)
);

create table if not exists public.job_order_slip_drafts (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  link_id bigint not null references public.maintenance_upload_links(id),
  photo_path text not null,
  photo_type text,
  read_status text default 'pending',
  read_data jsonb,
  status text default 'to_check' check (status in ('to_check', 'confirmed', 'rejected')),
  job_id bigint references public.job_orders(id),
  reject_reason text,
  rejected_by int references public.users(user_id) on delete set null,
  rejected_at timestamptz
);

create table if not exists public.job_order_visits (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id),
  draft_id bigint unique references public.job_order_slip_drafts(id),
  slip_number varchar(50) unique,
  visit_date date,
  arrived_at time,
  finished_at time,
  zone text,
  found text,
  work_done text,
  result text check (result in ('fixed', 'needs_parts', 'another_visit')),
  customer_signed_name text,
  confirmed_by int references public.users(user_id) on delete set null
);

create table if not exists public.job_order_visit_workers (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  visit_id bigint not null references public.job_order_visits(id),
  employee_id bigint not null,
  unique (visit_id, employee_id)
);

create table if not exists public.job_order_parts (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id),
  visit_id bigint references public.job_order_visits(id),
  name text not null,
  quantity numeric not null check (quantity > 0),
  state text check (state in ('needed', 'installed')),
  product_id bigint -- filled in A2
);

create table if not exists public.job_order_events (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id),
  actor int references public.users(user_id) on delete set null,
  actor_name text,
  action text not null,
  details jsonb
);

-- Lookups by job (order page, attention list), by status (lists) and by customer (repeat check, customer delete).
create index if not exists job_order_assignments_job_id_idx on public.job_order_assignments (job_id);
create index if not exists job_order_visits_job_id_idx on public.job_order_visits (job_id);
create index if not exists job_order_parts_job_id_idx on public.job_order_parts (job_id);
create index if not exists job_order_events_job_id_idx on public.job_order_events (job_id);
create index if not exists job_orders_status_idx on public.job_orders (status);
create index if not exists job_orders_customer_id_idx on public.job_orders (customer_id);

alter table public.customer_sites enable row level security;
alter table public.job_orders enable row level security;
alter table public.job_order_assignments enable row level security;
alter table public.job_order_slip_drafts enable row level security;
alter table public.job_order_visits enable row level security;
alter table public.job_order_visit_workers enable row level security;
alter table public.job_order_parts enable row level security;
alter table public.job_order_events enable row level security;
