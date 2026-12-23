-- APPLIED 2026-12-23 (owner approved). Attendance (spec docs/superpowers/specs/2026-12-22-attendance-design.md): fingerprint/face
-- device push (ZKTeco ADMS), the worker's check-in link, day fixes and holidays.
-- Additive only: eight new tables and their indexes; nothing existing is changed. Safe to run twice.
-- Row level security is on with no policies: the tables are reached only through the server routes (service role).
-- Apply BEFORE the attendance code is merged.

-- A device that pushes to /iclock. Unknown serial numbers are added as 'pending' and get no "OK" until approved.
create table if not exists public.attendance_devices (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  serial_no varchar(64) unique not null,
  name text,
  status text not null default 'pending' check (status in ('pending', 'active', 'off')),
  last_seen_at timestamptz,
  approved_by integer,
  approved_at timestamptz
);

-- One row per employee who uses attendance: the number on the device and the personal check-in link.
create table if not exists public.attendance_profiles (
  employee_id bigint primary key references public.hr_employees(employee_id),
  device_pin varchar(20) unique check (device_pin ~ '^[0-9]{1,9}$'),
  work_group text not null default 'office' check (work_group in ('office', 'field')),
  link_secret_hash varchar(64) unique,
  link_active boolean not null default false,
  link_made_at timestamptz,
  updated_at timestamptz default now()
);

-- Every check-in/out from any source. Never deleted: a wrong one is cancelled with a reason.
-- employee_id is empty when a device number is not matched to an employee yet (shown on the "not matched" list).
create table if not exists public.attendance_punches (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  source text not null check (source in ('device', 'link', 'manual')),
  employee_id bigint references public.hr_employees(employee_id),
  device_id bigint references public.attendance_devices(id),
  device_pin varchar(20),
  punched_at timestamptz not null,
  direction text check (direction in ('in', 'out')),
  device_status integer,
  verify_type integer,
  lat numeric(9,6),
  lng numeric(9,6),
  accuracy_m numeric(9,1),
  photo_path text,
  photo_type text,
  made_by integer,
  reason text,
  cancelled_at timestamptz,
  cancelled_by integer,
  cancel_reason text,
  -- the device resends a batch when it gets no OK: the same punch is stored once (empty device_id never collides)
  unique (device_id, device_pin, punched_at)
);
create index if not exists attendance_punches_employee_time on public.attendance_punches (employee_id, punched_at);
create index if not exists attendance_punches_unmatched on public.attendance_punches (device_pin) where employee_id is null;

-- Names the device reports for its users (USERINFO/OPERLOG), to help match device numbers to employees.
create table if not exists public.attendance_device_users (
  id bigint generated always as identity primary key,
  device_id bigint not null references public.attendance_devices(id),
  device_pin varchar(20) not null,
  name text,
  updated_at timestamptz default now(),
  unique (device_id, device_pin)
);

-- What the CEO records on a day: leave, sick, permission, work outside, approved extra time. Cancelled, never deleted.
create table if not exists public.attendance_day_notes (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  employee_id bigint not null references public.hr_employees(employee_id),
  day date not null,
  kind text not null check (kind in ('annual', 'casual', 'sick', 'permission', 'mission', 'excused', 'extra')),
  minutes integer check (minutes is null or minutes > 0),
  note text,
  made_by integer,
  cancelled_at timestamptz,
  cancelled_by integer
);
create index if not exists attendance_day_notes_employee_day on public.attendance_day_notes (employee_id, day);

-- Official holidays (paid days off).
create table if not exists public.attendance_holidays (
  day date primary key,
  name text not null,
  made_by integer,
  created_at timestamptz default now()
);

-- Every request the device makes, trimmed, kept 30 days: the only way to see what a device sent on setup day.
create table if not exists public.attendance_raw_requests (
  id bigint generated always as identity primary key,
  created_at timestamptz default now(),
  serial_no varchar(64),
  method text,
  path text,
  query text,
  body text,
  reply_status integer
);
create index if not exists attendance_raw_requests_created on public.attendance_raw_requests (created_at);

-- settings the CEO changes: count_from = the first day attendance counts (nothing before it is an absence)
create table if not exists public.attendance_settings (
  key text primary key,
  value text not null,
  updated_by integer,
  updated_at timestamptz default now()
);

alter table public.attendance_devices enable row level security;
alter table public.attendance_profiles enable row level security;
alter table public.attendance_punches enable row level security;
alter table public.attendance_device_users enable row level security;
alter table public.attendance_day_notes enable row level security;
alter table public.attendance_holidays enable row level security;
alter table public.attendance_raw_requests enable row level security;
alter table public.attendance_settings enable row level security;
