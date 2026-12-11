# Accountant Home Screen (Round 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give the accountant an "assistant first" home screen: grouped job cards from the database, and a typed assistant that proposes actions saved only on Confirm.

**Architecture:** Cards come from one read-only route (`/api/accountant-home/cards`) built from plain queries (no AI). The ask box uses a new `/api/ai/accountant-chat` route that shares the CEO chat's engine (extracted to `lib/ai/chat-engine.ts`) with an accountant-only tool list; its confirm route checks the accountant's permission for the target route with `ruleFor`/`allows`, then calls that existing route as the same user (the CEO chat confirm pattern).

**Tech Stack:** Next.js (app router), TypeScript, Supabase (supabase-js), node:test via `bash lib/__tests__/run-tests.sh` (runs every suite; its argument is a repeat count, not a name — read the named suite's lines in the output) with `FakeDb` and `route-harness`.

**Spec:** `docs/superpowers/specs/2026-12-11-accountant-home-design.md`

## Global Constraints

- No database structure, RLS, role or login change. No migration. No change to existing permission rules; only new `rule(...)` lines for new routes.
- Nothing is saved without Confirm. The assistant never deletes, never touches users/roles/settings, never submits to ETA.
- Every confirm checks `allows(ruleFor(path), method, roles)` for the route it is about to call, using the request's `x-mm-roles`; refuses with 403 "You do not have access to this" otherwise.
- Signed permits are approved one per card. No "approve all".
- Supplier payment methods: `AP_PAYMENT_METHODS` = cash, cheque, bank_transfer, instapay (Task 0 adds instapay). Receipt photo required (same `isReceiptUrl` rule as the CEO chat).
- Each saved action writes a `workflow_events` NOTE `"Done from the accountant assistant"` with `metadata: { source: "accountant-chat" }` (the `markFromChat` pattern).
- Card cap: `SHOW = 3` single cards, then "show N more". Supplier bills pre-ticked when `due_date <= today (Cairo)`.
- Arabic default, English switch stored in `localStorage` key `mm-acct-home-lang` (wrapped in try/catch); `dir="rtl"` in Arabic.
- The CEO chat must behave exactly as before (its existing tests stay green unchanged).
- No profit figures in accountant tools (`seesProfit: false`).

## Review Focus

1. A card made earlier whose document changed (bill part-paid, permit already approved by someone else) → confirm refuses with "ask again", never double-saves. Test in Task 4.
2. A user without the accountant/CEO/admin role calling the accountant confirm directly → 403, nothing saved. Test in Task 4.
3. Batch supplier payment where bill 2 of 3 fails → bills 1 saved, 2 reported failed, 3 still tried; the answer lists each. Test in Task 4.
4. No AI key set → the home screen and its cards still load; only the ask box shows the "not set up" message. Test in Task 2.
5. A permit proposal for more than the order still has open → refused by the existing permit route's quantity cap; the card shows its error. Test in Task 4.

---

### Task 0: InstaPay as a supplier payment method

**Files:** Modify `lib/ap-payments.ts:26` (add `"instapay"`), the supplier payment form in `components/modules/accounts-payable*` (new option "InstaPay / إنستاباي"), `components/modules/finance-reports-module.tsx:79` (label), the i18n key `payment.instapay` in `lib/i18n-context.tsx`. Test: add to the existing AP payments test file.

- [ ] **Step 1:** Failing tests `ap payment accepts instapay` and `ap payment still refuses an unknown method`.
- [ ] **Step 2:** Run `bash lib/__tests__/run-tests.sh` → the new test FAILS.
- [ ] **Step 3:** Implement. **Step 4:** Run → PASS. **Step 5:** Commit `feat: InstaPay for supplier payments`.

### Task 1: Extract the chat engine and confirm helpers (no behaviour change)

**Files:**
- Create: `lib/ai/chat-engine.ts`, `lib/ai/confirm-helpers.ts`
- Modify: `app/api/ai/ceo-chat/route.ts`, `app/api/ai/ceo-chat/confirm/route.ts`
- Test: `lib/__tests__/ceo-chat.test.ts` (unchanged, must stay green)

**Interfaces:**
- Produces (`chat-engine.ts`):
  - `type ChatTools = { claude: any[]; backup: any[]; run(name: string, args: unknown): Promise<{ result: unknown; proposal?: any }> }`
  - `parseHistory(messages: unknown): Msg[] | null` (null = last message not from the person)
  - `runChat(opts: { system: string; tools: ChatTools; history: Msg[]; label: string }): Promise<Response>` — the whole Claude-then-backup loop, error responses and `0:`/`p:` body now in `ceo-chat/route.ts`; `label` only for log lines.
- Produces (`confirm-helpers.ts`): `refuse, pos, sameUser, sameUserPut, answer, sameDoc, isReceiptUrl, sameMoney, CARD_KEY, cairoToday, PARTLY_SAVED`, and `markFromChat(db, entity, id, userId, note, source = "ceo-chat")`.

- [ ] **Step 1:** Run `bash lib/__tests__/run-tests.sh` and read the ceo-chat lines → PASS (baseline).
- [ ] **Step 2:** Move the code into the two new files; CEO routes import from them. No wording, status or limit changes.
- [ ] **Step 3:** Run `bash lib/__tests__/run-tests.sh` and read the ceo-chat lines → PASS, same count as Step 1. Run `npx tsc --noEmit -p .` → no new errors.
- [ ] **Step 4:** Commit `refactor: share the CEO chat engine and confirm helpers`.

### Task 2: Accountant cards route (no AI)

**Files:**
- Create: `lib/accountant-home/cards.ts`, `app/api/accountant-home/cards/route.ts`
- Modify: `lib/auth/permissions.ts` (add `rule("/api/accountant-home", ACCOUNTANT, ACCOUNTANT)`)
- Test: `lib/__tests__/accountant-home-cards.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type HomeCards = {
    money: { customersOverdue: number; supplierBillsThisWeek: number; collectedToday: number }
    permits: { permitId: number; number: string; customer: string; soNumber: string; signedAt: string | null }[]   // status SUBMITTED_SIGNED
    bills: { invoiceId: number; number: string; supplier: string; due: string; left: number; urgent: boolean; paidBefore: number }[]
    singles: { kind: "overdue_customer" | "invoice_ready"; key: string; urgency: number; data: any }[] // sorted urgency desc
  }
  loadHomeCards(db: Db, today: string): Promise<HomeCards>
  ```
  `GET /api/accountant-home/cards` → `HomeCards` (today = Cairo date).
- Rules: bills = `accounts_payable` with `amount - paid_amount > 0.005`, `due_date <= today + 30 days`, ordered by due date; `urgent = due_date <= today`. `overdue_customer` = customers with `accounts_receivable` balance > 0 and `due_date < today`, one card per customer, urgency = days late. `invoice_ready` = permits in `["DELIVERED","APPROVED"]` with no row in `invoice_delivery_permits`, one card per sales order, urgency 1.

- [ ] **Step 1: Write failing tests** `cards: bills due today or late are urgent, later ones not`, `cards: fully paid bills are left out`, `cards: one overdue card per customer, most late first`, `cards: permits already on an invoice are not invoice_ready`, `cards: only SUBMITTED_SIGNED permits wait for approval`, `cards route works with no AI key set` (unset `CLAUDE_API_KEY`/backup env, GET → 200).
- [ ] **Step 2:** Run `bash lib/__tests__/run-tests.sh` and read the accountant-home-cards lines → FAIL (module missing).
- [ ] **Step 3:** Implement `loadHomeCards` and the GET route.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: accountant home cards from the database`.

### Task 3: Accountant assistant tools and chat route

**Files:**
- Create: `lib/ai/accountant-tools.ts`, `app/api/ai/accountant-chat/route.ts`
- Modify: `lib/auth/permissions.ts` (add `rule("/api/ai/accountant-chat", ACCOUNTANT, ACCOUNTANT)` before the `/api/ai` line so it wins; CEO/admin pass `allows` as everywhere)
- Test: `lib/__tests__/accountant-chat.test.ts`

**Interfaces:**
- Consumes: `runChat`, `ChatTools` (Task 1); `LOOKUP_TOOLS`, `PROPOSAL_TOOLS` from `lib/ai/ceo-tools.ts`.
- Produces: `accountantTools(): ChatTools`, and new proposal shapes:
  ```ts
  | { kind: "delivery_permit"; title: string; soId: number; soNumber: string; customerId: number; recipientName: string; recipientPhone: string; deliveryAddress: string; items: { product_id: number | null; name: string; quantity: number; warehouse_id: number | null }[] }
  | { kind: "permit_approve"; title: string; permitId: number; number: string; customer: string }
  | { kind: "invoice_from_delivery"; title: string; soNumber: string; permitIds: number[]; permitNumbers: string[]; total: number }
  | { kind: "supplier_bills"; title: string; method: "cash" | "cheque" | "bank_transfer" | "instapay"; bills: { invoiceId: number; invoiceNumber: string; amount: number; paidBefore: number; key: string }[]; total: number }
  ```
- Tool list: lookups `find_sales_orders, payments_due, customer_balance, supplier_balance, stock_lookup` reused; new lookups `find_delivery_permits(number|so_number|customer)`, `signed_permits_waiting()`. Proposals reused: `propose_customer_payment, propose_supplier_payment, propose_email`; new `propose_delivery_permit(so_number)` (remaining un-permitted quantity per SO line, warehouse from the line's stock), `propose_permit_approve(number)` (only if status SUBMITTED_SIGNED), `propose_invoice_from_delivery(so_number)`, `propose_supplier_bills(invoice_numbers[], method)` (default method = the last `payment_method` used for that supplier in `ap_payments`/its payments table, else `bank_transfer`). No `sales_report`, `purchases_report`, profit, PO or quotation tools.
- System prompt: the CEO prompt's rules, addressed to the accountant, plus: "Answer in the language the person writes in. For a large or unusual job, say to open the full page."

- [ ] **Step 1: Write failing tests** `tools: no profit or report tools in the accountant list`, `propose_permit_approve refuses a permit not SUBMITTED_SIGNED`, `propose_delivery_permit proposes only quantity not yet on a permit`, `propose_invoice_from_delivery lists only permits not yet invoiced`, `propose_supplier_bills totals the left amounts and refuses a paid bill`, `chat route: a sales-rep is refused by the permission rules` (`allows(ruleFor("/api/ai/accountant-chat"), "POST", ["sales-rep"]) === false`).
- [ ] **Step 2:** Run `bash lib/__tests__/run-tests.sh` and read the accountant-chat lines → FAIL.
- [ ] **Step 3:** Implement tools and the route (`runChat` with `accountantTools()`, `label: "Accountant chat"`).
- [ ] **Step 4:** Run → PASS; run `ceo-chat` → PASS.
- [ ] **Step 5:** Commit `feat: accountant assistant tools and chat`.

### Task 4: Accountant confirm route

**Files:**
- Create: `app/api/ai/accountant-chat/confirm/route.ts`
- Test: `lib/__tests__/accountant-confirm.test.ts`

**Interfaces:**
- Consumes: helpers (Task 1), proposal shapes (Task 3).
- Produces: `POST /api/ai/accountant-chat/confirm` `{ proposal, receiptUrl? }` → `{ ok, message }` or `{ ok:false, error }`; for `supplier_bills` → `{ ok, results: { invoiceNumber, ok, message }[] }`.
- Per kind → existing route called as same user, after `allows(ruleFor(path), method, roles)`:
  - `delivery_permit` → `POST /api/delivery-permits` body `{ salesOrderId, customerId, recipientName, recipientPhone, deliveryAddress, items }` (item fields as the permit screen sends them).
  - `permit_approve` → reload permit, must still be `SUBMITTED_SIGNED` with the same number, then `PUT /api/delivery-permits` `{ permitId, action: "APPROVE" }`.
  - `invoice_from_delivery` → `POST /api/accounts-receivable/create-from-dps` `{ permit_ids }`.
  - `payment` and `email` → same checks and calls as the CEO confirm (move shared bodies into `confirm-helpers.ts` as `confirmPayment(request, db, p, receiptUrl)` and `confirmEmail(...)`; CEO confirm uses them too).
  - `supplier_bills` → for each bill, `confirmPayment` with `side: "supplier"`, the card's method and one receipt; continue after a failure.
- After each success, `markFromChat(..., "Done from the accountant assistant", "accountant-chat")`.

- [ ] **Step 1: Write failing tests** `confirm: sales-rep gets 403 and nothing is written`, `confirm permit_approve: already approved permit → 409 ask again`, `confirm payment: bill paid since the card → 409, no second payment`, `confirm supplier_bills: second bill fails, first and third saved, results list all three`, `confirm delivery_permit: over the order quantity → the permit route's error is shown, nothing saved`, `confirm writes the accountant-assistant note`.
- [ ] **Step 2:** Run `bash lib/__tests__/run-tests.sh` and read the accountant-confirm lines → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS; run `ceo-chat` → PASS.
- [ ] **Step 5:** Commit `feat: accountant assistant confirm`.

### Task 5: Home screen UI

**Files:**
- Create: `components/accountant-home/accountant-home.tsx`, `components/accountant-home/copy.ts` (ar/en text), `components/accountant-home/cards.tsx`, `components/accountant-home/ask-box.tsx`
- Modify: `components/dashboard/dashboard.tsx` (new module `"accountant-home"`; `initialModule` returns it when `mainRole === "accountant"`), `lib/auth/role-nav.ts` (menu item "Home / الرئيسية" for accountant, first)
- Test: `lib/__tests__/accountant-home-ui.test.ts` (pure helpers only)

**Interfaces:**
- Consumes: `GET /api/accountant-home/cards` (Task 2); chat + confirm routes (Tasks 3–4); `ProposalCard` from `components/ceo-chat/proposal-card.tsx` extended with the four new kinds (or a sibling `accountant-proposal-card.tsx` if the file would pass ~400 lines).
- Produces pure helpers in `copy.ts`: `billsWord(n, lang)`, `visibleSingles(singles, showAll): { shown; hidden }` (cap 3), `pretick(bills): Set<number>` (urgent ones).
- Layout per mockup Option B: greeting, money pills, ask box + try chips, chat thread, "Ready for you" with progress, permits card (each with "See signed paper" via `/api/delivery-permits/files` and its own Approve → `permit_approve` confirm), bills card (ticked rows, folded "show N more", method picker, receipt upload, pay button), single cards, Later (localStorage key `mm-acct-home-later-<date>`), Done today, "Open the full menu".
- "Open the full page" buttons navigate to the existing module (`delivery-permits`, `accounts-payable`, `accountant`) with the SO / invoice number passed the way that module already accepts a search; if a module takes none, open it plain.

- [ ] **Step 1: Write failing tests** `billsWord: Arabic 1, 2, 3-10, 11+ forms`, `visibleSingles caps at 3`, `pretick ticks only urgent bills`.
- [ ] **Step 2:** Run `bash lib/__tests__/run-tests.sh` and read the accountant-home-ui lines → FAIL.
- [ ] **Step 3:** Implement helpers and components.
- [ ] **Step 4:** Run → PASS. Run `npx tsc --noEmit -p .` and `npm run lint` → no new errors. Run `npm run build` → succeeds.
- [ ] **Step 5:** Look at it: run the dev server with a test login of role accountant, screenshot Arabic and English at 1200x800 and a phone size; no console errors.
- [ ] **Step 6:** Commit `feat: accountant home screen`.

### Task 6: Whole suite and hand-off

- [ ] Run `bash lib/__tests__/run-tests.sh` → all PASS.
- [ ] Push branch `claude/accountant-home`; no merge to main without the owner's "go".
