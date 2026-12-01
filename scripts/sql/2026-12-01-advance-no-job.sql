-- APPLIED 2026-12-01 (migration advance_no_job), on the owner's go.
-- إذن صرف (owner 2026-12-01): a new reason «قطع غيار ومواصلات» (parts_transport), and a new payment kind «spent» for
-- an advance made for no job (the accountant writes what it was spent on). Only the two allowed-value lists grow:
-- no row, column or table is changed or removed. Safe to run twice.
-- The old rules were written without a name, so they are found by the column they check and replaced by named ones.
do $$
declare c record;
begin
  for c in
    select con.conname, rel.relname from pg_constraint con
    join pg_class rel on rel.oid = con.conrelid
    join pg_namespace ns on ns.oid = rel.relnamespace
    where ns.nspname = 'public' and con.contype = 'c'
      and ((rel.relname = 'job_order_advances' and pg_get_constraintdef(con.oid) like '%reason%')
        or (rel.relname = 'job_order_advance_payments' and pg_get_constraintdef(con.oid) like '%kind%'))
  loop
    execute format('alter table public.%I drop constraint %I', c.relname, c.conname);
  end loop;
end $$;

alter table public.job_order_advances
  add constraint job_order_advances_reason_check check (reason in ('parts', 'transport', 'parts_transport', 'other'));
alter table public.job_order_advance_payments
  add constraint job_order_advance_payments_kind_check check (kind in ('worker_returned', 'company_paid', 'spent'));
