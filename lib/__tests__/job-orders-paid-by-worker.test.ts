// «من جيبه» (owner 2026-12-02): a purchase paid with the worker's own money, the accountant's «مستحق للفنيين» list and
// «تم الصرف», no correction after paying back, and no close while the company still owes the worker.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { confirmPurchase, correctPurchase, listOwedToWorkers, makePurchase, repayWorker } from "../job-orders/purchases"
import { closeJob } from "../job-orders/actions"
import { RULES, ruleFor } from "../auth/permissions"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const actor = { id: 9, name: "Mona" }
const make = () =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    hr_employees: [{ employee_id: 3, full_name: "Sameh Fouad" }],
    job_orders: [{ id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" }],
    job_order_assignments: [{ id: 1, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" }],
    job_order_parts: [],
    job_order_reservations: [],
    job_order_advances: [],
    job_order_advance_jobs: [],
    job_order_advance_payments: [],
    job_order_purchases: [],
    job_order_purchase_lines: [],
    job_order_stock_moves: [],
    inventory: [],
    inventory_transactions: [],
    job_order_events: [],
  }) as any

const buy = (over: any = {}) => ({
  workerId: 3,
  paidBy: "worker" as const,
  boughtOn: "2026-12-02",
  lines: [
    { kind: "part" as const, name: "Relay", quantity: 1, unitPrice: 480 },
    { kind: "transport" as const, name: "Taxi", quantity: 1, unitPrice: 60 },
  ],
  ...over,
})

test("a purchase can be paid with the worker's own money; no advance is kept on it", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, buy({ advanceId: 1 }))
  assert.equal(r.ok, true)
  assert.equal(r.purchase.paid_by, "worker")
  assert.equal(r.purchase.advance_id, null)
})

test("owed list: only confirmed, worker-paid, not yet paid back; with job, worker and total", async () => {
  const db = make()
  const a: any = await makePurchase(db, actor, 5, buy())
  const b: any = await makePurchase(db, actor, 5, buy({ paidBy: "company" }))
  assert.deepEqual(await listOwedToWorkers(db), []) // still to check
  await confirmPurchase(db, actor, a.purchase.id)
  await confirmPurchase(db, actor, b.purchase.id)
  const owed = await listOwedToWorkers(db)
  assert.equal(owed.length, 1)
  assert.equal(owed[0].pur_number, a.purchase.pur_number)
  assert.equal(owed[0].jobNumber, "JOB-2026-0005")
  assert.equal(owed[0].workerName, "Sameh Fouad")
  assert.equal(owed[0].total, 540)
})

test("«تم الصرف»: once only, records who and when, logs it, and the row leaves the list", async () => {
  const db = make()
  const a: any = await makePurchase(db, actor, 5, buy())
  assert.equal(((await repayWorker(db, actor, a.purchase.id)) as any).status, 409) // not confirmed yet
  await confirmPurchase(db, actor, a.purchase.id)
  const r: any = await repayWorker(db, actor, a.purchase.id)
  assert.equal(r.ok, true)
  assert.equal(r.purchase.repaid_by, 9)
  assert.ok(r.purchase.repaid_at)
  assert.deepEqual(await listOwedToWorkers(db), [])
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "purchase_repaid").length, 1)
  const again: any = await repayWorker(db, actor, a.purchase.id)
  assert.equal(again.status, 409)
  assert.equal(((await repayWorker(db, { id: null, name: "" } as any, a.purchase.id)) as any).status, 403)
  assert.equal(((await repayWorker(db, actor, 999)) as any).status, 404)
})

test("«تم الصرف» is refused on a purchase the worker did not pay", async () => {
  const db = make()
  const b: any = await makePurchase(db, actor, 5, buy({ paidBy: "company" }))
  await confirmPurchase(db, actor, b.purchase.id)
  const r: any = await repayWorker(db, actor, b.purchase.id)
  assert.equal(r.status, 409)
  assert.equal(db.tables.job_order_purchases[0].repaid_at ?? null, null)
})

test("a purchase already paid back cannot be corrected; one not yet paid back can", async () => {
  const db = make()
  const a: any = await makePurchase(db, actor, 5, buy())
  await confirmPurchase(db, actor, a.purchase.id)
  const fixed: any = await correctPurchase(db, actor, a.purchase.id, { paidBy: "worker", boughtOn: "2026-12-02", lines: [{ kind: "part", name: "Relay", quantity: 1, unitPrice: 450 }] })
  assert.equal(fixed.ok, true)
  await confirmPurchase(db, actor, fixed.purchase.id)
  await repayWorker(db, actor, fixed.purchase.id)
  const r: any = await correctPurchase(db, actor, fixed.purchase.id, { paidBy: "worker", boughtOn: "2026-12-02", lines: [{ kind: "part", name: "Relay", quantity: 1, unitPrice: 400 }] })
  assert.equal(r.status, 409)
})

test("close and cancel are refused while the worker is owed, naming the PUR; allowed once paid back", async () => {
  for (const to of ["closed", "cancelled"] as const) {
    const db = make()
    const a: any = await makePurchase(db, actor, 5, buy())
    await confirmPurchase(db, actor, a.purchase.id)
    const r: any = await closeJob(db, actor, 5, { to, reason: "done" })
    assert.equal(r.status, 409)
    assert.ok(r.errorAr.includes(a.purchase.pur_number))
    await repayWorker(db, actor, a.purchase.id)
    const ok: any = await closeJob(db, actor, 5, { to, reason: "done" })
    assert.equal(ok.ok, true, JSON.stringify(ok))
  }
})

test("permissions: the owed-to-workers rule mirrors the advances rule and comes before /api/job-orders", () => {
  const owed = ruleFor("/api/job-orders/owed-to-workers")!
  const adv = ruleFor("/api/job-orders/advances")!
  assert.equal(owed.prefix, "/api/job-orders/owed-to-workers")
  assert.deepEqual([...owed.read].sort(), [...adv.read].sort())
  assert.deepEqual([...owed.write].sort(), [...adv.write].sort())
  assert.ok(RULES.findIndex((r) => r.prefix === "/api/job-orders/owed-to-workers") < RULES.findIndex((r) => r.prefix === "/api/job-orders"))
})

test("sql: additive, safe to run twice, adds 'worker' and the two repaid columns", () => {
  const s = fs.readFileSync(path.join(REPO, "scripts/sql/2026-12-02-purchase-paid-by-worker.sql"), "utf8").replace(/\s+/g, " ")
  assert.ok(s.includes("check (paid_by in ('advance', 'transfer', 'company', 'worker'))"))
  assert.ok(s.includes("add column if not exists repaid_at timestamptz"))
  assert.ok(s.includes("add column if not exists repaid_by integer"))
  assert.ok(!/delete\s+from|drop\s+(table|column)/i.test(s))
})
