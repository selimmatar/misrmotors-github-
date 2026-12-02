-- APPLIED 2026-12-02 (migration purchase_paid_by_worker), on the owner's go.
-- «من جيبه» (owner 2026-12-02): a worker may pay for a job's purchase with his own money. The purchase is then
-- paid_by 'worker', and the company owes him that amount until the accountant presses «تم الصرف», which records who paid
-- him back and when (repaid_at, repaid_by). Only the allowed-value list of paid_by grows and two empty columns are added:
-- no row is changed or removed. Safe to run twice.
do $$
declare c record;
begin
  for c in
    select con.conname from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public' and con.contype = 'c' and rel.relname = 'job_order_purchases'
      and pg_get_constraintdef(con.oid) like '%paid_by%'
  loop
    execute format('alter table public.job_order_purchases drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.job_order_purchases add column if not exists repaid_at timestamptz;
alter table public.job_order_purchases add column if not exists repaid_by integer;

alter table public.job_order_purchases
  add constraint job_order_purchases_paid_by_check check (paid_by in ('advance', 'transfer', 'company', 'worker'));
-- only a purchase the worker paid for can be marked paid back
alter table public.job_order_purchases
  add constraint job_order_purchases_repaid_check check (repaid_at is null or paid_by = 'worker');
