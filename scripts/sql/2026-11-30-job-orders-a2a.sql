-- WRITTEN, NOT APPLIED. Maintenance job orders, phase A2a (pricing, job quotation, customer answer, stock reserve).
-- Additive only: three new tables and their indexes, nothing existing is changed. Safe to run twice.
-- Row level security is on with no policies: the tables are reached only through the server routes (service role).
-- Apply BEFORE the A2a code is merged (the job orders area is live).

create table if not exists public.job_order_quotes (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id) on delete restrict,
  quotation_id integer not null unique references public.sales_quotations(id) on delete restrict,
  margin_pct numeric not null check (margin_pct >= 0 and margin_pct <= 500),
  labour numeric not null default 0 check (labour >= 0),
  status text not null default 'draft' check (status in ('draft', 'sent', 'approved', 'refused', 'other_price')),
  sent_at timestamptz,
  answered_at timestamptz,
  answered_by integer,
  answer_note text,
  created_by integer
);

-- one open (not yet answered for good) quote per job
create unique index if not exists job_order_quotes_one_open_idx on public.job_order_quotes (job_id)
  where status in ('draft', 'sent', 'other_price');

create table if not exists public.job_order_quote_lines (
  id bigint generated always as identity primary key,
  quote_id bigint not null references public.job_order_quotes(id) on delete cascade,
  part_id bigint references public.job_order_parts(id),
  kind text not null check (kind in ('stock', 'buy', 'labour')),
  product_id integer,
  name text not null,
  quantity numeric not null check (quantity > 0),
  unit_cost numeric not null check (unit_cost >= 0),
  unit_price numeric not null check (unit_price >= 0)
);

create table if not exists public.job_order_reservations (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id) on delete restrict,
  quote_line_id bigint references public.job_order_quote_lines(id),
  product_id integer not null,
  quantity integer not null check (quantity > 0),
  state text not null default 'reserved' check (state in ('reserved', 'taken', 'released')),
  changed_at timestamptz,
  changed_by integer
);

create index if not exists job_order_quotes_job_id_idx on public.job_order_quotes (job_id);
create index if not exists job_order_quote_lines_quote_id_idx on public.job_order_quote_lines (quote_id);
create index if not exists job_order_reservations_state_product_idx on public.job_order_reservations (state, product_id);
create index if not exists job_order_reservations_job_id_idx on public.job_order_reservations (job_id);

alter table public.job_order_quotes enable row level security;
alter table public.job_order_quote_lines enable row level security;
alter table public.job_order_reservations enable row level security;
