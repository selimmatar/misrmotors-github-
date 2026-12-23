-- APPLIED 2026-12-23 (owner approved). Attendance addition 10 (owner 2026-12-23): salary advances (سلف) paid back in monthly
-- installments taken from the salary. Separate from the job-order cash advances (job_order_advances, for purchases).
-- Needs 2026-12-22-attendance.sql and 2026-12-23-attendance-pay.sql first.
-- Additive only: one new table; nothing existing is changed. Safe to run twice.
-- Never deleted: a mistaken or forgiven advance is stopped (cancelled) with a reason; what was already taken stays in
-- the approved months (attendance_months.lines). What is left = amount − what the approved months took.
-- Row level security is on with no policies: the table is reached only through the server routes (service role).
create table if not exists public.attendance_advances (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  employee_id bigint not null references public.hr_employees(employee_id),
  amount numeric(12,2) not null check (amount > 0),
  installment numeric(12,2) not null check (installment > 0 and installment <= amount),
  -- the salary month (period 26th → 25th that ends in it) the first installment is taken from
  first_month varchar(7) not null check (first_month ~ '^[0-9]{4}-[0-9]{2}$'),
  given_on date not null,
  note text,
  created_by integer,
  cancelled_at timestamptz,
  cancelled_by integer,
  cancel_reason text
);

create index if not exists attendance_advances_employee on public.attendance_advances (employee_id);

alter table public.attendance_advances enable row level security;
