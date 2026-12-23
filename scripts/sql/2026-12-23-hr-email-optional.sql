-- Staff without an e-mail (owner approved 2026-12-23). hr_employees.email stays UNIQUE, but may now be empty (NULL),
-- so more than one worker can have no e-mail. The app saves a blank e-mail as NULL. No rows are changed.
alter table public.hr_employees alter column email drop not null;
