// Maintenance job orders A2b, Task 6: the per-job cost and profit panel and the printable cost report.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { jobCost } from "../job-orders/job-cost"
import { costReportHtml } from "../job-orders/cost-report-html"
import { confirmPurchase, correctPurchase, makePurchase, putLineInStock } from "../job-orders/purchases"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")
const walk = (dir: string): string[] =>
  fs.readdirSync(path.join(REPO, dir), { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${dir}/${e.name}`) : [`${dir}/${e.name}`]))
const I18N = read("lib/i18n-context.tsx")
const AR_AT = I18N.indexOf("\n  ar: {")
const EN_SRC = I18N.slice(I18N.indexOf("\n  en: {"), AR_AT)
const AR_SRC = I18N.slice(AR_AT)

const YEAR = new Date().getFullYear()
const actor = { id: 9, name: "Karim" }
const move = (id: number, kind: string, quantity: number, state = "confirmed", unit_cost: number | null = 100) => ({
  id, job_id: 5, reservation_id: 1, product_id: 7, quantity, kind, state, unit_cost, said_by: 9,
})
const make = () =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    products: [{ product_id: 7, product_name: "Belt A" }],
    hr_employees: [{ employee_id: 3, full_name: "Ahmed Ali" }],
    job_orders: [
      { id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" },
      { id: 6, created_at: "2026-11-21T08:00:00Z", job_number: "JOB-2026-0006", customer_id: 1, status: "assigned" },
    ],
    job_order_parts: [{ id: 21, job_id: 5, visit_id: 1, name: "Valve", quantity: 1 }],
    job_order_assignments: [{ id: 1, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" }],
    job_order_advances: [{ id: 1, es_number: "ES-0001", worker_id: 3, amount: 1000, reason: "parts", made_by: 2, state: "open" }],
    job_order_advance_jobs: [{ id: 1, advance_id: 1, job_id: 5 }],
    job_order_advance_payments: [],
    job_order_purchases: [],
    job_order_purchase_lines: [],
    job_order_stock_moves: [move(1, "take", 3), move(2, "return", 1), move(3, "take", 9, "to_check"), move(4, "missing", 5), move(5, "return", 2, "refused")],
    job_order_quotes: [{ id: 1, job_id: 5, quotation_id: 1, margin_pct: 25, labour: 0, status: "approved" }],
    job_order_quote_lines: [
      { id: 1, quote_id: 1, kind: "stock", product_id: 7, name: "Belt A", quantity: 3, unit_cost: 100, unit_price: 125 },
      { id: 2, quote_id: 1, kind: "buy", product_id: null, name: "Valve", quantity: 1, unit_cost: 50, unit_price: 62.5 },
      { id: 3, quote_id: 1, kind: "labour", product_id: null, name: "مصنعية", quantity: 1, unit_cost: 0, unit_price: 162.5 },
    ],
    job_order_events: [],
  }) as any

const buy = (lines: any[], extra: any = {}) => ({ workerId: 3, advanceId: 1, paidBy: "advance" as const, boughtOn: "2026-11-29", lines, ...extra })
const valve = { kind: "part" as const, name: "Valve", quantity: 1, unitPrice: 50, partId: 21 }
const taxi = { kind: "transport" as const, name: "Taxi", quantity: 1, unitPrice: 30 }

async function seeded() {
  const db = make()
  const a: any = await makePurchase(db, actor, 5, buy([valve, taxi]))
  assert.ok(a.ok)
  assert.ok((await confirmPurchase(db, actor, a.purchase.id)).ok)
  const b: any = await makePurchase(db, actor, 5, buy([{ ...valve, unitPrice: 999 }]))
  assert.ok(b.ok) // stays to_check
  const c: any = await makePurchase(db, actor, 5, buy([{ ...valve, unitPrice: 500 }]))
  assert.ok((await confirmPurchase(db, actor, c.purchase.id)).ok)
  const fixed: any = await correctPurchase(db, actor, c.purchase.id, buy([{ ...valve, unitPrice: 500 }]) as any)
  assert.ok(fixed.ok) // the new record is to_check, the old one is corrected: neither counts
  return db
}

test("jobCost: stock take less return, confirmed purchases only, quote and profit", async () => {
  const c = await jobCost(await seeded(), 5)
  assert.deepEqual(c.stockParts, [{ name: "Belt A", quantity: 2, unitCost: 100, total: 200 }])
  assert.deepEqual(c.boughtParts.map((b) => [b.purNumber, b.esNumber, b.name, b.quantity, b.unitPrice, b.total]), [[`PUR-${YEAR}-0001`, "ES-0001", "Valve", 1, 50, 50]])
  assert.deepEqual(c.transport.map((t) => [t.purNumber, t.name, t.total]), [[`PUR-${YEAR}-0001`, "Taxi", 30]])
  assert.equal(c.cost, 280)
  assert.equal(c.quoted, 600)
  assert.equal(c.quotedProfit, 320)
  assert.equal(c.invoiced, null)
  assert.equal(c.profit, null)
  assert.ok(c.warnings.includes("unconfirmed_purchases"))
  assert.ok(c.warnings.includes("open_advance"))
  assert.ok(!c.warnings.includes("cost_above_quote"))
})

test("jobCost: cost_above_quote when the real cost passes the quoted cost; no quote, no quoted profit", async () => {
  const db = await seeded()
  // real parts cost: stock 200 + valve 50 = 250 (the 30 taxi is not a part and is never quoted)
  db.tables.job_order_quote_lines[1].unit_cost = 10 // quoted cost 300 + 10 = 310 vs parts 250: not above
  assert.ok(!(await jobCost(db, 5)).warnings.includes("cost_above_quote"))
  db.tables.job_order_quote_lines[0].unit_cost = 80 // quoted cost 240 + 10 = 250 = parts 250: not above
  assert.ok(!(await jobCost(db, 5)).warnings.includes("cost_above_quote"))
  db.tables.job_order_quote_lines[0].unit_cost = 70 // quoted cost 210 + 10 = 220 < parts 250
  assert.ok((await jobCost(db, 5)).warnings.includes("cost_above_quote"))
  db.tables.job_order_quotes[0].status = "sent"
  const n = await jobCost(db, 5)
  assert.equal(n.quoted, null)
  assert.equal(n.quotedProfit, null)
  assert.ok(!n.warnings.includes("cost_above_quote"))
})

test("jobCost: parts used exactly as quoted plus a taxi → no cost_above_quote; transport still lowers the quoted profit (I-4)", async () => {
  const db = make()
  db.tables.job_order_stock_moves = [move(1, "take", 3)] // 3 belts at 100, as quoted
  const a: any = await makePurchase(db, actor, 5, buy([valve, taxi])) // the valve at 50, as quoted, and a 30 taxi
  assert.ok((await confirmPurchase(db, actor, a.purchase.id)).ok)
  const c = await jobCost(db, 5)
  assert.equal(c.cost, 380)
  assert.equal(c.quoted, 600)
  assert.equal(c.quotedProfit, 220)
  assert.ok(!c.warnings.includes("cost_above_quote"), JSON.stringify(c.warnings))
  // one more belt than quoted: the parts now cost more than the quote
  db.tables.job_order_stock_moves.push(move(6, "take", 1))
  assert.ok((await jobCost(db, 5)).warnings.includes("cost_above_quote"))
})

test("jobCost: a bought part put back in stock after cancel is not job cost; its transport still is (I-3)", async () => {
  const db = make()
  db.tables.job_order_stock_moves = []
  db.tables.inventory = [{ inventory_id: 100, product_id: 7, warehouse_id: 1, quantity: 10, unit_cost: 100, is_returned: false }]
  db.tables.inventory_transactions = []
  const a: any = await makePurchase(db, actor, 6, buy([{ kind: "part", name: "Belt", quantity: 2, unitPrice: 100 }, taxi], { paidBy: "company", advanceId: null }))
  assert.equal(a.ok, true, JSON.stringify(a))
  assert.ok((await confirmPurchase(db, actor, a.purchase.id)).ok)
  assert.equal((await jobCost(db, 6)).cost, 230)
  db.tables.job_orders.find((j: any) => j.id === 6).status = "cancelled"
  const part = db.tables.job_order_purchase_lines.find((l: any) => l.purchase_id === a.purchase.id && l.kind === "part")
  const put: any = await putLineInStock(db, actor, part.id, 7)
  assert.equal(put.ok, true, JSON.stringify(put))
  const c = await jobCost(db, 6)
  assert.deepEqual(c.boughtParts, [])
  assert.deepEqual(c.transport.map((t) => [t.name, t.total]), [["Taxi", 30]])
  assert.equal(c.cost, 30)
})

test("jobCost: a job with nothing is all zero; a settled advance is not a warning", async () => {
  const db = make()
  db.tables.job_order_advances[0].state = "settled"
  const c = await jobCost(db, 6)
  assert.deepEqual([c.stockParts, c.boughtParts, c.transport, c.cost, c.quoted, c.warnings], [[], [], [], 0, null, []])
})

const req = (url: string, roles: string) => new Request(url, { headers: { "x-mm-roles": roles, "x-mm-user-id": "9" } })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

test("routes: maintenance 200, accountant 403, bad id 400; print is formal Arabic and internal only", async () => {
  const db = await seeded()
  useDb(db)
  const cost = await import("../../app/api/job-orders/[id]/cost/route")
  const print = await import("../../app/api/job-orders/[id]/cost/print/route")
  assert.equal((await cost.GET(req("http://t/api/job-orders/5/cost", "accountant"), ctx("5"))).status, 403)
  assert.equal((await print.GET(req("http://t/api/job-orders/5/cost/print", "accountant"), ctx("5"))).status, 403)
  assert.equal((await cost.GET(req("http://t/api/job-orders/x/cost", "maintenance"), ctx("x"))).status, 400)
  const ok = await cost.GET(req("http://t/api/job-orders/5/cost", "maintenance"), ctx("5"))
  assert.equal(ok.status, 200)
  assert.equal((await ok.json()).cost, 280)
  const p = await print.GET(req("http://t/api/job-orders/5/cost/print", "maintenance"), ctx("5"))
  assert.equal(p.status, 200)
  const html = await p.text()
  assert.match(html, /تقرير تكلفة أمر الشغل/)
  assert.match(html, /للاستخدام الداخلي فقط/)
  assert.match(html, new RegExp(`PUR-${YEAR}-0001`))
  assert.match(html, /ES-0001/)
  assert.match(html, /JOB-2026-0005/)
  assert.match(html, /Acme/)
  assert.match(html, /size: A5/)
  assert.equal((await print.GET(req("http://t/api/job-orders/99/cost/print", "ceo"), ctx("99"))).status, 404)
})

test("print html escapes names", () => {
  const html = costReportHtml({
    jobNumber: "JOB-1", customerName: "<b>x</b>", logoDataUri: "",
    cost: { stockParts: [], boughtParts: [{ purNumber: "PUR-1", esNumber: null, name: "<script>", quantity: 1, unitPrice: 1, total: 1 }], transport: [], cost: 1, quoted: null, invoiced: null, profit: null, quotedProfit: null, warnings: [] },
  })
  assert.ok(!html.includes("<script>") && !html.includes("<b>x"))
})

test("transport and costs never reach the quotation, invoice or worker files", () => {
  for (const f of walk("app/api/quotations/generate")) assert.doesNotMatch(read(f), /transport|نقل|job-cost|job_order_purchase/i, f)
  const guarded = [...walk("app/m"), ...walk("components/worker-upload")]
  assert.ok(guarded.length > 0)
  for (const f of guarded) assert.doesNotMatch(read(f), /job-cost|cost-report/, f)
  assert.doesNotMatch(read("lib/job-orders/quote-actions.ts"), /job-cost/)
})

test("order page shows the cost panel; every cost.* key has EN and AR", () => {
  assert.match(read("components/job-orders/order-page.tsx"), /<JobCostPanel /)
  const panel = read("components/job-orders/job-cost-panel.tsx")
  const keys = new Set([...panel.matchAll(/"(cost\.[a-z_.-]+)"/g)].map((m) => m[1]))
  for (const k of ["cost.warn.cost_above_quote", "cost.warn.unconfirmed_purchases", "cost.warn.open_advance"]) keys.add(k)
  assert.ok(keys.size >= 10)
  for (const k of keys) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
})
