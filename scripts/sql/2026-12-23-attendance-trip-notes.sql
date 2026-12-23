-- NOT APPLIED YET: waits for the owner's OK (trip time, spec 2026-12-23-attendance-trip-time-design.md).
-- Two new kinds of day note: 'travel' (the CEO approved a field day's trip time) and 'travel_no' (refused).
-- The rule on attendance_day_notes.kind is widened; no row is added, changed or removed.
begin;
alter table public.attendance_day_notes drop constraint if exists attendance_day_notes_kind_check;
alter table public.attendance_day_notes add constraint attendance_day_notes_kind_check
  check (kind in ('annual', 'casual', 'sick', 'permission', 'mission', 'excused', 'extra', 'travel', 'travel_no'));
commit;
