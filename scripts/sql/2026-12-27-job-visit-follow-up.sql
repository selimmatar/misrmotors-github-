-- APPLIED 2026-12-27 (owner approved). Follow-up slips.
-- One new empty column and nothing else: the earlier slip a visit follows up, as written in «متابعة لتقرير رقم»
-- (e.g. B-0004). Free text on purpose: the earlier slip may be an old paper slip that is not in the system.
-- Existing visits keep it empty.
alter table public.job_order_visits add column if not exists follows_slip_number varchar(50);
