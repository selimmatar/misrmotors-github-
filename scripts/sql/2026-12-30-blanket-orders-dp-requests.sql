-- Owner-approved 2026-12-30 ("3 ok"):
-- 1. Blanket orders: a yes/no label on a sales order (badge "أمر مفتوح", filter in Sales orders). Label only: it
--    changes nothing else. Separate from so_type, which feeds the e-invoice codes.
-- 2. Delivery permit requests: the CEO asks the accountant to make a delivery permit for some items of a sales order.
--    The accountant sees it on their home page; it closes by itself when the permit is saved (permit_id), or the CEO
--    cancels it (a status, never deleted). Read and written by the server only (RLS on, no policies).
-- Safe to run twice.

alter table public.sales_orders add column if not exists is_blanket boolean not null default false;

create table if not exists public.dp_requests (
  request_id   bigint generated always as identity primary key,
  so_id        integer not null references public.sales_orders(so_id),
  -- [{ "soItemId": 12, "name": "...", "quantity": 3 }]
  items        jsonb not null,
  note         text,
  wanted_date  date,
  status       text not null default 'open' check (status in ('open', 'done', 'cancelled')),
  requested_by integer references public.users(user_id),
  created_at   timestamptz not null default now(),
  permit_id    integer references public.delivery_permits(permit_id),
  done_at      timestamptz,
  cancelled_by integer references public.users(user_id),
  cancelled_at timestamptz
);
create index if not exists dp_requests_open_idx on public.dp_requests (status, so_id);
alter table public.dp_requests enable row level security;
