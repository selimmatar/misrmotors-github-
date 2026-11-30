# Job Orders Phase A2a (needed parts → pricing → job quotation → customer answer → stock reserve) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a confirmed slip says parts are needed, the maintenance manager prices them on the job page (stock cost or a bought price, a margin, labour), makes a job quotation in the existing quotation module, records the customer's answer, and on approval the stock parts are held for the job.

**Architecture:** New job-owned tables (`job_order_quotes`, `job_order_quote_lines`, `job_order_reservations`) plus channel-neutral functions in `lib/job-orders/pricing.ts` and `lib/job-orders/quote-actions.ts`, called from new routes under `app/api/job-orders/[id]/`. The customer-facing document is a normal `sales_quotations` row (PDF, e-mail and edit screens reused) that is linked to the job and kept out of the sales-order approval path. Reserved stock joins the existing derived hold in `lib/stock-hold.ts` as a third source, so every availability check sees it.

**Tech Stack:** Next.js 16 route handlers, Supabase (service key, RLS on, no policies), TypeScript, node:test with `lib/__tests__/fake-db.ts` + `route-harness.ts`.

**Spec:** `docs/superpowers/specs/2026-11-23-job-orders-attendance-bonus-design.md` §12.1 steps 6–7 and the reserve part of 9–10, §12.2. Plan A1: `docs/superpowers/plans/2026-11-29-job-orders-phase-a1.md` (decision D6 is the base for Task 3).

## Phase A2 split
- **A2a (this plan):** pricing, job quotation, customer answer, reserve; release on close/cancel; 3-day no-answer reminder.
- **A2b (outline only):** «خدته»/«مش موجود»/«رجعت» stock take and return with manager confirm (stock down at `inventory.unit_cost`, `inventory_transactions`, «مش موجود» flags the stock count), إذن صرف ES-0001 (accountant screen, multi-job, A5 print, return rest / company owes), purchase slips (worker photo «ورقة شراء», read check, real vs quoted price, transport rows never on the customer quotation), purchase-slip booklet print MH-P-0001, job cost & profit panel, "cannot close while an ES is open" added to `closeJob`, cancel-after-buying (parts into stock or supplier return).

## Global Constraints
- Branch `claude/job-orders-a2`; merged only after owner approval and a green suite (`bash lib/__tests__/run-tests.sh`, `npx tsc --noEmit` with no new errors in touched files, `npx next build`).
- **The area is LIVE.** SQL `scripts/sql/2026-11-30-job-orders-a2a.sql` (header `-- WRITTEN, NOT APPLIED.`) is applied with owner approval BEFORE the merge. In addition every A2a read treats a missing table (Postgres `42P01` or PostgREST `PGRST205`) as "no rows", so the order page never breaks if the order is wrong (Task 1 test).
- Additive SQL only: new tables; no existing non-job table altered. RLS on, no policies.
- Who: CEO, admin, `maintenance` role (A1 D7). Workers and the public upload link never see prices, costs or profit (§12.2).
- Money: prices are before VAT; the quotation uses the module's usual VAT. Unit price = round2(unit cost × (1 + margin/100)). Margin buttons 25%, 15%, other (0–500); NOTHING pre-selected — the manager must choose each time (owner Q1). Labour (مصنعية) typed each time, ≥ 0, one line.
- Stock cost = `inventory.unit_cost` of the non-returned row with the most stock for that product (same row choice as `app/api/maintenance/reports/approve/route.ts`). Stock line quantities are whole numbers (`inventory.quantity` is integer).
- Statuses (text): `waiting_parts` (needs pricing) → `waiting_customer` (quotation sent) → `getting_parts` (approved). Refused → `quote_refused` («العميل رفض العرض»); the job stays open and the manager closes it with a reason (owner Q3 = b). A later confirmed visit sets status by its result as in A1.
- Every action writes `job_order_events` (who, when, what). Every new `t()` key in EN and AR. New suites in BOTH lists of `run-tests.sh`.
- D8: business doubts go to the owner; technical choices are ruled on and listed in "Decisions".

## Decisions (rulings; owner can overturn)
- R1 One open job quote per job at a time; "other price" re-opens it for editing (same quotation number, edited lines) instead of making a new one.
- R2 Office check: the office edits/checks the linked quotation in the existing quotation editor; the manager presses «إرسال للعميل» on the job page. Job quotations never go through "Approve quotations": `app/api/sales-quotations/approve` and `/reject` answer 409 «هذا عرض سعر أمر شغل؛ سجّل رد العميل من صفحة الأمر» for a linked quotation.
- R3 Readers of `sales_quotations` and how a job quotation is kept out:
  | reader | treatment |
  |---|---|
  | `lib/stock-hold.ts` `loadQuotationHolds` | excludes linked ids (the job reservation holds instead) |
  | `lib/notifications/waiting.ts` (both queries) | excludes linked ids |
  | `app/api/sales-quotations/approve`, `/reject` | 409 (R2) |
  | `app/api/sales-quotations/route.ts` GET | unchanged, but each row gets `job_number` when linked (tag «أمر شغل» in the list) |
  | `lib/email/document-email.ts`, `app/api/quotations/generate` (PDF) | unchanged — the manager may send the PDF |
  | `app/api/po-requests/route.ts`, `lib/po-requests/chain.ts` | unchanged — buying is A2b |
- R4 Quotation lines: stock part → `item_type "inventory"`, `product_id`, `unit_cost` = stock cost; bought part → `item_type "outsourced"`, no product, `unit_cost` = typed price; labour → `item_type "outsourced"`, `product_name "مصنعية"`, cost 0. Transport is never a line.
- R5 Creating a quotation is extracted from `app/api/sales-quotations/route.ts` POST into `lib/sales-quotations/create.ts` (`createSalesQuotation`), used by both the route and the job quote. The existing quotation suites must stay green unchanged.
- R6 Reservation = `job_order_reservations` rows in state `reserved`; they are a third hold source in `loadHoldSplit` (`jobs`), counted in `total`. `taken` (A2b) and `released` rows hold nothing. If stock is short at approval, the part is reserved for what is free and the rest is marked «يحتاج شراء» on the job page (no block).
- R7 Close/cancel (`closeJob`) releases the job's reserved rows.

## Owner questions (D8) — asked with this plan, answers recorded here before execution
- Q1 (2026-11-30): no default — the manager chooses the margin each time.
- Q2 (2026-11-30): bought parts must be traceable for audits — answer pending on the proposed audit trail (A2b only; does not block A2a).
- Q3 (2026-11-30): b — refused quote leaves the job open; the manager closes it with a reason.
- Q4 (2026-11-30): yes to the new tables (SQL still applied only after the owner's go before merge); yes, the accountant gets an إذن صرف screen (A2b).

## Review Focus
1. A job quotation must never become a sales order or delivery permit (stock and invoice doubled) — Task 3 test `approve refuses a job quotation`.
2. Stock held by a job must not also be held by its quotation (double hold) — Task 4 test `job quotation holds nothing; reservation holds once`.
3. A reservation must stop holding once released/taken — Task 4 test `released and taken rows hold nothing`.
4. Area is live: page must load before the SQL is applied — Task 1 test `missing tables read as empty`.
5. Double-click on «موافق» must reserve once — Task 5 test `double approve reserves once` (claim-first update on `job_order_quotes.status`).

---

### Task 1: Tables, types, safe reads

**Files:** Create `scripts/sql/2026-11-30-job-orders-a2a.sql`, `lib/job-orders/a2-read.ts`; Modify `lib/job-orders/types.ts`; Test `lib/__tests__/job-orders-a2-sql.test.ts`.

**Interfaces — Produces:**
- Tables: `job_order_quotes(id bigserial pk, created_at, job_id bigint fk job_orders on delete restrict, quotation_id int unique fk sales_quotations on delete restrict, margin_pct numeric not null, labour numeric not null default 0, status text not null check in ('draft','sent','approved','refused','other_price'), sent_at, answered_at, answered_by int, created_by int)`; unique partial index one non-final quote per job (`status in ('draft','sent','other_price')`).
- `job_order_quote_lines(id, quote_id fk cascade, part_id bigint null fk job_order_parts, kind text check in ('stock','buy','labour'), product_id int null, name text not null, quantity numeric not null check > 0, unit_cost numeric not null check >= 0, unit_price numeric not null check >= 0)`.
- `job_order_reservations(id, created_at, job_id fk restrict, quote_line_id fk, product_id int not null, quantity int not null check > 0, state text check in ('reserved','taken','released'), changed_at, changed_by int)`; index (state, product_id).
- `readOptional<T>(q: PromiseLike<{data,error}>): Promise<T[]>` in `a2-read.ts`: missing table → `[]`; other errors throw.
- Types `JobQuote`, `JobQuoteLine`, `Reservation`, `QuoteStatus`, `LineKind` in `types.ts`.

- [ ] Test `sql file is additive, has RLS on every new table and the not-applied header` (reads the file: no `alter table` on a non-`job_order_` table, no `drop`, `enable row level security` × 3).
- [ ] Test `missing tables read as empty`: FakeDb `failCode: "PGRST205"` → `[]`; `failCode: "XX000"` → throws.
- [ ] Run, see FAIL; write SQL, types, `readOptional`; run, PASS; commit.

### Task 2: Pricing (pure + stock lookup)

**Files:** Create `lib/job-orders/pricing.ts`; Test `lib/__tests__/job-orders-pricing.test.ts`.

**Interfaces — Produces:**
- `MARGIN_CHOICES = [25, 15] as const` (no default; `marginPct` is required).
- `unitPrice(cost: number, marginPct: number): number` — round2.
- `buildQuoteLines(input: { marginPct: number; labour: number; parts: { partId: number|null; kind: "stock"|"buy"; productId: number|null; name: string; quantity: number; unitCost: number }[] }): { ok: true; lines: QuoteLineDraft[]; net: number } | Fail` — validates margin 0–500, labour ≥ 0, stock lines need productId and whole quantity, buy lines need unitCost > 0; adds the labour line when labour > 0; `net` = Σ qty × unitPrice + labour.
- `neededPartsForPricing(db, jobId): Promise<{ partId; name; quantity; productId|null }[]>` — needed parts of the job's latest confirmed visit (A1 ordering: visit_date, arrived_at, id).
- `stockFor(db, productIds: number[]): Promise<Map<number, { available: number; unitCost: number; inventoryId: number }>>` — `available` from `loadAvailability`, cost from the row with most stock.

- [ ] Tests: `missing margin is refused`, `25% on 100 is 125.00`, `rounds to 2 places (33.333 → 41.67 at 25%)`, `labour becomes one مصنعية line`, `stock quantity 1.5 is refused`, `buy line without price is refused`, `margin 600 refused`, `needed parts come from the latest visit only`, `stock cost is the unit_cost of the fullest non-returned row`.
- [ ] FAIL → implement → PASS → commit.

### Task 3: Create job quotation + keep it out of the sales path

**Files:** Create `lib/sales-quotations/create.ts`, `lib/job-orders/quote-actions.ts`, `app/api/job-orders/[id]/quote/route.ts`; Modify `app/api/sales-quotations/route.ts` (POST uses `createSalesQuotation`; GET adds `job_number`), `app/api/sales-quotations/approve/route.ts`, `app/api/sales-quotations/reject/route.ts`, `lib/stock-hold.ts` (`loadQuotationHolds` excludes linked ids), `lib/notifications/waiting.ts`; Test `lib/__tests__/job-orders-quote.test.ts`.

**Interfaces:**
- Consumes: `buildQuoteLines`, `readOptional`, `gate`, `insertWithNumber`.
- Produces: `createSalesQuotation(db, input: { customerId; customerName; items; notes?; createdBy }): Promise<{ ok: true; id: number; number: string } | Fail>`; `jobQuotationIds(db): Promise<Set<number>>`; `makeJobQuote(db, actor, jobId, input: { marginPct; labour; parts }): Promise<{ ok: true; quote: JobQuote } | Fail>` (status `draft`, job stays `waiting_parts`); `editJobQuote(db, actor, quoteId, input)` (only `draft`/`other_price`; rewrites both line tables); `sendJobQuote(db, actor, quoteId)` (`draft`/`other_price` → `sent`, job → `waiting_customer`, `sent_at`).
- Routes: `POST /api/job-orders/[id]/quote` (make), `PATCH` (edit), `POST /api/job-orders/[id]/quote/send`. All `gate` first; roles ceo/admin/maintenance.

- [ ] Tests: `make quote writes a sales quotation with inventory, outsourced and مصنعية lines and links it`, `transport never appears on the quotation` (no line kind other than the three), `second open quote for the same job is 409`, `approve refuses a job quotation` (409, no sales order row), `reject refuses a job quotation`, `waiting notifications skip job quotations`, `quotation list tags job quotations with the job number`, `closed job cannot get a quote`.
- [ ] Existing suites touching quotations stay green unchanged (run the whole runner).
- [ ] FAIL → implement → PASS → commit.

### Task 4: Job holds in the stock hold

**Files:** Modify `lib/stock-hold.ts`; Test `lib/__tests__/job-orders-holds.test.ts`.

**Interfaces — Produces:** `loadJobHolds(db): Promise<Map<number, number>>` (Σ quantity of `reserved` rows per product, via `readOptional`); `loadHoldSplit` returns `{ orders, quotations, jobs, total }` with `jobs` added into `total`.

- [ ] Tests: `job quotation holds nothing; reservation holds once`, `released and taken rows hold nothing`, `availability = on-hand − orders − quotations − jobs, never below 0`, `missing reservations table holds nothing`.
- [ ] The existing `stock-hold` suite passes unchanged.
- [ ] FAIL → implement → PASS → commit.

### Task 5: Customer answer, reserve, release, reminder

**Files:** Modify `lib/job-orders/quote-actions.ts`, `lib/job-orders/actions.ts` (`closeJob` releases), `lib/job-orders/` attention function; Create `app/api/job-orders/[id]/quote/answer/route.ts`; Test `lib/__tests__/job-orders-answer.test.ts`.

**Interfaces — Produces:** `answerJobQuote(db, actor, quoteId, answer: "approved"|"refused"|"other_price", note?: string)`:
- claim-first `update ... where status = 'sent'`;
- approved → for each stock line reserve `min(quantity, available)`; the short rest is returned as `toBuy: { name; quantity }[]`; job → `getting_parts`;
- other_price → quote `other_price`, job → `waiting_parts`;
- refused → quote `refused`, job → `quote_refused` (stays open; `closeJob` closes it with a reason).
- `needsAttention` adds «عرض سعر بلا رد منذ 3 أيام» for quotes `sent` with `sent_at` older than 3 days.

- [ ] Tests: `approve reserves the stock lines and moves the job to getting_parts`, `short stock reserves what is free and lists the rest to buy`, `double approve reserves once`, `other price reopens the quote for editing`, `answer on a draft quote is 409`, `refused leaves the job open as quote_refused`, `closing the job releases its reservations`, `quote sent 4 days ago appears in needs attention; 2 days ago does not`.
- [ ] FAIL → implement → PASS → commit.

### Task 6: Order page panel «قطع الغيار وعرض السعر»

**Files:** Create `components/job-orders/parts-quote-panel.tsx`; Modify `components/job-orders/order-page.tsx`, `lib/i18n-context.tsx`, `app/api/job-orders/lookups/route.ts` (`kind=products&q=`: id, name, available, stock cost — ceo/admin/maintenance only); Test `lib/__tests__/job-orders-quote-ui.test.ts`.

What the manager sees: needed parts from the slip; for each, pick a stock product (shows «المتاح» and «تكلفة المخزن») or type «سعر الشراء»; margin buttons 25% / 15% / «نسبة أخرى»; «المصنعية»; live total before VAT; «إنشاء عرض السعر» → link «افتح عرض السعر» (existing editor) → «إرسال للعميل» → buttons «موافق» / «رفض» / «سعر آخر»; after approval a list «محجوز من المخزن» and «يحتاج شراء».

- [ ] Source tests: panel uses `t()` keys present in EN and AR; product lookup refused for a role outside ceo/admin/maintenance; worker-facing files import nothing from `pricing.ts`.
- [ ] `i18n-coverage` and `a11y-scan` suites pass.
- [ ] FAIL → implement → PASS; `npx next build`; commit.

### Final
- Whole-branch review (most capable model), one fix pass, owner approval of SQL + merge, SQL applied, then merge.
