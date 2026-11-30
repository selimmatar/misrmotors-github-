// Maintenance job orders A2a: the job's parts quotation, and keeping it out of the sales-order path.
import test from "node:test"
import assert from "node:assert/strict"
import { useDb, call } from "./route-harness"
import { FakeDb } from "./fake-db"
import { makeJobQuote, editJobQuote, sendJobQuote, jobQuotationIds } from "../job-orders/quote-actions"
import { loadUnappliedPrices, loadPendingPriceRequests } from "../notifications/waiting"
import { loadHoldSplit } from "../stock-hold"

const actor = { id: 1, name: "Sara" }
const make = (seed: Record<string, any[]> = {}) => {
  const db = new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    job_orders: [
      { id: 5, job_number: "JOB-2026-0005", customer_id: 1, status: "waiting_parts" },
      { id: 6, job_number: "JOB-2026-0006", customer_id: 1, status: "closed" },
    ],
    job_order_visits: [{ id: 1, job_id: 5, visit_date: "2026-11-28", arrived_at: "09:00", result: "needs_parts" }],
    job_order_parts: [
      { id: 11, job_id: 5, visit_id: 1, name: "Belt", quantity: 2, state: "needed", product_id: 7 },
      { id: 12, job_id: 5, visit_id: 1, name: "Valve", quantity: 1, state: "needed", product_id: null },
    ],
    inventory: [{ inventory_id: 1, product_id: 7, quantity: 10, unit_cost: 100, is_returned: false }],
    sales_quotations: [],
    sales_quotation_items: [],
    job_order_quotes: [],
    job_order_quote_lines: [],
    job_order_events: [],
    ...seed,
  }) as any
  let n = 0
  db.rpcHandlers.generate_quotation_number = () => `QT-${++n}`
  return db
}
const parts = [
  { partId: 11, kind: "stock", productId: 7, name: "Belt", quantity: 2, unitCost: 1 },
  { partId: 12, kind: "buy", productId: null, name: "Valve", quantity: 1, unitCost: 50 },
]
const input = { marginPct: 25, labour: 300, parts } as any

test("make quote writes a sales quotation with inventory, outsourced and مصنعية lines and links it", async () => {
  const db = make()
  const r: any = await makeJobQuote(db, actor, 5, input)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.quote.status, "draft")
  assert.equal(db.tables.sales_quotations.length, 1)
  const q = db.tables.sales_quotations[0]
  assert.equal(r.quote.quotation_id, q.id)
  assert.equal(q.customer_name, "Acme")
  const items = db.tables.sales_quotation_items
  assert.deepEqual(items.map((i: any) => [i.item_type, i.product_id, i.product_name, i.quantity, i.unit_price, i.unit_cost]), [
    ["inventory", 7, "Belt", 2, 125, 100], // stock cost comes from the stock, never the typed 1
    ["outsourced", null, "Valve", 1, 62.5, 50],
    ["outsourced", null, "مصنعية", 1, 300, 0],
  ])
  assert.equal(q.subtotal, 612.5)
  assert.equal(q.net_total, 698.25)
  assert.equal(db.tables.job_order_quote_lines.length, 3)
  assert.equal(db.tables.job_orders.find((j: any) => j.id === 5).status, "waiting_parts")
  assert.deepEqual(db.tables.job_order_events.map((e: any) => e.action), ["quote_made"])
  assert.deepEqual([...(await jobQuotationIds(db))], [q.id])
})

test("transport never appears on the quotation", async () => {
  const db = make()
  await makeJobQuote(db, actor, 5, input)
  for (const l of db.tables.job_order_quote_lines) assert.ok(["stock", "buy", "labour"].includes(l.kind))
  assert.equal(db.tables.sales_quotation_items.some((i: any) => /نقل|مواصلات|transport/i.test(i.product_name)), false)
  const bad: any = await makeJobQuote(make(), actor, 5, { ...input, parts: [{ ...parts[1], kind: "transport" }] })
  assert.equal(bad.ok, false)
})

test("second open quote for the same job is 409", async () => {
  const db = make()
  await makeJobQuote(db, actor, 5, input)
  const r: any = await makeJobQuote(db, actor, 5, input)
  assert.equal(r.status, 409)
  assert.equal(db.tables.sales_quotations.length, 1)
})

test("closed job cannot get a quote", async () => {
  const db = make()
  const r: any = await makeJobQuote(db, actor, 6, input)
  assert.equal(r.status, 409)
  assert.equal(db.tables.sales_quotations.length, 0)
})

test("a part from another job is refused", async () => {
  const db = make({ job_order_parts: [{ id: 99, job_id: 6, visit_id: 9, name: "X", quantity: 1, state: "needed" }] })
  const r: any = await makeJobQuote(db, actor, 5, { ...input, parts: [{ ...parts[1], partId: 99 }] })
  assert.equal(r.status, 400)
})

test("edit re-prices the draft, send moves the job to waiting for the customer", async () => {
  const db = make()
  const made: any = await makeJobQuote(db, actor, 5, input)
  const e: any = await editJobQuote(db, actor, made.quote.id, { marginPct: 15, labour: 0, parts: [parts[1]] } as any)
  assert.equal(e.ok, true, JSON.stringify(e))
  assert.deepEqual(db.tables.sales_quotation_items.map((i: any) => [i.product_name, i.unit_price]), [["Valve", 57.5]])
  assert.equal(db.tables.job_order_quote_lines.length, 1)
  assert.equal(db.tables.sales_quotations[0].subtotal, 57.5)
  const s: any = await sendJobQuote(db, actor, made.quote.id)
  assert.equal(s.ok, true)
  assert.equal(s.quote.status, "sent")
  assert.ok(s.quote.sent_at)
  assert.equal(db.tables.job_orders.find((j: any) => j.id === 5).status, "waiting_customer")
  assert.equal(((await sendJobQuote(db, actor, made.quote.id)) as any).status, 409)
  assert.equal(((await editJobQuote(db, actor, made.quote.id, input)) as any).status, 409)
})

test("approve refuses a job quotation", async () => {
  const db = make()
  const made: any = await makeJobQuote(db, actor, 5, input)
  useDb(db)
  const approve = await import("../../app/api/sales-quotations/approve/route")
  const r = await call(approve.POST as any, "POST", { quotation_id: made.quote.quotation_id })
  assert.equal(r.status, 409)
  assert.match(r.body.errorAr, /أمر شغل/)
  assert.equal((db.tables.sales_orders || []).length, 0)
})

test("reject refuses a job quotation", async () => {
  const db = make()
  const made: any = await makeJobQuote(db, actor, 5, input)
  useDb(db)
  const reject = await import("../../app/api/sales-quotations/reject/route")
  const r = await call(reject.POST as any, "POST", { quotation_id: made.quote.quotation_id, rejection_reason: "x" })
  assert.equal(r.status, 409)
  assert.equal(db.tables.sales_quotations[0].status, "sent")
})

test("waiting notifications skip job quotations", async () => {
  const db = make()
  const made: any = await makeJobQuote(db, actor, 5, input)
  const qid = made.quote.quotation_id
  db.tables.po_requests = [
    { request_id: 1, request_number: "PR-1", supplier_id: null, sales_quotation_id: qid, status: "pending" },
    { request_id: 2, request_number: "PR-2", sales_quotation_id: qid, status: "quoted", po_request_items: [{ product_name: "Valve", unit_price: 10 }] },
  ]
  assert.deepEqual(await loadPendingPriceRequests(db), [])
  assert.deepEqual(await loadUnappliedPrices(db), [])
})

test("job quotation holds no stock as a quotation", async () => {
  const db = make()
  await makeJobQuote(db, actor, 5, input)
  const split = await loadHoldSplit(db)
  assert.equal(split.quotations.byProduct.get(7) ?? 0, 0)
})

test("quotation list tags job quotations with the job number", async () => {
  const db = make({ sales_orders: [] })
  const made: any = await makeJobQuote(db, actor, 5, input)
  db.tables.sales_quotations.push({ id: 900, quotation_number: "QT-X", customer_name: "B", status: "sent", created_at: "2026-11-01" })
  useDb(db)
  const list = await import("../../app/api/sales-quotations/route")
  const r = await call(list.GET as any, "GET", undefined, "http://test.local/api/sales-quotations")
  assert.equal(r.status, 200)
  const byId = new Map(r.body.quotations.map((q: any) => [q.id, q]))
  assert.equal((byId.get(made.quote.quotation_id) as any).job_number, "JOB-2026-0005")
  assert.equal((byId.get(900) as any).job_number, null)
})

test("quote routes make, re-price and send", async () => {
  const db = make()
  useDb(db)
  const route = await import("../../app/api/job-orders/[id]/quote/route")
  const send = await import("../../app/api/job-orders/[id]/quote/send/route")
  const ctx = { params: Promise.resolve({ id: "5" }) }
  assert.equal((await call((req: any) => route.POST(req, ctx), "POST", input)).status, 201)
  assert.equal((await call((req: any) => route.PATCH(req, { params: Promise.resolve({ id: "5" }) }), "PATCH", { ...input, marginPct: 15 })).status, 200)
  assert.equal((await call((req: any) => send.POST(req, { params: Promise.resolve({ id: "5" }) }), "POST")).status, 200)
  // a sent quote is still the job's open quote: sending it again is refused
  assert.equal((await call((req: any) => send.POST(req, { params: Promise.resolve({ id: "5" }) }), "POST")).status, 409)
  assert.equal((await call((req: any) => send.POST(req, { params: Promise.resolve({ id: "6" }) }), "POST")).status, 404)
})
