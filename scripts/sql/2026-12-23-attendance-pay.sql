-- APPLIED 2026-12-23 (owner approved). Attendance part 2 (spec docs/superpowers/specs/2026-12-22-attendance-design.md §5.5): the
-- monthly salary close and leave opening balances. Needs 2026-12-22-attendance.sql first.
-- Additive only: two new tables; nothing existing is changed. Safe to run twice.
-- Salaries and bank accounts stay in employee_compensation (HR › Compensation); these tables keep only the CEO's
-- month decisions and, once approved, the frozen month lines so later fixes cannot change a paid month.
-- Row level security is on with no policies: the tables are reached only through the server routes (service role).

-- One worker's salary month (the period 26th → 25th that ends in `month`). A row exists once the CEO adjusts or
-- approves; until then the draft is computed live. Approved = frozen in `lines`; reopening is logged, never deleted.
create table if not exists public.attendance_months (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  employee_id bigint not null references public.hr_employees(employee_id),
  month varchar(7) not null check (month ~ '^[0-9]{4}-[0-9]{2}$'),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  adjust_amount numeric(12,2) not null default 0,
  adjust_reason text,
  lines jsonb,
  net numeric(12,2),
  updated_by integer,
  updated_at timestamptz default now(),
  approved_by integer,
  approved_at timestamptz,
  reopened_by integer,
  reopened_at timestamptz,
  reopen_reason text,
  unique (employee_id, month)
);

-- Annual leave a worker still had before the ERP (or carried over), per leave year (calendar year).
create table if not exists public.attendance_leave_opening (
  employee_id bigint not null references public.hr_employees(employee_id),
  year integer not null check (year between 2000 and 2100),
  days numeric(5,1) not null default 0,
  note text,
  updated_by integer,
  updated_at timestamptz default now(),
  primary key (employee_id, year)
);

alter table public.attendance_months enable row level security;
alter table public.attendance_leave_opening enable row level security;
