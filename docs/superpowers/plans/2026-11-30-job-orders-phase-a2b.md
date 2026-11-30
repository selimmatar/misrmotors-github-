# Job Orders Phase A2b — Worker Cash, Purchase Records, Stock Take, Job Cost — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every piastre spent on a job is on a numbered record that the manager confirmed: the cash given to the worker (إذن صرف ES-0001), what the worker bought (PUR-2026-0001, with the receipt photo), what the worker took from stock («خدته») or brought back («رجعت»), and what was left over — and the manager sees the job's real cost and profit.

**Architecture:** New lib files under `lib/job-orders/` (advances, purchases, stock-moves, job-cost), each with routes under `app/api/job-orders/...`. The accountant's إذن صرف screen sits under `app/api/job-orders/advances` with its own gate (ceo/admin/accountant). Nothing is ever deleted: a wrong record is marked «مصحّح» and points to the record that replaces it. Stock only moves when the manager confirms, through the same `takeFromRow` / `inventory_transactions` path the maintenance approve route uses.

**Tech Stack:** Next.js 16 routes, Supabase, Vercel Blob (receipt photos), node:test with `lib/__tests__/fake-db.ts` and `route-harness.ts`.

**Spec:** `docs/superpowers/specs/2026-11-23-job-orders-attendance-bonus-design.md` §12.1 steps 8–10, §12.2, §12.4, §12.5. Owner decisions 2026-11-30: numbered records for audits (manager confirms each purchase; numbered إذن صرف from the accountant; leftover returned and recorded; nothing deleted, corrections only; printable per-job cost report); the accountant gets a screen.

## Global Constraints

- SQL goes in `scripts/sql/2026-11-30-job-orders-a2b.sql`, header "WRITTEN, NOT APPLIED." Applied to live only after the owner says go. Every new table has RLS on (no policies; service-role only, like A2a).
- No existing table, column, constraint, role or RLS policy is changed. `job_order_reservations.state` keeps its three values.
- Numbers: إذن صرف `ES-0001` (4 digits, one running series, no year); purchase record `PUR-YYYY-NNNN`. Optional printed booklet number `MH-P-NNNN` stored as typed. Built with `insertWithNumber` + `highestSerial` (`lib/doc-number.ts`).
- No row in any A2b table is ever deleted by app code. Corrections: the old row's state becomes `corrected` and the new row has `corrects_id` = old id.
- Who: the manager actions (confirm purchase, confirm stock move, cost panel, cost report) use the existing `gate` (`jobOrdersAccess`: ceo/admin always; maintenance when live). إذن صرف actions use a new `advancesAccess`: ceo/admin always; accountant when `job_orders_live`. Workers (the `/m/` link pages) never see a price, a cost or a profit: no worker file may import from `job-cost`, `advances` or `purchases`.
- Transport is never on anything the customer sees (quotation, invoice). It is only in purchase records, the cost panel and the cost report.
- Printed forms: formal Arabic, A5, company logo, same HTML print style as `lib/job-orders/slip-print-html.ts`.
- Every user-facing string has EN and AR keys in `lib/i18n-context.tsx`; the AR is formal.
- Lib files use relative imports; routes may use `@/`. New suites are added to both lists in `lib/__tests__/run-tests.sh`. New tables get PK/UNIQUE entries in FakeDb.
- Every state change writes a `job_order_events` row via `logEvent` (who, when, what).

## Review Focus

1. **Double confirm.** Two managers press «تأكيد» on the same stock take at once → stock goes down once. (Guard the update on `state = 'to_check'`; test in Task 4.)
2. **Not enough stock at confirm time.** The reserved row was sold meanwhile → confirm refuses with a clear Arabic message, nothing moves, the move stays `to_check`. (Task 4.)
3. **Purchase on a closed or cancelled job / a job not on the advance.** Refused with 409; a purchase paid from an ES must name a job that ES covers. (Task 3.)
4. **Money that does not add up.** Advance 1000, confirmed purchases 1150 → the screen says «الشركة مدينة للفني بـ 150», not a negative leftover; recording a return larger than the leftover is refused. (Task 5.)
5. **Correcting a confirmed purchase.** The old one stops counting in cost and advance balance the moment the correction is saved; the correction starts `to_check` and counts only once confirmed. (Task 3 and Task 6.)

---

### Task 1: SQL, types and FakeDb

**Files:**
- Create: `scripts/sql/2026-11-30-job-orders-a2b.sql`
- Modify: `lib/job-orders/types.ts`, `lib/__tests__/fake-db.ts` (PK/UNIQUE), `lib/__tests__/run-tests.sh`
- Test: `lib/__tests__/job-orders-a2b-sql.test.ts`

**Interfaces — Produces (tables, all `id bigint generated always as identity primary key`, `created_at timestamptz default now()`):**
- `job_order_advances`: `es_number varchar(50) unique not null`, `worker_id integer not null`, `amount numeric(12,2) not null check (amount > 0)`, `reason text not null check (reason in ('parts','transport','other'))`, `note text`, `made_by integer not null`, `state text not null default 'open' check (state in ('open','settled'))`, `settled_by integer`, `settled_at timestamptz`.
- `job_order_advance_jobs`: `advance_id bigint not null references job_order_advances(id)`, `job_id bigint not null references job_orders(id)`, `unique (advance_id, job_id)`.
- `job_order_advance_payments`: `advance_id bigint not null references ...`, `kind text not null check (kind in ('worker_returned','company_paid'))`, `amount numeric(12,2) not null check (amount > 0)`, `note text`, `made_by integer not null`.
- `job_order_purchases`: `pur_number varchar(50) unique not null`, `booklet_number varchar(50)`, `job_id bigint not null references job_orders(id)`, `worker_id integer not null`, `advance_id bigint references job_order_advances(id)`, `paid_by text not null check (paid_by in ('advance','transfer','company'))`, `shop text`, `bought_on date not null`, `receipt_path text`, `state text not null default 'to_check' check (state in ('to_check','confirmed','corrected'))`, `confirmed_by integer`, `confirmed_at timestamptz`, `corrects_id bigint references job_order_purchases(id)`, `made_by integer not null`, `note text`.
- `job_order_purchase_lines`: `purchase_id bigint not null references ...`, `kind text not null check (kind in ('part','transport'))`, `name text not null`, `quantity numeric(12,2) not null check (quantity > 0)`, `unit_price numeric(12,2) not null check (unit_price >= 0)`, `part_id bigint references job_order_parts(id)`, `product_id integer`, `put_in_stock_at timestamptz`, `put_in_stock_by integer`.
- `job_order_stock_moves`: `job_id bigint not null references job_orders(id)`, `reservation_id bigint references job_order_reservations(id)`, `product_id integer not null`, `quantity integer not null check (quantity > 0)`, `kind text not null check (kind in ('take','return','missing'))`, `state text not null default 'to_check' check (state in ('to_check','confirmed','refused'))`, `inventory_id integer`, `unit_cost numeric(12,2)`, `said_by integer not null`, `confirmed_by integer`, `confirmed_at timestamptz`, `count_checked_by integer`, `count_checked_at timestamptz`.
- Indexes on every `job_id`, `advance_id`, `purchase_id`, and `(state)` of purchases and stock moves. RLS enabled on all six.
- Types in `types.ts`: `Advance`, `AdvanceJob`, `AdvancePayment`, `Purchase`, `PurchaseLine`, `StockMove` (name: `JobStockMove`, to avoid the `dp-stock` `StockMove`) matching the columns.

- [ ] **Step 1: Write the failing test** — `job-orders-a2b-sql.test.ts`: the file exists; its header contains `WRITTEN, NOT APPLIED.`; it creates each of the six tables; each table has `enable row level security`; it contains no `drop `, no `delete from`, no `alter table public.job_order_reservations`, no `alter table public.inventory`; every `check (state in` list matches the values above.
- [ ] **Step 2: Run** `bash lib/__tests__/run-tests.sh job-orders-a2b-sql` → FAIL (file missing).
- [ ] **Step 3: Write the SQL file, the types, FakeDb PK/UNIQUE entries (`es_number`, `pur_number`, `(advance_id, job_id)`), and add the suite to both lists in run-tests.sh.**
- [ ] **Step 4: Run** the suite → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): A2b tables written (not applied)`.

### Task 2: إذن صرف — the accountant's cash advance

**Files:**
- Create: `lib/job-orders/advances.ts`, `lib/job-orders/advance-access.ts`, `lib/job-orders/advance-print-html.ts`, `app/api/job-orders/advances/route.ts` (GET list, POST make), `app/api/job-orders/advances/[id]/route.ts` (GET one), `app/api/job-orders/advances/[id]/print/route.ts`, `components/job-orders/advances-screen.tsx`
- Modify: `lib/job-orders/numbers.ts`, `lib/auth/permissions.ts` (rule before `/api/job-orders`), `components/layout/nav-config.ts` (accountant section), `lib/auth/role-nav.ts` if the module id needs it, `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-advances.test.ts`

**Interfaces:**
- Produces: `esNumber(serial: number): string` → `ES-0001`; `nextEsNumber(db): Promise<string>`.
- Produces: `advancesAccess(request, db, mode: "read" | "write"): Promise<{ ok: true; actor: Actor } | Response>` — ceo/admin always; accountant when live; maintenance when live and `mode === "read"` (the manager may look); everyone else 403 when live, 404 when dark.
- Produces: `makeAdvance(db, actor, input: { workerId: number; jobIds: number[]; amount: number; reason: "parts"|"transport"|"other"; note?: string }): Promise<{ ok: true; advance: Advance } | Fail>` — refuses (400) no job / amount ≤ 0 / bad reason; refuses (409) a job that is closed or cancelled, or a job the worker is not assigned to (`job_order_assignments`). Inserts the advance with `insertWithNumber`, then one `job_order_advance_jobs` row per job, then `logEvent` on each job (`action: "advance_made"`, details `{ es_number, amount }`).
- Produces: `advanceBalance(db, advanceId): Promise<{ amount; spent; returned; companyPaid; left; owedToWorker }>` — `spent` = sum of lines of **confirmed** purchases with `advance_id` = this one and `paid_by = 'advance'`; `left = max(0, amount − spent − returned + companyPaid)`; `owedToWorker = max(0, spent − amount − companyPaid + returned)`.
- Produces: `listAdvances(db, { state?: "open"|"settled" })` → rows with worker name, job numbers and `advanceBalance`.
- Permission rule: `rule("/api/job-orders/advances", ACCOUNTANT_AND_JOBS, ACCOUNTANT)` where read = `["accountant", "maintenance"]` (the manager may look) and write = `["accountant"]` (plus top). It must sit **before** `rule("/api/job-orders", JOBS, JOBS)`.

- [ ] **Step 1: Write the failing tests:**
  - `esNumber(1) === "ES-0001"`, `esNumber(42) === "ES-0042"`; `nextEsNumber` after `ES-0007` gives `ES-0008`.
  - `makeAdvance` for worker 3 on jobs 5 and 6 (both assigned, open) → `es_number "ES-0001"`, two link rows, two events.
  - refuses: job 7 closed (409), job 8 not assigned to worker 3 (409), amount 0 (400), reason "food" (400).
  - route POST: accountant 200, maintenance 403, sales-rep 403; dark (`job_orders_live` false) accountant 404, ceo 200.
  - permissions: the `/api/job-orders/advances` rule exists and comes before `/api/job-orders`.
  - print HTML for ES-0001 contains `إذن صرف`, `ES-0001`, the amount, the job numbers, the worker's name, a signature line `توقيع المستلم`, and `@page { size: A5`.
  - every `t("...")` in `advances-screen.tsx` has EN and AR keys.
- [ ] **Step 2: Run** `bash lib/__tests__/run-tests.sh job-orders-advances` → FAIL.
- [ ] **Step 3: Implement** the lib, access, print, routes, screen (pick worker → tick their open jobs → amount → reason → «مراجعة» shows a summary → «تأكيد» → «اطبع»), nav entry, i18n keys.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): numbered إذن صرف made by the accountant, A5 print`.

### Task 3: Purchase records PUR-YYYY-NNNN with manager confirm and corrections

**Files:**
- Create: `lib/job-orders/purchases.ts`, `app/api/job-orders/[id]/purchases/route.ts` (GET list, POST make), `app/api/job-orders/purchases/[pid]/route.ts` (PATCH: confirm / correct), `app/api/job-orders/purchases/[pid]/receipt/route.ts` (POST upload, GET view), `app/api/job-orders/booklets/purchase/route.ts` (blank MH-P booklet page print), `components/job-orders/purchases-panel.tsx`
- Modify: `lib/job-orders/numbers.ts`, `components/job-orders/order-page.tsx`, `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-purchases.test.ts`

**Interfaces:**
- Produces: `purNumber(year, serial)` → `PUR-2026-0001`; `nextPurNumber(db, year)`.
- Produces: `makePurchase(db, actor, jobId, input: { workerId; advanceId?: number|null; paidBy: "advance"|"transfer"|"company"; shop?; boughtOn: string; bookletNumber?; note?; lines: { kind: "part"|"transport"; name; quantity; unitPrice; partId?: number|null }[] }): Promise<{ ok: true; purchase: Purchase } | Fail>`.
  - 400: no lines, quantity ≤ 0, unit price < 0, `paidBy = "advance"` without `advanceId`, bad date.
  - 409: job closed or cancelled; advance not `open`; advance does not cover this job; advance belongs to another worker.
  - State `to_check`; event `purchase_made`.
- Produces: `confirmPurchase(db, actor, purchaseId)` — update guarded `.eq("state","to_check")`; 409 if nothing updated; sets `confirmed_by/at`; event `purchase_confirmed`.
- Produces: `correctPurchase(db, actor, purchaseId, input: same as makePurchase input minus workerId)` — only a `to_check` or `confirmed` row; inserts the new row (`corrects_id` = old id, same job and worker, state `to_check`), then marks the old `corrected` (guarded on its state read); if marking fails, the new row's state is set `corrected` too, so it never double counts; event `purchase_corrected` with both numbers. There is no delete function and no DELETE route.
- Receipt: `checkUpload` + `put()` (`access: "public"`, path `job-orders/receipts/<pur_number>-<time>.<ext>`), saved to `receipt_path`; GET streams it like `slips/[id]/photo`.
- Panel (manager only): list with number, shop, total, state; «تأكيد» on `to_check`; «تصحيح» opens the same form pre-filled; receipt thumbnail; booklet number field.

- [ ] **Step 1: Write the failing tests:** number format; make with 2 part lines + 1 transport line → `PUR-2026-0001`, `to_check`; every refusal above; confirm twice → second 409; correct a confirmed one → old `corrected`, new `to_check` with `corrects_id`; the module exports no function whose name contains `delete`/`remove`; route roles (maintenance 200, accountant 403 on POST/PATCH); receipt POST refuses a `.exe`; worker files import nothing from `purchases`.
- [ ] **Step 2: Run** `bash lib/__tests__/run-tests.sh job-orders-purchases` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): numbered purchase records with receipt, manager confirm, corrections`.

### Task 4: Stock take «خدته», «رجعت», «مش موجود» with manager confirm

**Files:**
- Create: `lib/job-orders/stock-moves.ts`, `app/api/job-orders/[id]/stock-moves/route.ts` (GET, POST say), `app/api/job-orders/stock-moves/[mid]/route.ts` (PATCH confirm / refuse / count-checked), `components/job-orders/stock-moves-panel.tsx`
- Modify: `components/job-orders/order-page.tsx`, `lib/job-orders/actions.ts` (`needsAttention`), `components/modules/job-orders-module.tsx` (attention list), `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-stock-moves.test.ts`

**Interfaces:**
- Consumes: `takeFromRow(db, inventoryId, quantity)` and `undoMoves(db, moves)` from `lib/dp-stock.ts`.
- Produces: `sayStockMove(db, actor, jobId, input: { reservationId: number; kind: "take"|"return"|"missing"; quantity: number }): Promise<{ ok: true; move: JobStockMove } | Fail>`.
  - `take`/`missing`: the reservation must be this job's and `reserved`; quantity ≤ reserved quantity.
  - `return`: there must be a confirmed `take` on this job for the product with at least that quantity not yet returned.
  - One open (`to_check`) move per reservation at a time (409 otherwise).
- Produces: `confirmStockMove(db, actor, moveId)`:
  - `take`: pick the fullest `inventory` row of the product (as the maintenance approve route does), `takeFromRow`; if short → 409 «الكمية في المخزن لا تكفي» and nothing changes. Then guarded update of the move (`state` `to_check` → `confirmed`, `inventory_id`, `unit_cost` = that row's `unit_cost`); if that update finds nothing, `undoMoves` the take and return 409. Then reservation → `taken`. Then one `inventory_transactions` row: `transaction_type "adjustment"`, `quantity_change` = −qty, before/after from `takeFromRow`, `reference_type "JOB_ORDER"`, `reference_id` = job id, `reference_number` = job number, `notes` = `خدته — <job number>`.
  - `return`: add back to the same `inventory_id` as the take (via `undoMoves`), `inventory_transactions` with `quantity_change` = +qty and `notes` `رجعت — <job number>`, `unit_cost` = the take's.
  - `missing`: no stock change; reservation → `released`; the move stays visible in «يحتاج انتباه» as «راجع عدّ المخزن» until `markCountChecked(db, actor, moveId)`.
- Produces: `refuseStockMove(db, actor, moveId, reason)` → `refused`, reservation untouched.
- Events: `stock_take_said`, `stock_take_confirmed`, `stock_return_confirmed`, `stock_missing_confirmed`, `stock_move_refused`.
- Ruling to carry: in A2b the manager (or the office for the worker) presses «خدته / رجعت / مش موجود» on the order page; the worker's own WhatsApp button is Phase B.
- `releaseJobReservations` already only touches `reserved` rows, so `taken` rows survive a close; the test below pins that.

- [ ] **Step 1: Write the failing tests:**
  - take 3 of a 3-reserved row, confirm → inventory 10→7, one transaction row with −3 and `reference_type "JOB_ORDER"`, reservation `taken`, move `confirmed` with `unit_cost` 100.
  - **(Review Focus 1)** confirm called twice in parallel (`Promise.all`) → inventory 10→7 once, one transaction row.
  - **(Review Focus 2)** inventory set to 1 before confirm → 409, inventory still 1, move still `to_check`, reservation still `reserved`.
  - return 1 after a confirmed take → inventory +1, transaction +1; return 4 after take 3 → 400.
  - missing → reservation `released`, no transaction, shows in `needsAttention` until count-checked.
  - closing the job after a confirmed take leaves the `taken` reservation as `taken`.
  - roles: maintenance 200; accountant 403.
- [ ] **Step 2: Run** `bash lib/__tests__/run-tests.sh job-orders-stock-moves` → FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): stock take, return and not-found with manager confirm`.

### Task 5: Settling the advance

**Files:**
- Modify: `lib/job-orders/advances.ts`, `app/api/job-orders/advances/[id]/route.ts` (PATCH: record payment / settle), `components/job-orders/advances-screen.tsx`, `lib/i18n-context.tsx`
- Test: add to `lib/__tests__/job-orders-advances.test.ts`

**Interfaces:**
- Produces: `recordAdvancePayment(db, actor, advanceId, input: { kind: "worker_returned"|"company_paid"; amount: number; note? })` — 409 when the advance is settled; `worker_returned` > `left` → 400 «المبلغ أكبر من المتبقي مع الفني»; `company_paid` > `owedToWorker` → 400. Event on each linked job.
- Produces: `settleAdvance(db, actor, advanceId)` — 409 unless `left === 0 && owedToWorker === 0` and no purchase on this advance is `to_check`; guarded `open` → `settled`.
- Screen: each open ES shows amount, spent, left («متبقي مع الفني») or owed («الشركة مدينة للفني»), with «استلام الباقي», «صرف للفني», «تسوية».

- [ ] **Step 1: Write the failing tests:** **(Review Focus 4)** advance 1000 with confirmed purchases 1150 → `left 0`, `owedToWorker 150`; company_paid 150 → owed 0 → settle OK. Advance 1000, spent 700 → `left 300`; worker_returned 400 → 400; worker_returned 300 → settle OK. Settle refused while a purchase is `to_check`. **(Review Focus 5)** a confirmed 200 purchase corrected to 150 → `spent` drops to 0 until the correction is confirmed, then 150.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): settle the worker's advance, leftover returned or owed`.

### Task 6: Job cost and profit — panel and printable report

**Files:**
- Create: `lib/job-orders/job-cost.ts`, `lib/job-orders/cost-report-html.ts`, `app/api/job-orders/[id]/cost/route.ts` (GET), `app/api/job-orders/[id]/cost/print/route.ts`, `components/job-orders/job-cost-panel.tsx`
- Modify: `components/job-orders/order-page.tsx`, `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-job-cost.test.ts`

**Interfaces:**
- Produces: `jobCost(db, jobId): Promise<{ stockParts: { name; quantity; unitCost; total }[]; boughtParts: { purNumber; name; quantity; unitPrice; total }[]; transport: { purNumber; name; total }[]; cost: number; quoted: number | null; invoiced: number | null; profit: number | null; quotedProfit: number | null; warnings: string[] }>`.
  - stock parts = confirmed `take` moves minus confirmed `return` moves, at the move's `unit_cost`.
  - bought parts and transport = lines of `confirmed` purchases only (`to_check` and `corrected` never count).
  - `quoted` = the latest approved job quote's total (A2a); `invoiced` = null in A2b (jobs get their invoice link in A3; the field is there so A3 only fills it); `profit` = null until then; `quotedProfit = quoted − cost`.
  - warnings: `cost_above_quote` when `cost > quotedCost` of the approved quote (the manager sees the lower profit — the spec's «real price higher than quoted»); `unconfirmed_purchases` when any purchase is `to_check`; `open_advance` when an ES covering the job is open.
- Report print: A5, formal Arabic «تقرير تكلفة أمر الشغل», job number, customer, every line with its PUR/ES number, totals, profit; marked «للاستخدام الداخلي فقط».
- Ruling to carry: changing the customer's price after a higher real cost uses A2a's «سعر آخر» path; A2b only shows the warning.

- [ ] **Step 1: Write the failing tests:** a job with take 3×100, return 1, a confirmed purchase (valve 50 + transport 30), a `to_check` purchase 999, a corrected purchase 500, an approved quote total 600 → `cost = 2×100 + 50 + 30 = 280`, `quotedProfit 320`, warnings contains `unconfirmed_purchases`; route maintenance 200, accountant 403; print contains `للاستخدام الداخلي فقط` and the PUR number; quotation print and invoice files contain no `transport`/`نقل` from these tables (grep test on `app/api/quotations/generate`); worker files import nothing from `job-cost`.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(job-orders): job cost and profit panel and printable cost report`.

### Task 7: Closing and cancelling with money on the job

**Files:**
- Modify: `lib/job-orders/actions.ts` (`closeJob`), `lib/job-orders/purchases.ts` (put bought part into stock), `app/api/job-orders/purchases/[pid]/route.ts`, `components/job-orders/purchases-panel.tsx`, `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-close-money.test.ts`

**Interfaces:**
- `closeJob` (both `closed` and `cancelled`): before releasing reservations, refuse 409 when an `open` advance covers the job («لا يمكن إغلاق الأمر وعليه إذن صرف مفتوح: ES-0003») or a purchase on the job is `to_check` («راجع مشتريات الأمر أولاً»).
- Cancel after buying: `putLineInStock(db, actor, lineId)` — only a `part` line of a `confirmed` purchase on a `cancelled` job, with a product picked: adds the quantity to the fullest inventory row of that product (or refuses 409 if the product has no inventory row), writes `inventory_transactions` (`adjustment`, +qty, `reference_type "JOB_ORDER"`, notes `رجوع للمخزن بعد إلغاء — <job>`), sets `put_in_stock_at/by` (guarded on null). A part sent back to the supplier is recorded as a purchase correction with a negative-free note; no money logic beyond that in A2b.

- [ ] **Step 1: Write the failing tests:** close with open ES → 409 naming ES; close with `to_check` purchase → 409; settle then close → OK; put-in-stock twice → second 409; put-in-stock on an open job → 409; reservations untouched when close is refused.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, then the full suite `bash lib/__tests__/run-tests.sh` → all green; `npx next build` passes (restore `tsconfig.tsbuildinfo` and `next-env.d.ts` after).
- [ ] **Step 5: Commit** `feat(job-orders): no close while cash or purchases are open; bought parts back to stock on cancel`.

### Task 8: Installed parts on the quotation, and the customer's open job on a slip

Owner decisions (2026-11-30): parts marked «رُكِّبت» on the visit appear on the quotation as stock lines at stock price; the manager may add a margin or remove a part given free; they come out of stock through the manager's confirm. When a slip has no job number written, suggest that customer's open job from the slip's customer name; the manager still confirms.

**Files:**
- Modify: `lib/job-orders/pricing.ts` (`neededPartsForPricing` → also return installed parts), `lib/job-orders/quote-panel.ts`, `lib/job-orders/quote-actions.ts` (`answerJobQuote`), `components/job-orders/parts-quote-panel.tsx`, `app/api/job-orders/slips/route.ts`, `lib/i18n-context.tsx`
- Test: `lib/__tests__/job-orders-installed-parts.test.ts`

**Interfaces:**
- `neededPartsForPricing(db, jobId)` returns each part with `installed: boolean` (state `installed` → true, `needed` → false), both from the latest visit only; the order stays by id. Callers that need only needed parts filter on `installed === false`.
- An installed part is priced as a `stock` line at the stock cost (from `stockFor`, never typed) with the quote's margin, like any stock line; the panel lets the manager set its margin to 0 or leave it off the quote (free part). An installed part with no product: the manager picks the product in the panel, the same way as a needed stock part; without a product it cannot go on the quote as stock (existing 400 message).
- `answerJobQuote(... "approved")`: for each stock line that came from an installed part, after its reservation is made, create a `take` stock move in `to_check` through `sayStockMove` (same function the worker route uses; actor = the manager) for the reserved quantity, so the manager's existing confirm in the stock-moves panel takes it out of stock. Never confirm automatically. An installed part left off the quote gets no reservation and no move (the manager handles a free part through the stock-moves panel if it came from stock).
- Slips route: when `read_data.job_number` is empty and `read_data.customer_name` is set, suggest the open job (status not closed/cancelled) whose customer name matches after trimming and ignoring case and Arabic letter variants (أ/إ/آ→ا, ة→ه, ى→ي). Suggest only when exactly one open job matches; otherwise `suggestedJob: null`. Mark it `suggestedBy: "customer"` (vs `"number"`) so the screen shows «مقترح من اسم العميل».

- [ ] **Step 1: Write the failing tests:** latest visit with needed A and installed B → both returned, B `installed: true`; quote with installed B at margin 15 → stock line at cost×1.15; approve → B reserved and one `to_check` take move for B's quantity, stock unchanged until confirmStockMove, then reduced; installed part removed from the quote → no reservation, no move; worker files import nothing new; slip without job number and customer «شركة الأمل» with one open job for «شركه الامل» → suggested with `suggestedBy "customer"`; two open jobs → null; only a closed job → null; slip with a job number → unchanged behaviour.
- [ ] **Step 2: Run** → FAIL. **Step 3: Implement.** **Step 4: Run** → PASS, then the full suite → all green; `npx next build` passes.
- [ ] **Step 5: Commit** `feat(job-orders): installed parts on the quotation at stock price; suggest the customer's open job on a slip`.
