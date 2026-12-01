-- WRITTEN, NOT APPLIED. Maintenance job orders, phase A2b (worker advances, purchases with receipts, stock moves).
-- Additive only: six new tables, their indexes and a settled-advance guard trigger on two of them (end of file, needs
-- owner approval); nothing existing is changed. Safe to run twice.
-- Row level security is on with no policies: the tables are reached only through the server routes (service role).
-- Apply BEFORE the A2b code is merged (the job orders area is live).

create table if not exists public.job_order_advances (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  es_number varchar(50) unique not null,
  worker_id bigint not null,
  amount numeric(12,2) not null check (amount > 0),
  reason text not null check (reason in ('parts', 'transport', 'other')),
  note text,
  made_by integer not null,
  state text not null default 'open' check (state in ('open', 'settled')),
  settled_by integer,
  settled_at timestamptz
);

create table if not exists public.job_order_advance_jobs (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  advance_id bigint not null references public.job_order_advances(id),
  job_id bigint not null references public.job_orders(id),
  unique (advance_id, job_id)
);

create table if not exists public.job_order_advance_payments (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  advance_id bigint not null references public.job_order_advances(id),
  kind text not null check (kind in ('worker_returned', 'company_paid')),
  amount numeric(12,2) not null check (amount > 0),
  note text,
  made_by integer not null
);

create table if not exists public.job_order_purchases (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  pur_number varchar(50) unique not null,
  booklet_number varchar(50),
  job_id bigint not null references public.job_orders(id),
  worker_id bigint not null,
  advance_id bigint references public.job_order_advances(id),
  paid_by text not null check (paid_by in ('advance', 'transfer', 'company')),
  shop text,
  bought_on date not null,
  receipt_path text,
  state text not null default 'to_check' check (state in ('to_check', 'confirmed', 'corrected')),
  confirmed_by integer,
  confirmed_at timestamptz,
  corrects_id bigint references public.job_order_purchases(id),
  made_by integer not null,
  note text
);

create table if not exists public.job_order_purchase_lines (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  purchase_id bigint not null references public.job_order_purchases(id),
  kind text not null check (kind in ('part', 'transport')),
  name text not null,
  quantity numeric(12,2) not null check (quantity > 0),
  unit_price numeric(12,2) not null check (unit_price >= 0),
  part_id bigint references public.job_order_parts(id),
  product_id integer,
  put_in_stock_at timestamptz,
  put_in_stock_by integer
);

create table if not exists public.job_order_stock_moves (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  job_id bigint not null references public.job_orders(id),
  reservation_id bigint references public.job_order_reservations(id),
  product_id integer not null,
  quantity integer not null check (quantity > 0),
  kind text not null check (kind in ('take', 'return', 'missing')),
  state text not null default 'to_check' check (state in ('to_check', 'confirmed', 'refused')),
  inventory_id integer,
  unit_cost numeric(12,2),
  said_by integer not null,
  confirmed_by integer,
  confirmed_at timestamptz,
  count_checked_by integer,
  count_checked_at timestamptz
);

create index if not exists job_order_advance_jobs_job_id_idx on public.job_order_advance_jobs (job_id);
create index if not exists job_order_advance_jobs_advance_id_idx on public.job_order_advance_jobs (advance_id);
create index if not exists job_order_advance_payments_advance_id_idx on public.job_order_advance_payments (advance_id);
create index if not exists job_order_purchases_job_id_idx on public.job_order_purchases (job_id);
create index if not exists job_order_purchases_advance_id_idx on public.job_order_purchases (advance_id);
create index if not exists job_order_purchases_state_idx on public.job_order_purchases (state);
create index if not exists job_order_purchase_lines_purchase_id_idx on public.job_order_purchase_lines (purchase_id);
create index if not exists job_order_stock_moves_job_id_idx on public.job_order_stock_moves (job_id);
create index if not exists job_order_stock_moves_state_idx on public.job_order_stock_moves (state);
-- one open («to check») move per reservation at a time (the app checks first; this closes the race)
create unique index if not exists job_order_stock_moves_one_open_idx on public.job_order_stock_moves (reservation_id) where state = 'to_check';

alter table public.job_order_advances enable row level security;
alter table public.job_order_advance_jobs enable row level security;
alter table public.job_order_advance_payments enable row level security;
alter table public.job_order_purchases enable row level security;
alter table public.job_order_purchase_lines enable row level security;
alter table public.job_order_stock_moves enable row level security;

-- needs owner approval before apply.
-- Settled advance guard (final review I-2): no payment, no purchase paid from it and no purchase confirmed on it once the
-- advance is not 'open'. The advance row is locked (select ... for update) so a settle running at the same time waits
-- for this row, or this row waits for the settle and then sees it settled. Marking a purchase 'corrected' and saving a
-- receipt are not touched: the update trigger fires only when the state becomes 'confirmed'.
create or replace function public.job_order_advance_must_be_open()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  adv_state text;
  adv_number text;
begin
  if new.advance_id is null then
    return new;
  end if;
  select state, es_number into adv_state, adv_number from public.job_order_advances where id = new.advance_id for update;
  if adv_state is distinct from 'open' then
    raise exception 'advance % is not open', coalesce(adv_number, new.advance_id::text) using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists job_order_advance_payments_open_advance on public.job_order_advance_payments;
create trigger job_order_advance_payments_open_advance
  before insert on public.job_order_advance_payments
  for each row execute function public.job_order_advance_must_be_open();

drop trigger if exists job_order_purchases_open_advance_insert on public.job_order_purchases;
create trigger job_order_purchases_open_advance_insert
  before insert on public.job_order_purchases
  for each row when (new.advance_id is not null)
  execute function public.job_order_advance_must_be_open();

drop trigger if exists job_order_purchases_open_advance_confirm on public.job_order_purchases;
create trigger job_order_purchases_open_advance_confirm
  before update of state on public.job_order_purchases
  for each row when (new.state = 'confirmed' and old.state is distinct from 'confirmed' and new.advance_id is not null)
  execute function public.job_order_advance_must_be_open();
