# Job Orders Phase A1 (job order, slip upload, read check, order page) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The office/manager opens maintenance job orders on the website, workers send job-slip photos through their existing upload link, the system reads them, the manager checks the reading against the photo and confirms, and the order page shows the whole history.

**Architecture:** A new, separate "Job orders / أوامر الشغل" area with new tables only. Every action (open job, assign, accept, confirm reading) is a channel-neutral function in `lib/job-orders/actions.ts`; Phase A calls it from website routes, Phase B (WhatsApp) will add a second caller without changing the function. Slip photos reuse the worker upload link and the existing photo reader (`lib/photo-reader` via `readPhoto`).

**Tech Stack:** Next.js 16 App Router route handlers, Supabase (service key, RLS on, no policies), TypeScript, node:test with `lib/__tests__/fake-db.ts` + `route-harness.ts`.

**Spec:** `docs/superpowers/specs/2026-11-23-job-orders-attendance-bonus-design.md` — sections 5, 10, 11 and 12 (12 supersedes 11, 11 supersedes 5.1–5.3 where they differ).

## Phase A plans (this is plan 1 of 3)
- **A1 (this plan):** tables, job orders, visits, slip upload + reading + manager check, order page, permissions/nav, job-slip print file.
- **A2 (next plan, outline only):** needed parts → pricing (stock lookup, margin, labour), job quotation in the existing quotation module (with the guards in "Decisions" D6), customer answer, stock reserve / «خدته» take / manager confirm / «رجعت», purchase slips → job costs, transport, إذن صرف (ES) with multi-job settlement and its A5 print.
- **A3 (outline only):** invoice ↔ job links (many-to-many, per-job amounts, Partly invoiced / Invoiced / manual complete), reminders list on the website, close rules (no open ES, fully invoiced), purchase-slip print file, morning summary as a website list.

## Global Constraints
- Branch `claude/job-orders-design` only; merged only after owner approval. Live site must not change behaviour before the owner turns the area on.
- Database: new tables only (additive SQL, RLS on, no policies, service key). No existing table altered. SQL goes in `scripts/sql/2026-11-29-job-orders-a1.sql` with the header `-- WRITTEN, NOT APPLIED.`; applying it is an owner-approved step after the plan, not a task step.
- Area visible to CEO/admin only while setting `job_orders_live` (company_settings key) is not `"true"` (spec 10.8).
- Up to 4 workers per visit (12.1 step 2). One slip per visit; every worker named on the slip gets the visit (12.1 step 4).
- Nothing on a slip counts until the manager confirms the reading (12.1 step 5). Unsure read fields are flagged.
- Workers never see prices or profit; the public upload-link endpoints never return prices, costs or profit (12.2).
- Zones: `near` قريب / `medium` متوسط / `far` بعيد / `outside_cairo` خارج القاهرة (5.4); remembered per customer site (11).
- Statuses (5.1 + 12): `open`, `assigned`, `visited`, `waiting_parts`, `fixed`, `closed`, `cancelled`. (A2 adds `pricing`, `waiting_customer`, `getting_parts`; A3 adds `partly_invoiced`, `invoiced`.) Stored as text, so later plans add values without SQL changes.
- Every edit is written to `job_order_events` with who, when, what (12.1 step 13).
- Arabic first for anything printed or seen by workers; every new `t()` key in both EN and AR in `lib/i18n-context.tsx` (the `i18n-coverage` suite fails otherwise).
- New test suites are added to BOTH lists in `lib/__tests__/run-tests.sh` (the `files` array and the `for suite in` list). New dashboard modules are added to the `dashboard.tsx` union/switch and to `lib/__tests__/a11y-scan.ts`.
- Commits end with the two attribution lines from the session; no model names in commits.

## Phase A stand-ins (no WhatsApp yet) — who does each 12.1 tap, and where
| 12.1 step | Phase B (WhatsApp) | Phase A (this plan) | lib function |
|---|---|---|---|
| 1 Request | customer message opens the job | office/manager clicks "New job order" on the website | `openJob` |
| 2 Assign | manager taps workers + day | manager/office ticks 1–4 workers + date on the order page | `assignWorkers` |
| 3 Accept | worker taps «تمام» / «مش هقدر» | manager marks each worker accepted / can't (with reason) on the order page | `answerAssignment` |
| 4 Slip photo | worker sends photo on WhatsApp | worker sends photo on his upload link, choosing «ورقة شغل» | `receiveSlipPhoto` |
| 5 Read check صح/غلط | manager taps on WhatsApp | manager/office sees photo beside the reading on "Slips to check", corrects, presses Confirm | `confirmVisit` |
| reminders | WhatsApp messages | a "Needs attention" list on the job orders screen (unassigned > 1 hour; slips waiting) | `needsAttention` |

## Decisions made in this plan (rulings; owner can overturn)
- D1 Job number shape follows the repo's `PREFIX-YEAR-serial` parser (`highestSerial` in `lib/doc-number.ts`): `JOB-2026-0118`, serial 4 digits, restarting each year. Inserted with `insertWithNumber` (retry on unique clash).
- D2 Slip numbers (MH-0123) are printed booklet numbers, read from the photo, stored on the visit as `slip_number` (unique). They are not generated by the system in A1; the print file in Task 8 prints a number range the office chooses.
- D3 A slip is attached to a job only by the manager's confirmation: the reading's job number is a SUGGESTION. If the read job number does not exist, or is closed/cancelled, the slip stays "unmatched" and the confirm screen requires the manager to pick the job.
- D4 Workers on a visit must be HR employees (`hr_employees`); an unmatched name blocks confirmation until a person is picked (spec 10.6).
- D5 The worker upload page gets a choice: «فاتورة» (default, unchanged behaviour) / «ورقة شغل». The slip photo is stored in `job_order_slip_drafts`, never in `maintenance_photo_drafts`, so the MINV flow is untouched.
- D6 (for A2, recorded now) A job quotation lives in `sales_quotations` and is linked in a new `job_order_quotations` table. Guards needed in A2: job quotations are excluded from `computeQuotationHolds` (the job reservation already holds the stock) and refused by `app/api/sales-quotations/approve` (no sales order / delivery permit, so stock and invoice are not doubled). Money is compared before VAT (prices are before VAT and 14% is added per line, `lib/vat-lines.ts`): job profit = invoiced net − cost; "fully invoiced" = linked invoice net ≥ quotation net.
- D7 DECIDED by the owner (2026-11-29): the job orders area is for CEO, admin and the `maintenance` role (the maintenance manager's login; nobody has it yet). The accountant does NOT see it in A1 (the accountant's إذن صرف screen comes in A2).
- D8 Owner instruction: any doubt about business logic while building is asked to the owner, not ruled on. Only technical choices are ruled on.

## Review Focus
1. A slip whose read job number belongs to another (or closed) job must not attach silently — Task 4 test `confirm refuses a slip without a chosen job` and `read job number is only a suggestion`.
2. The same slip number sent twice (re-photo) must not create two visits — Task 4 test `same slip number twice keeps one visit`.
3. Public upload endpoints must not leak prices/profit or other workers' jobs — Task 5 test `slip upload answer has no job details`.
4. Double-click on Confirm must save the visit once — Task 4 test `double confirm saves once` (claim-first: update ... where status = 'to_check').
5. A worker removed from a job after accepting must not be counted on the visit unless named on the slip — Task 4 test `visit workers come from the confirmed slip`.

---

### Task 1: Tables (SQL file) and types

**Files:**
- Create: `scripts/sql/2026-11-29-job-orders-a1.sql`
- Create: `lib/job-orders/types.ts`
- Test: `lib/__tests__/job-orders-sql.test.ts`

**Interfaces:**
- Produces: tables `customer_sites`, `job_orders`, `job_order_assignments`, `job_order_slip_drafts`, `job_order_visits`, `job_order_visit_workers`, `job_order_parts`, `job_order_events`; TS types `JobStatus`, `Zone`, `JobOrder`, `Assignment`, `SlipDraft`, `SlipRead`, `Visit`, `VisitWorker`, `JobPart`, `JobEvent`; constants `JOB_STATUSES`, `ZONES`, `MAX_VISIT_WORKERS = 4`.

Columns (all tables: `id bigint generated always as identity primary key`, `created_at timestamptz default now()`):
- `customer_sites`: `customer_id bigint not null references customers(customer_id)`, `name text not null`, `address text`, `zone text check (zone in ('near','medium','far','outside_cairo'))`, `contact text`.
- `job_orders`: `job_number varchar(50) unique not null`, `customer_id bigint not null`, `site_id bigint references customer_sites(id)`, `machine text`, `problem text`, `status text not null default 'open'`, `sales_order_id bigint` (optional link), `repeat_of bigint references job_orders(id)`, `job_type text`, `created_by uuid`, `updated_at timestamptz`.
- `job_order_assignments`: `job_id`, `employee_id bigint not null`, `visit_date date`, `answer text check (answer in ('pending','accepted','declined')) default 'pending'`, `decline_reason text`, `assigned_by uuid`; unique (`job_id`,`employee_id`,`visit_date`).
- `job_order_slip_drafts`: `link_id bigint not null references maintenance_upload_links(id)`, `photo_path text not null`, `photo_type text`, `read_status text default 'pending'`, `read_data jsonb`, `status text default 'to_check' check (status in ('to_check','confirmed','rejected'))`, `job_id bigint references job_orders(id)`, `reject_reason text`.
- `job_order_visits`: `job_id not null`, `draft_id bigint unique references job_order_slip_drafts(id)`, `slip_number varchar(50) unique`, `visit_date date`, `arrived_at time`, `finished_at time`, `zone text`, `found text`, `work_done text`, `result text check (result in ('fixed','needs_parts','another_visit'))`, `customer_signed_name text`, `confirmed_by uuid`.
- `job_order_visit_workers`: `visit_id not null`, `employee_id not null`; unique (`visit_id`,`employee_id`).
- `job_order_parts`: `job_id not null`, `visit_id`, `name text not null`, `quantity numeric not null check (quantity > 0)`, `state text check (state in ('needed','installed'))`, `product_id bigint` (filled in A2).
- `job_order_events`: `job_id not null`, `actor uuid`, `actor_name text`, `action text not null`, `details jsonb`.
Every table: `alter table ... enable row level security;`, no policies.

- [ ] **Step 1: Write the failing test** `lib/__tests__/job-orders-sql.test.ts`
```ts
test("A1 SQL is additive and every new table has RLS", () => {
  const sql = read("scripts/sql/2026-11-29-job-orders-a1.sql")
  assert.match(sql, /^-- WRITTEN, NOT APPLIED\./)
  for (const t of ["customer_sites","job_orders","job_order_assignments","job_order_slip_drafts","job_order_visits","job_order_visit_workers","job_order_parts","job_order_events"]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${t} \\(`))
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`))
  }
  assert.doesNotMatch(sql, /\bdrop\b|\btruncate\b|\bdelete from\b/i)
  assert.doesNotMatch(sql, /alter table public\.(?!(customer_sites|job_order\w*|job_orders)\b)/i) // no existing table altered
  assert.doesNotMatch(sql, /create policy/i)
})
test("types list the spec's statuses and zones", () => {
  assert.deepEqual(ZONES, ["near","medium","far","outside_cairo"])
  assert.deepEqual(JOB_STATUSES, ["open","assigned","visited","waiting_parts","fixed","closed","cancelled"])
  assert.equal(MAX_VISIT_WORKERS, 4)
})
```
- [ ] **Step 2:** Add `job-orders-sql` to both lists in `run-tests.sh`; run `lib/__tests__/run-tests.sh 2>&1 | grep job-orders-sql`. Expected: FAIL (file missing).
- [ ] **Step 3:** Write the SQL file and `lib/job-orders/types.ts` as specified above.
- [ ] **Step 4:** Run again. Expected: `job-orders-sql: # tests 2 # pass 2 # fail 0`.
- [ ] **Step 5:** Commit `Job orders A1: tables (written, not applied) and types`.

### Task 2: Numbers, status rules and the event log

**Files:**
- Create: `lib/job-orders/numbers.ts`, `lib/job-orders/status.ts`, `lib/job-orders/events.ts`
- Test: `lib/__tests__/job-orders-core.test.ts`

**Interfaces:**
- Consumes: `highestSerial`, `insertWithNumber` from `lib/doc-number.ts`.
- Produces:
  - `jobNumber(year: number, serial: number): string` → `JOB-2026-0118`
  - `nextJobNumber(db, year: number): Promise<string>` (highest existing + 1)
  - `statusAfterVisit(current: JobStatus, result: Visit["result"]): JobStatus` — `fixed` → `fixed`; `needs_parts` → `waiting_parts`; `another_visit` → `visited`; never moves a `closed`/`cancelled` job (returns current).
  - `canAssign(status: JobStatus): boolean` — true for `open`,`assigned`,`visited`,`waiting_parts`.
  - `logEvent(db, e: { jobId: number; actor: { id: string|null; name: string }; action: string; details?: object }): Promise<void>` — never throws; logs `console.error` on failure.

- [ ] **Step 1: Failing tests**
```ts
test("job numbers", () => { assert.equal(jobNumber(2026, 118), "JOB-2026-0118"); assert.equal(jobNumber(2026, 12345), "JOB-2026-12345") })
test("next job number restarts each year", async () => {
  const db = new FakeDb({ job_orders: [{ id: 1, job_number: "JOB-2026-0007" }, { id: 2, job_number: "JOB-2025-0099" }] })
  assert.equal(await nextJobNumber(db, 2026), "JOB-2026-0008"); assert.equal(await nextJobNumber(db, 2027), "JOB-2027-0001")
})
test("status after a visit", () => {
  assert.equal(statusAfterVisit("assigned","fixed"), "fixed")
  assert.equal(statusAfterVisit("assigned","needs_parts"), "waiting_parts")
  assert.equal(statusAfterVisit("waiting_parts","another_visit"), "visited")
  assert.equal(statusAfterVisit("cancelled","fixed"), "cancelled")
})
test("logEvent never throws", async () => { const db = new FakeDb({}); await logEvent(db, { jobId: 1, actor: { id: null, name: "x" }, action: "a" }) })
```
- [ ] **Step 2:** Add suite to both lists; run; Expected FAIL (module not found).
- [ ] **Step 3:** Implement the three files with the signatures above.
- [ ] **Step 4:** Run; Expected `job-orders-core: ... # fail 0`.
- [ ] **Step 5:** Commit.

### Task 3: Actions — open, assign, answer

**Files:**
- Create: `lib/job-orders/actions.ts`
- Test: `lib/__tests__/job-orders-actions.test.ts`

**Interfaces:**
- Consumes: Task 2 functions.
- Produces (all return `{ ok: true, ... } | { ok: false, error: string, status: number }`, Arabic+English error text via existing `readApiError` keys pattern):
  - `openJob(db, actor, input: { customerId: number; siteId?: number|null; site?: { name: string; address?: string; zone?: Zone }; machine?: string; problem?: string; salesOrderId?: number|null }) → { ok: true, job: JobOrder }` — creates the site when `site` is given; sets `repeat_of` when the same customer + same machine (case/space-insensitive) had a job closed as `fixed`/`closed` within `job_repeat_days` setting (default 30, spec 5.1); logs `opened`.
  - `assignWorkers(db, actor, jobId, input: { employeeIds: number[]; visitDate: string }) → { ok: true, assignments }` — 1..4 distinct ids (`MAX_VISIT_WORKERS`), all must exist in `hr_employees`, job must pass `canAssign`; status `open` → `assigned`; logs `assigned`.
  - `answerAssignment(db, actor, assignmentId, answer: "accepted"|"declined", reason?: string)` — declined requires a reason; logs.
  - `needsAttention(db, now: Date) → { unassigned: JobOrder[]; slipsToCheck: number; declined: Assignment[] }` — unassigned = status `open` and created more than 60 minutes before `now` (12.1 step 2).

- [ ] **Step 1: Failing tests** (FakeDb with `hr_employees`, `customers`, `company_settings`):
  - `open job creates the site and a JOB number` — asserts `job.job_number === "JOB-2026-0001"`, one `customer_sites` row with the zone, one `opened` event.
  - `repeat within 30 days is flagged` — previous job same customer, machine `" Compressor  #2"` vs `"compressor #2"`, status `closed`, updated 10 days ago → `repeat_of` = previous id; 40 days ago → null.
  - `assign takes 1 to 4 known workers` — 5 ids → `{ ok:false, status:400 }`; unknown id → 400; cancelled job → 409; ok case sets status `assigned`.
  - `declining needs a reason` — no reason → 400.
  - `needs attention lists jobs unassigned for over an hour` — created 61 min ago listed, 59 min not.
- [ ] **Step 2:** Add suite; run; Expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; Expected pass.
- [ ] **Step 5:** Commit.

### Task 4: Slip reading and the manager's check (confirm)

**Files:**
- Create: `lib/job-orders/slip-read.ts`, add `receiveSlipPhoto`, `confirmVisit`, `rejectSlip` to `lib/job-orders/actions.ts`
- Test: `lib/__tests__/job-orders-slips.test.ts`

**Interfaces:**
- Consumes: `readPhoto` (same import as `lib/maintenance-photos.ts`), `PhotoRequest` type, Task 2/3.
- Produces:
  - `slipReadRequest(image: string, mediaType: string): PhotoRequest` — tag `"[job-slip]"`, claudeMs `100_000`; system/text instruct to copy the Arabic job slip exactly, never invent, leave unreadable fields empty, and return `unsure: string[]` naming fields it is not sure of. `jsonShape`: `{"slipNumber":"MH-0123","jobNumber":"JOB-2026-0118","date":"30/11","customerName":"...","branch":"...","machine":"...","workers":["محمود","أحمد"],"zone":"medium","arrived":"09:10","finished":"13:15","found":"...","workDone":"...","parts":[{"name":"...","quantity":"1","state":"needed"}],"result":"needs_parts","customerSignedName":"...","unsure":["arrived"]}`.
  - `normalizeSlipRead(raw: unknown): SlipRead` — trims; `quantity` → number ≥1 (default 1); `zone` only from `ZONES` else `null`; `result` only from the three values else `null`; times `HH:MM` 24h else `null`; `workers` max 4 non-empty strings; `slipNumber`/`jobNumber` uppercased with spaces removed.
  - `readSlipDraft(db, draftId, base64, mediaType): Promise<void>` — same shape as `readDraftPhoto`, writes `job_order_slip_drafts.read_data/read_status`.
  - `receiveSlipPhoto(db, link: { id: number }, photo: { path: string; type: string }) → { ok: true, draftId }`.
  - `confirmVisit(db, actor, draftId, input: { jobId: number; slipNumber: string; visitDate: string; arrived: string|null; finished: string|null; zone: Zone|null; found: string; workDone: string; result: "fixed"|"needs_parts"|"another_visit"; workerIds: number[]; parts: { name: string; quantity: number; state: "needed"|"installed" }[] }) → { ok: true, visit }` — claim first: `update job_order_slip_drafts set status='confirmed', job_id=... where id=draftId and status='to_check'`; 0 rows → 409 `already checked`. Then insert visit (unique `slip_number`; clash → undo the claim, 409 `slip number already on JOB-…`), visit workers (1..4 known employees), parts; job status via `statusAfterVisit`; remembers `zone` on the job's site when the site has none; logs `visit_confirmed` with the reading and what the manager changed (diff of read vs confirmed fields).
  - `rejectSlip(db, actor, draftId, reason: string)` — reason required (max 300, `MAX_REJECT_REASON`).

- [ ] **Step 1: Failing tests**
  - `normalize keeps only allowed values` — zone `"بعيد"` → null, result `"x"` → null, time `"9:10"` → `"09:10"`, 6 workers → 4, quantity `"٢"` → 2 (Arabic digits, reuse `handNumber`).
  - `read job number is only a suggestion` — draft read_data jobNumber of job B; confirm with `jobId` of job A attaches to A.
  - `confirm refuses a slip without a chosen job` — `jobId` missing/unknown → 400; job `cancelled` → 409.
  - `double confirm saves once` — two concurrent `confirmVisit` calls (FakeDb jitter on) → one visit, one ok, one 409.
  - `same slip number twice keeps one visit` — second draft with slip `MH-0123` → 409, its draft back to `to_check`.
  - `visit workers come from the confirmed slip` — assignment had 3 workers, confirm names 2 → 2 visit_workers rows.
  - `confirm moves the job and remembers the zone` — result `needs_parts` → job `waiting_parts`; site zone filled; event has `changed: ["arrived"]` when the manager corrected arrival.
  - `unknown worker blocks confirm` — workerId not in `hr_employees` → 400.
- [ ] **Step 2:** Add suite; run; Expected FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run; Expected pass (run the suite 5 times: `lib/__tests__/run-tests.sh 5 2>&1 | grep job-orders-slips` — all `fail 0`).
- [ ] **Step 5:** Commit.

### Task 5: Upload link — «ورقة شغل» choice

**Files:**
- Modify: `app/api/worker-upload/[secret]/route.ts` (accept form field `kind` = `"invoice"` (default) | `"job-slip"`)
- Modify: `components/worker-upload/worker-upload-screen.tsx` (two big buttons before the camera: «فاتورة» / «ورقة شغل»; default «فاتورة»)
- Test: `lib/__tests__/job-orders-upload.test.ts`

**Interfaces:**
- Consumes: `receiveSlipPhoto`, `readSlipDraft` (Task 4).
- Produces: `kind=job-slip` stores the photo under blob path prefix `job-slips/` and answers exactly `{ ok: true }` (same as today); reading runs in `after()`. Same daily limit (`DAILY_PHOTO_LIMIT` counts both kinds), same size/type checks. While `job_orders_live` ≠ `"true"` the `job-slip` kind answers 404 `inactive` and the screen does not show the choice (GET of the link page returns `jobSlips: boolean`).

- [ ] **Step 1: Failing tests**
  - `no kind still makes an invoice draft` — existing behaviour: a `maintenance_photo_drafts` row, no `job_order_slip_drafts` row.
  - `job-slip kind makes a slip draft when live` — setting `"true"` → one `job_order_slip_drafts` row, zero `maintenance_photo_drafts`.
  - `job-slip refused while not live` — setting missing → 404, no rows.
  - `slip upload answer has no job details` — response JSON keys are exactly `["ok"]`.
  - `daily limit counts both kinds` — 40 existing drafts across both tables → 429 (same code as today).
- [ ] **Step 2:** Add suite; run; Expected FAIL.
- [ ] **Step 3:** Implement; keep the existing invoice path byte-for-byte except reading `kind`.
- [ ] **Step 4:** Run the new suite AND `worker-sent-list maintenance-quick-invoice` suites; Expected all `fail 0`.
- [ ] **Step 5:** Commit.

### Task 6: Job order routes

**Files:**
- Create: `app/api/job-orders/route.ts` (GET list with filters `status`, `q`; POST → `openJob`)
- Create: `app/api/job-orders/[id]/route.ts` (GET order page data; PATCH machine/problem/site/job_type/sales_order_id with event log)
- Create: `app/api/job-orders/[id]/assign/route.ts` (POST → `assignWorkers`), `app/api/job-orders/assignments/[id]/route.ts` (PATCH → `answerAssignment`)
- Create: `app/api/job-orders/slips/route.ts` (GET drafts `to_check` with photo URL + reading + suggested job), `app/api/job-orders/slips/[id]/route.ts` (POST confirm / DELETE reject), `app/api/job-orders/slips/[id]/photo/route.ts` (same pattern as `app/api/maintenance/photo-drafts/[id]/photo/route.ts`)
- Create: `app/api/job-orders/attention/route.ts` (GET `needsAttention`)
- Create: `lib/job-orders/order-page.ts` — `orderPage(db, jobId) → { job, site, customer, assignments, visits (with workers, parts, slip photo id), events (newest first), timeline: { status: JobStatus; at: string }[] }`
- Test: `lib/__tests__/job-orders-routes.test.ts`

**Interfaces:**
- Consumes: Tasks 3–4. Actor id from `actorUserId` (`lib/auth/actor.ts`), as `app/api/maintenance/photo-drafts/[id]/route.ts` does.
- Produces: the JSON shapes above, used by Task 7.

- [ ] **Step 1: Failing tests** (via `call()` from route-harness): `POST /api/job-orders` creates a job (201); `GET /api/job-orders/[id]` returns events newest first and the timeline; `PATCH` logs an `edited` event with before/after; slip confirm route returns 409 on the second call; every route returns 404 for an unknown id and 400 for a non-numeric id (`lib/parse-id.ts`).
- [ ] **Step 2–4:** Add suite; fail; implement; pass.
- [ ] **Step 5:** Commit.

### Task 7: Permissions, setting, nav and screens (D7: CEO, admin, maintenance)

`JOBS = ["maintenance"]` (CEO/admin always pass). While not live, only CEO/admin get through.

**Files:**
- Modify: `lib/auth/permissions.ts` — `rule("/api/job-orders", JOBS, JOBS)` where `JOBS` follows the owner's answer; while not live the route handlers themselves return 404 for everyone except CEO/admin (check `job_orders_live` in one helper `jobOrdersAccess(db, roles)` in `lib/job-orders/access.ts`).
- Modify: `components/layout/nav-config.ts` — module `job-orders` (label `module.job-orders`, icon `ClipboardList`) for `ceo` and `admin`; for `maintenance` it is added next to the quick invoice and shown only when live. Owner (2026-11-29): maintenance gets its own menu like sales/purchasing — `job-orders`, `maintenance-workers`, `maintenance-quick-invoice` (job-order screens only when live); NOT customers, NOT inventory. First item for maintenance (and shown to CEO/admin inside the job-orders module header): a small maintenance dashboard `maintenance-dashboard` (label `module.maintenance-dashboard`) with three counts — today's open jobs, slips waiting for check, late jobs (needsAttention) — each clickable to the matching tab; shown only when live. The job-orders module keeps its tabs (jobs, slips to check, needs follow-up) and a booklet-print button.
- Modify: `components/dashboard/dashboard.tsx` (union + switch), `lib/__tests__/a11y-scan.ts` (module list), `lib/i18n-context.tsx` (EN + AR keys).
- Create: `components/modules/job-orders-module.tsx` — tabs: «أوامر الشغل» (list + New job form: customer search, site pick/new with zone, machine, problem), «أوراق للمراجعة» (slip photo left, reading right as an editable form with unsure fields highlighted yellow, job picker defaulting to the suggested job, worker pickers from HR, Confirm / Reject with reason), «يحتاج متابعة» (needsAttention).
- Create: `components/job-orders/order-page.tsx` — header (number, customer, site, zone, machine, status chip), timeline, assign box (1–4 workers + date), assignments with accepted/declined, visits (slip photo, times, found/done, parts, workers), history (events, newest first).
- Modify: `components/modules/e-invoice-settings-module.tsx` is the pattern; add a small "Job orders live" switch for CEO/admin that writes `company_settings.job_orders_live` through the existing `app/api/settings/route.ts`.
- Test: `lib/__tests__/job-orders-access.test.ts`

- [ ] **Step 1: Failing tests:** not live → maintenance 404, CEO 200; live → `maintenance` 200, `accountant` and `sales-rep` 403; a maintenance-only user still reaches the quick invoice; nav shows `job-orders` for CEO/admin always and for `maintenance` only when live; `i18n-coverage`, `a11y-scan`, `sidebar-groups` suites still pass.
- [ ] **Step 2–4:** Add suite; fail; implement; run the full `lib/__tests__/run-tests.sh` — Expected exit 0.
- [ ] **Step 5:** Commit.

### Task 8: Job-slip A5 print file

**Files:**
- Create: `lib/job-orders/slip-print-html.ts` — `jobSlipBookletHtml(input: { from: number; to: number; logoDataUri: string }): string` (one A5 page per number, `MH-0123` style `MH-${String(n).padStart(4,"0")}`)
- Create: `app/api/job-orders/booklets/print/route.ts` (GET `?from=&to=`, max 200 pages, CEO/admin)
- Test: `lib/__tests__/job-orders-print.test.ts`

Layout = the owner-approved booklet (artifact "worker-booklets", file `a5-slip.html` / `a5-style.css` in the design scratchpad, copied into the lib as a template string): 148mm×210mm page, logo + «شركة مصر للمحركات» on every page, number box, rows: رقم الطلب / التاريخ / العميل / الفرع / الماكينة / الفنيون, zone ticks قريب / متوسط / بعيد / خارج القاهرة, الوصول / الانتهاء, lined «العطل الذي وجد» and «الأعمال التي تمت» (7mm lines), parts table 10 rows in two halves (م / قطعة الغيار / الكمية / رُكِّبت / مطلوبة), ticks تم الإصلاح / يحتاج قطع غيار / زيارة أخرى, signatures. No prices.

- [ ] **Step 1: Failing tests:** 3 pages for `from=121,to=123` containing `MH-0121`…`MH-0123`; every page contains `شركة مصر للمحركات` and the logo `<img`; no `سعر` / `price` text; `to-from > 199` → 400.
- [ ] **Step 2–4:** Add suite; fail; implement; pass. Then print 1 page to PDF with Playwright and check it is exactly 1 A5 page (`page.pdf({ format: "A5" })`, count pages = 1).
- [ ] **Step 5:** Commit.

### Finish
- [ ] Full suite `lib/__tests__/run-tests.sh` exit 0; `pnpm lint` no new errors; `next build` succeeds.
- [ ] Ask the owner to approve applying `scripts/sql/2026-11-29-job-orders-a1.sql` (then apply with the Supabase tool and re-run the routes test against nothing live — the area stays off).
- [ ] Owner approval before merging to main; `job_orders_live` stays off after merge.
