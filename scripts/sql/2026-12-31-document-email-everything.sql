-- "Send everything" of a sales order (owner OK 2026-12-31, answer 4): the customer e-mail log takes a third kind,
-- "sales-order-all" (the order, its invoices, their e-invoices and the signed delivery permits in one e-mail).
-- Only the list of allowed kinds changes: no row is read, changed or removed, and the two kinds already allowed stay.
alter table public.document_email_log drop constraint if exists document_email_log_doc_kind_check;
alter table public.document_email_log add constraint document_email_log_doc_kind_check
  check (doc_kind in ('quotation', 'sales-order', 'sales-order-all'));
