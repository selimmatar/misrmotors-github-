// Maintenance job orders A2a: the customer's answer, the stock reservation, release on close, the no-answer reminder.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { useDb, call } from "./route-harness"
import { makeJobQuote, sendJobQuote, answerJobQuote, editJobQuote } from "../job-orders/quote-actions"
import { closeJob, needsAttention } from "../job-orders/actions"
import { loadJobHolds } from "../stock-hold"

const actor = { id: 1, name: "Sara" }
const NOW = new Date("2026-11-30T12:00:00Z")
const make = (stockQty = 10) => {
  const db = new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    job_orders: [{ id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "waiting_parts" }],
    job_order_visits: [{ id: 1, job_id: 5, visit_date: "2026-11-28", arrived_at: "09:00", result: "needs_parts" }],
    job_order_parts: [
      { id: 11, job_id: 5, visit_id: 1, name: "Belt", quantity: 4, state: "needed", product_id: 7 },
      { id: 12, job_id: 5, visit_id: 1, name: "Valve", quantity: 1, state: "needed", product_id: null },
    ],
    inventory: [{ inventory_id: 1, product_id: 7, quantity: stockQty, unit_cost: 100, is_returned: false }],
    job_order_reservations: [],
    job_order_events: [],
  }) as any
  db.rpcHandlers.generate_quotation_number = () => `QT-${db.tables.sales_quotations?.length ?? 0}`
  return db
}
const input = {
  marginPct: 25,
  labour: 100,
  parts: [
    { partId: 11, kind: "stock", productId: 7, name: "Belt", quantity: 4, unitCost: 0 },
    { partId: 12, kind: "buy", productId: null, name: "Valve", quantity: 1, unitCost: 50 },
  ],
} as any
async function sentQuote(db: any) {
  const m: any = await makeJobQuote(db, actor, 5, input)
  assert.equal(m.ok, true, JSON.stringify(m))
  await sendJobQuote(db, actor, m.quote.id)
  return m.quote.id as number
}
const job = (db: any) => db.tables.job_orders.find((j: any) => j.id === 5)

test("approve reserves the stock lines and moves the job to getting_parts", async () => {
  const db = make()
  const id = await sentQuote(db)
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.quote.status, "approved")
  assert.deepEqual(db.tables.job_order_reservations.map((x: any) => [x.job_id, x.product_id, x.quantity, x.state]), [[5, 7, 4, "reserved"]])
  assert.deepEqual(r.toBuy, [{ name: "Valve", quantity: 1 }])
  assert.equal(job(db).status, "getting_parts")
  assert.equal((await loadJobHolds(db)).get(7), 4)
})

test("short stock reserves what is free and lists the rest to buy", async () => {
  const db = make(3)
  const id = await sentQuote(db)
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(db.tables.job_order_reservations[0].quantity, 3)
  assert.deepEqual(r.toBuy, [{ name: "Belt", quantity: 1 }, { name: "Valve", quantity: 1 }])
  const none = make(0)
  const id2 = await sentQuote(none)
  const r2: any = await answerJobQuote(none, actor, id2, "approved")
  assert.equal(r2.ok, true)
  assert.equal(none.tables.job_order_reservations.length, 0)
  assert.deepEqual(r2.toBuy, [{ name: "Belt", quantity: 4 }, { name: "Valve", quantity: 1 }])
})

test("double approve reserves once", async () => {
  const db = make()
  const id = await sentQuote(db)
  const [a, b]: any[] = await Promise.all([answerJobQuote(db, actor, id, "approved"), answerJobQuote(db, actor, id, "approved")])
  assert.deepEqual([a.ok, b.ok].sort(), [false, true])
  assert.equal(db.tables.job_order_reservations.length, 1)
})

test("other price reopens the quote for editing", async () => {
  const db = make()
  const id = await sentQuote(db)
  const r: any = await answerJobQuote(db, actor, id, "other_price", "wants 10% less")
  assert.equal(r.quote.status, "other_price")
  assert.equal(r.quote.answer_note, "wants 10% less")
  assert.equal(job(db).status, "waiting_parts")
  assert.equal(((await editJobQuote(db, actor, id, { ...input, marginPct: 15 })) as any).ok, true)
  assert.equal(((await sendJobQuote(db, actor, id)) as any).ok, true)
  assert.equal(job(db).status, "waiting_customer")
})

test("answer on a draft quote is 409", async () => {
  const db = make()
  const m: any = await makeJobQuote(db, actor, 5, input)
  assert.equal(((await answerJobQuote(db, actor, m.quote.id, "approved")) as any).status, 409)
  assert.equal(((await answerJobQuote(db, actor, m.quote.id, "maybe" as any)) as any).status, 400)
})

test("refused leaves the job open as quote_refused", async () => {
  const db = make()
  const id = await sentQuote(db)
  const r: any = await answerJobQuote(db, actor, id, "refused", "too expensive")
  assert.equal(r.quote.status, "refused")
  assert.equal(job(db).status, "quote_refused")
  assert.equal(db.tables.job_order_reservations.length, 0)
  assert.equal(db.tables.sales_quotations[0].status, "rejected")
  const c: any = await closeJob(db, actor, 5, { to: "closed", reason: "customer refused" })
  assert.equal(c.ok, true)
})

test("closing the job releases its reservations", async () => {
  const db = make()
  const id = await sentQuote(db)
  await answerJobQuote(db, actor, id, "approved")
  const c: any = await closeJob(db, actor, 5, { to: "cancelled", reason: "customer cancelled" })
  assert.equal(c.ok, true)
  assert.equal(db.tables.job_order_reservations[0].state, "released")
  assert.equal((await loadJobHolds(db)).size, 0)
})

test("a failed close keeps the reservation", async () => {
  const db = make()
  const id = await sentQuote(db)
  await answerJobQuote(db, actor, id, "approved")
  db.failOn["job_orders:update"] = "boom"
  const c: any = await closeJob(db, actor, 5, { to: "closed", reason: "x" })
  assert.equal(c.ok, false)
  assert.equal(db.tables.job_order_reservations[0].state, "reserved")
})

test("quote sent 4 days ago appears in needs attention; 2 days ago does not", async () => {
  const db = make()
  const id = await sentQuote(db)
  const q = db.tables.job_order_quotes.find((x: any) => x.id === id)
  q.sent_at = new Date(NOW.getTime() - 4 * 86_400_000).toISOString()
  const a: any = await needsAttention(db, NOW)
  assert.deepEqual(a.quotesNoAnswer.map((x: any) => [x.jobId, x.jobNumber]), [[5, "JOB-2026-0005"]])
  q.sent_at = new Date(NOW.getTime() - 2 * 86_400_000).toISOString()
  assert.equal(((await needsAttention(db, NOW)) as any).quotesNoAnswer.length, 0)
})

test("answer route records the customer's answer", async () => {
  const db = make()
  await sentQuote(db)
  useDb(db)
  const route = await import("../../app/api/job-orders/[id]/quote/answer/route")
  const r = await call((req: any) => route.POST(req, { params: Promise.resolve({ id: "5" }) }), "POST", { answer: "approved" })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.deepEqual(r.body.toBuy, [{ name: "Valve", quantity: 1 }])
})
