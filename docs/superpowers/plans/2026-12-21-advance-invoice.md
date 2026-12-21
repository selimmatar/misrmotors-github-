# Advance invoice (invoice without a delivery permit)

Owner approval: option A, 2026-12-21 ("invoice from the sales order"). Who: accountant, CEO, admin.

## What it does
- Sales order → More → «فاتورة مقدمة · Advance invoice». Pick a quantity per order line (up to what is left), the invoice is created from those lines and can be sent to ETA like any other invoice.
- Lines are stored on `ar_invoice_lines` with two new link fields `so_item_id`, `product_id` (scripts/sql/2026-12-21-advance-invoice-lines.sql). Until that SQL is applied the button answers "database update not applied yet" and leaves nothing behind.

## Rulings (technical, D8)
- Items and quantities only, no percentage — ETA needs real items.
- Once an order has an advance invoice, later invoicing of that order is only from the order (permit invoices refused) — avoids billing the same goods twice.
- An advance invoice is allowed after permit invoices, for what is left.
- Old "whole order" invoices block advance invoices on that order.
- Correcting an advance invoice is re-issued from the order, not from permits.
- Order edits cannot cut a line below its advance-invoiced quantity or change the price of an advance-invoiced line.
- Follow-up (not in this change): the remainder of an advance-invoiced order is not yet listed in "ready to invoice".

## Review fixes (2026-12-21)
- Advance quantities are tracked per order line too, so two lines of the same product at different prices are each billed at their own price.
- Ruling: a permit invoice under correction is reissued from its permits even after an advance invoice; quantity and value checks still apply — otherwise the customer's payments would be stuck on the reversed invoice.
- Server allow-list of order statuses: accountant_approved, approved, ready_for_delivery, shipped, delivered.
- A failed clean-up of a half-made invoice is reported as a failure, not as success.
