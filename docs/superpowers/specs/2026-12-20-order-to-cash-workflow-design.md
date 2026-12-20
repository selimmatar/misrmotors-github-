# Order to cash: preparation, permits, signed uploads, advance invoices: design

Owner requests 2026-12-14 to 2026-12-20. Status: waiting for the owner's approval of this document.

## Why
- Permits got stuck at "Pending allocation" (3566–3569). Goods were already delivered and signed on paper, but the
  system had no short way to catch up.
- The owner wants the warehouse to **prepare goods before a permit can be made**. Allocation and preparation should
  be **one step**.
- The CEO and the accountant want to **send a signed permit photo through their chat**, as the shipping worker does.
- Blanket orders: the customer pays first and the goods come later. The CEO and the accountant need to **invoice
  from the sales order and send it to the portal before any delivery**, without ever billing twice.

## Goals
1. Warehouse preparation on the sales order, before permits. Partial preparation is allowed.
2. A permit can only take goods that are prepared and not yet on another permit. The one exception is goods sent
   straight from the supplier to the customer.
3. One button for warehouse steps on old permits that are still unprepared.
4. Signed permit upload through the CEO and accountant chats.
5. Advance invoice from the sales order: specific lines and quantities, sent to the portal as usual. Later
   deliveries are recorded against it and are never invoiced again.
6. Every case below works, and nothing existing breaks.

## Non-goals
- Percentage invoices, such as a 30% down payment. Money received before an invoice stays a customer advance or
  credit, as it works today.
- Delivery cost per order. It is approved and has its own design next.
- Changing old invoices, old permits or stock history. Nothing is deleted. Mistakes are corrected with reversing
  records.

## Approaches (advance invoice)
- **A, chosen by the owner 2026-12-20.** Invoice from the sales order, picking lines and quantities. The order keeps
  count per line of what was ordered, invoiced and delivered. Permits later deliver against what was already
  invoiced.
- B, rejected. Make a hidden approved permit to issue the invoice, the way the maintenance quick invoice does. Stock
  would leave the warehouse and the order would show "delivered" before anything ships.
- C, rejected for this need. Take the money as an advance and invoice at delivery. The customer gets no e-invoice
  before delivery, which blanket orders need.

## How it works

### 1. Preparation («تجهيز»)
- **Who:** the warehouse, the CEO and admin.
- **What:** the warehouse screen gets **"Orders to prepare"**. These are sales orders with lines that still need
  preparing. For each line the preparer chooses the quantity (part is fine) and the warehouse, then presses one
  button.
- **What it records:** a preparation record holding the order line, warehouse, quantity, who and when. This is the
  new database record the owner approved 2026-12-20.
- **Undo:** a mistake is corrected with a reversing record, never a deletion.
- **Stock check:** preparation refuses more than the warehouse holds for that item. It adds no new hold: the
  order's existing hold (from order approval until delivery) already reserves the stock, so nothing is counted twice.
  Stock leaves when the signed copy is uploaded (owner rule 2026-11-12), as today.
- **Direct from supplier:** lines that never enter our warehouse skip preparation, under the same rule as today.

### 2. Making a permit
- On the screen and through the assistant, the quantity of a warehouse line is capped at **prepared − already on
  permits** (rejected permits don't count).
- The permit takes its warehouses from the preparation, so it has no allocation step of its own.
- Its path is **print → out for delivery → signed → approved**.
- The refusal says it in plain words: "only 3 are prepared; ask the warehouse to prepare the rest".

### 3. Old permits (made before this change)
- They keep working.
- An unprepared old permit gets **one button** that allocates the warehouses and marks it ready for pickup together.

### 4. "Already delivered" button («تم التسليم بالفعل — رفع النسخة الموقعة»): waiting for the owner's yes or no
- For goods that already left with a signed paper permit while the system still shows "printed" or "ready".
- You upload the signed copy, and the permit goes straight to "waiting for approval". Stock leaves at that moment,
  through the same server step as the shipping upload (one guarded deduction, never twice). An old unprepared permit asks for the warehouse right there.
- **Who:** shipping, the accountant and the CEO.

### 5. Signed permit through the CEO and accountant chats
- You attach one or more photos and say, for example, "signed copy of 3564".
- The assistant reads the permit number on the photo. If it differs from what you said, or the photo can't be read,
  it says so and stops.
- **The card:** permit number, customer and items, the photos, and Confirm.
- **On Confirm:** the photos become the signed copy and the permit becomes "waiting for approval", through the same
  server step as the shipping worker's upload, so stock leaves exactly as it does today.
- **History:** the record shows who really uploaded it, for example "CEO, through the assistant".
- **Allowed from:** "out for delivery". If item 4 is approved, it also works from "printed" and "ready".
- The approval is still a separate step. The assistant can propose it right after.

### 6. Advance invoice from the sales order («فاتورة مقدمة»)
- **Who:** the accountant and the CEO.
- **Where:** a button on the sales order.
  - It lists each line with ordered, already invoiced, delivered and returned quantities.
  - You choose what to invoice now. The default is everything not yet invoiced.
  - It uses the normal invoice number. The invoice goes to the portal from the usual invoice screen (codes check,
    then send).
- **Limit per line:** advance invoices plus permit invoices can never exceed **ordered − returned**. This rule
  replaces today's "a whole-order invoice only if nothing else was invoiced". Today's whole-order invoice becomes the
  case "all lines, all quantities".
- **Delivery later:**
  - When a permit for that order is approved, its quantities first use up the quantities already invoiced in
    advance.
  - Only quantity beyond that appears in "ready to invoice".
  - The permit shows "billed in advance by INV…".
- **Order view:** per line, it shows "invoiced 8 · delivered 5 · still to deliver 3". A list **"Invoiced, not yet
  delivered"** shows what we owe customers.
- **Payment:** recorded against the invoice as today.
- **Customer cancels or reduces:** a credit note through the portal (existing), which lowers the invoiced quantity.
  The money becomes a refund or a credit balance (existing).
- **Return after delivery:** a credit note, as today.
- **Profit of an order:** revenue when invoiced. Cost comes from the purchase cost of the invoiced items, so an
  advance invoice doesn't show a false 100% profit.

## The cases checked

| # | Case | What happens |
|---|---|---|
| 1 | Normal order | prepare → permit → print → out → signed → approved → invoice from permit (as today) |
| 2 | Invoice whole order first, deliver in several permits | advance invoice for all; each permit approved without a new invoice; order shows what's still to deliver |
| 3 | Invoice part first, rest after delivery | advance invoice for part; permits use it up first; the remainder is invoiced from permits as today |
| 4 | Customer pays before or after the advance invoice | before: customer advance/credit, applied to the invoice when made (existing); after: normal payment |
| 5 | Customer cancels or reduces after advance invoice | credit note (portal) lowers invoiced quantity; refund or credit balance |
| 6 | Return after delivery | credit note as today; ready-to-invoice and limits stay right |
| 7 | Direct from supplier | no preparation; permit as today |
| 8 | Delivered already with signed paper | "already delivered" button (if approved) |
| 9 | Signed photo through chat | chat card → waiting for approval |
| 10 | Service or maintenance, no goods | maintenance quick invoice, unchanged |
| 11 | Never billed twice, never delivered unbilled | per-line limit on invoices; "invoiced, not delivered" and "delivered, not invoiced" lists |
| 12 | Old permits mid-way | keep working; one button for warehouse steps |
| 13 | Partial preparation | permit limited to prepared quantity; the rest is prepared later |

## Things that read invoices today and must understand a partial advance invoice
Today an invoice with a sales order and no permit links means "the whole order". A partial advance invoice must not be
read that way by:
- the invoice print and the e-invoice (portal) lines;
- the over-billing and order-share sums, and "ready to invoice";
- credit notes and correct-and-reissue;
- the invoice e-mail and payment-reminder attachments, which expect signed permits;
- the accountant and CEO assistants' invoice tools;
- reports and the order overview.

The build covers each one with a test.

## Database additions to approve (nothing existing is changed or removed)
1. Preparation record (approved 2026-12-20).
2. On advance-invoice lines: which order line and how many units they bill. This lets the per-line limit and "still
   to deliver" be counted.
3. On permit lines: which preparation they took their goods from. This keeps "prepared − on permits" exact.
4. On permits: a note of how the signed copy came in ("through the assistant" or "already delivered"), beside the
   existing "who" and "when".

## Decided (owner)
- Prepare before permit, with partial preparation (2026-12-20).
- Preparers: warehouse, CEO and admin. Direct-from-supplier lines skip preparation. Old permits keep working.
- Preparation record: database addition approved.
- Chat signed upload: go. Advance invoice: approach A, specific lines and quantities.
- Who issues advance invoices: accountant and CEO.

## My calls (the owner can correct them)
- The history shows the real uploader on chat uploads.
- Percentage down payments stay customer advances.
- Delivered quantities use up advance-invoiced quantities first.
- Profit uses the purchase cost of invoiced items.
- Preparation corrections are reversing records.

## Open (owner)
- The "already delivered" button: yes or no.

## Left to the builder
- Table and field names.
- How new permits start (status and the preparation link) so that the existing transition rules and stock deduction
  stay correct.
- How advance quantities are recorded per invoice line (`ar_invoice_lines` plus a link to the order line).
- Screen layout, Arabic and English text, and tests for every case above.
- Build order: preparation and permits first, then the chat upload, then the advance invoice.
