-- WRITTEN, NOT APPLIED. Apply only on the owner's go.
-- Upload links: the manager's link sends invoices only, each worker's link sends job slips only.
-- Existing links become 'invoices' (today's behaviour for the manager). Idempotent, safe on a live table.
alter table public.maintenance_upload_links
  add column if not exists kind text not null default 'invoices'
  check (kind in ('invoices', 'slips'));
