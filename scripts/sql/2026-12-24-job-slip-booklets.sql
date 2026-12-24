-- NOT APPLIED YET. Job-slip booklets per maintenance worker (owner approved the new list, 2026-12-24).
-- One new table and nothing else: each row is one booklet of 50 slips given to one worker, with the worker's English
-- initials (AH-0001 – AH-0050 is booklet 1, AH-0051 – AH-0100 booklet 2). The same numbers can never be given twice.
-- Row level security is on with no policies: the table is reached only through the server routes (service role).
create table if not exists public.job_slip_booklets (
  id bigint generated always as identity primary key,
  created_at timestamptz not null default now(),
  employee_id integer not null references public.hr_employees(employee_id),
  initials text not null check (initials ~ '^[A-Z]{1,4}$'),
  booklet_no integer not null check (booklet_no >= 1),
  first_number integer not null check (first_number >= 1),
  last_number integer not null,
  created_by int references public.users(user_id) on delete set null,
  check (last_number >= first_number),
  unique (initials, booklet_no),
  unique (employee_id, booklet_no)
);

alter table public.job_slip_booklets enable row level security;
