-- Advance invoice (owner 2026-12-21): an invoice made from the sales order for chosen items and quantities, before
-- or without a delivery permit. Its lines are stored in ar_invoice_lines; these two nullable columns say which order
-- line and which product each line bills. Additive only: existing rows keep NULL (maintenance MINV lines).
-- Soft references (no foreign key): an order line edited or removed later must never block or delete invoice history.
ALTER TABLE public.ar_invoice_lines ADD COLUMN IF NOT EXISTS so_item_id integer;
ALTER TABLE public.ar_invoice_lines ADD COLUMN IF NOT EXISTS product_id integer;
CREATE INDEX IF NOT EXISTS ar_invoice_lines_so_item_id_idx ON public.ar_invoice_lines (so_item_id) WHERE so_item_id IS NOT NULL;
