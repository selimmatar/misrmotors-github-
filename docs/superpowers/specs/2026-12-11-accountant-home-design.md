# Accountant home screen with assistant — round 1 design

Date: 2026-12-11. Status: waiting for owner approval.
Mockup: Design artifact "Accountant home screen", Option B "assistant first" (claude.ai/artifact/8U2T46cBQwfCCt9B3u36wu).

## Why

The accountant does the same few jobs every day across many screens. The owner wants one calm home screen that
tells him what to do next and does the job for him after he presses Confirm, in the "new era of ERPs" style:
almost no buttons, a box to ask in, and a short list of ready-made jobs.

Success: the accountant opens the app, sees today's jobs grouped and in order, finishes most of them from this
one screen, and never has to hunt through menus for the daily work.

## Goals (round 1)

1. A new home screen for the accountant role (Option B look), Arabic by default with an English switch, right-to-left in Arabic.
2. "Ready for you" cards built from the database each morning, grouped one card per kind of job:
   - Signed delivery permits to approve — one by one, each with its signed paper to look at. No "approve all".
   - Supplier bills due — one grouped card, urgent bills (late or due today) pre-ticked, the rest folded under "show N more".
   - Customers who owe and are late — a reminder card.
   - Sales orders fully delivered but not yet invoiced — "make the invoice".
   - At most 3 single cards on show, then "show N more, less urgent". "Later" moves a card to the Later list.
3. An ask box: the accountant types a request ("make a delivery permit for SO-0041", "record Nile Steel's payment")
   and the assistant answers with a proposal card. Nothing is saved until he presses Confirm.
4. Actions the assistant can do after Confirm (round 1):
   - Create a delivery permit.
   - Approve one signed delivery permit.
   - Make the invoice for delivered goods.
   - Record a customer payment.
   - Pay one supplier bill, or several ticked bills from the grouped card.
   - Send an e-mail (reminder) — already exists.
5. A record of who did each action, e.g. "Ahmed via assistant", on the same history the screens already write.
6. For big or unusual jobs the card offers "Open the full page" with the details already filled in, instead of doing it in chat.

## Non-goals (round 1)

- Reports and e-invoice help — round 2 (owner decision).
- Microphone / voice. Spending limits. (Owner said no.)
- Any change to roles, logins, permissions rules, database structure or old financial records.

## Anti-goals (would be a failure even if it works)

- The assistant saves anything without the accountant pressing Confirm.
- The assistant sends e-invoices to the tax authority (ETA). Sending stays manual on the e-invoice page.
- The assistant deletes anything, or changes users, roles or settings.
- A chat action does something the same person could not do on the normal screen (no back door around permissions).
- Cards pile up into a long wall (that is why grouping and the cap of 3 exist).
- Approving several signed permits at once without looking.

## What exists today (recon)

- The CEO chat (`app/api/ai/ceo-chat/route.ts`, tools in `lib/ai/ceo-tools.ts`) already works this way: the AI
  looks things up and only *proposes* cards; `app/api/ai/ceo-chat/confirm/route.ts` saves a card when Confirm is
  pressed, by calling the same server routes the screens use, as the same user. Kinds today: note, purchase order,
  quotation, e-mail, quotation/PO decision, payment (customer **and** supplier, receipt photo required), PO advance.
- `/api/ai` is open to CEO and admin only (`lib/auth/permissions.ts` line 114). The accountant can already use
  `/api/delivery-permits` (create, and `PUT` action `APPROVE` for signed permits), the customer and supplier
  payment routes, and `accounts-receivable/create-from-dps` (invoice from delivered permits, using `lib/invoicing.ts`).
- The accountant's waiting counts already exist (`app/api/pending-counts`, `lib/notifications/waiting.ts`).

## Approaches considered

a) **Widen the CEO chat to the accountant.** Least new code, but the CEO chat sees profit and top-level tools;
   splitting one chat by role inside the same file makes mistakes easy and touches a working feature.
b) **A separate accountant assistant route** that reuses the CEO chat's engine pieces (tool loop, card format,
   confirm-by-calling-the-real-route pattern) with its own small tool list. Clean limits, more files.
c) **No AI for the morning cards.** Cards come from plain database lists (like the waiting counts);
   the AI is used only when he types in the ask box.

**Chosen: (b) + (c) together** (technical call, D8). The morning cards are plain database lists — cheap, fast,
always right, and they work even if the AI is down. The ask box uses a separate accountant assistant that shares
the CEO chat's engine but has only accountant tools. Every Confirm goes through the same server route the normal
screen uses, as the logged-in accountant, so every existing check (permissions, duplicate-payment guard,
stock checks, numbering) still applies.

## Design

### Screen
- New page for the accountant (his landing page after login; others keep theirs). Option B layout: greeting,
  three money pills (cash box, customers overdue, supplier bills this week), ask box with "try" chips, chat thread,
  "Ready for you" with a progress line, Later list, Done today list, "Open the full menu" link.
- Arabic default, English switch remembered per user on this device; RTL in Arabic; numbers as on the rest of the app.
- Works on laptop first; usable on a phone.

### Cards (no AI)
- One new read-only route returns the card list for the accountant, built from the same queries as the waiting counts.
- Grouping rules: one card per kind. Supplier bills: late or due today are pre-ticked; others folded. Single cards
  sorted by urgency; show 3, then "show N more".
- "Later" hides a card until tomorrow on this device (no database change). Done items show in "Done today".

### Assistant (AI, ask box only)
- New route under `/api/ai/accountant-chat` plus its own confirm route, opened to the accountant (and CEO/admin)
  in `permissions.ts` — this adds a permissions line for a new route only; no existing rule changes.
- Look-up tools: find customer, supplier, sales order, delivery permit, open bills, what a customer owes.
  No profit figures.
- Proposal kinds: `delivery_permit_create`, `permit_approve` (one permit per card), `invoice_from_delivery`,
  `payment` (customer or supplier, reusing the existing rules), `supplier_bills_batch` (several ticked bills,
  saved one by one; the card reports which ones saved if one fails), `email`.
- Each confirm calls the existing route as the same user, exactly like the CEO chat confirm does.
- Payments still need the receipt photo, as today.

### Record of who did it
- Each saved action carries the label "via assistant" in the place the screens already keep history/notes,
  so reports show e.g. "Ahmed via assistant". No new table.

### Safety
- Never-list enforced in the assistant's tools: no delete, no users/roles/settings, no ETA submission.
- Card checks on Confirm: the document must not have changed since the card was made; otherwise "ask again".

## Left to the builder
- Exact queries for each card, reuse of waiting-list code, component split, tests.
- Where "via assistant" is written for each action (follow each route's existing note/history field).
- How "Open the full page" passes the filled-in details (query string or saved draft — whichever the target page already supports).

## Owner decisions (2026-12-11)
- Supplier payments are made by cheque, InstaPay, bank transfer or cash (owner, 2026-12-11). InstaPay is added to
  `AP_PAYMENT_METHODS` (code only: the live database has no limit on supplier payment methods). The card pre-selects
  the method last used for that supplier, else bank transfer; the accountant can change it. Receipt photo still required.
  The system keeps no cash-box balance, so the top pill shows "collected today" instead of a cash-box figure.
- "Make the invoice" uses the existing invoice-from-delivered-permits route (`accounts-receivable/create-from-dps`).
