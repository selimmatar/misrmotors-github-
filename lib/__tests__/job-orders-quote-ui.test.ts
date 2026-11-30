// Maintenance job orders A2a, Task 6: the order page panel «قطع الغيار وعرض السعر», its loader and the product lookup.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { makeJobQuote, sendJobQuote, answerJobQuote } from "../job-orders/quote-actions"
import { quotePanel } from "../job-orders/quote-panel"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")
const I18N = read("lib/i18n-context.tsx")
const AR_AT = I18N.indexOf("\n  ar: {")
const EN_SRC = I18N.slice(I18N.indexOf("\n  en: {"), AR_AT)
const AR_SRC = I18N.slice(AR_AT)

const actor = { id: 1, name: "Sara" }
const make = (stockQty = 3) => {
  const db = new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    products: [
      { product_id: 7, product_name: "Belt A" },
      { product_id: 8, product_name: "Pump" },
    ],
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
const req = (url: string, roles?: string) => new Request(url, { headers: roles ? { "x-mm-roles": roles } : {} })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

test("panel loader: needed parts with stock, no quote yet", async () => {
  const p: any = await quotePanel(make(), 5)
  assert.deepEqual(p.neededParts.map((x: any) => [x.partId, x.name, x.quantity, x.productId]), [[11, "Belt", 4, 7], [12, "Valve", 1, null]])
  assert.deepEqual(p.stock["7"], { available: 3, unitCost: 100 })
  assert.equal(p.quote, null)
  assert.deepEqual(p.reserved, [])
  assert.deepEqual(p.toBuy, [])
})

test("panel loader: approved quote shows its number, lines, what is reserved and what must be bought", async () => {
  const db = make(3)
  const m: any = await makeJobQuote(db, actor, 5, input)
  await sendJobQuote(db, actor, m.quote.id)
  await answerJobQuote(db, actor, m.quote.id, "approved")
  const p: any = await quotePanel(db, 5)
  assert.equal(p.quote.status, "approved")
  assert.equal(p.quote.quotation_number, "QT-0")
  assert.equal(p.lines.length, 3)
  assert.deepEqual(p.reserved, [{ name: "Belt", quantity: 3 }])
  assert.deepEqual(p.toBuy, [{ name: "Belt", quantity: 1 }, { name: "Valve", quantity: 1 }])
})

test("panel route GET answers ceo and refuses accountant", async () => {
  useDb(make())
  const route = await import("../../app/api/job-orders/[id]/quote/route")
  assert.equal((await route.GET(req("http://t/api/job-orders/5/quote", "ceo"), ctx("5"))).status, 200)
  assert.equal((await route.GET(req("http://t/api/job-orders/5/quote", "accountant"), ctx("5"))).status, 403)
})

test("product lookup: name search with free stock and cost; refused outside ceo/admin/maintenance", async () => {
  useDb(make())
  const route = await import("../../app/api/job-orders/lookups/route")
  const ok = await route.GET(req("http://t/api/job-orders/lookups?kind=products&q=belt", "maintenance"))
  assert.equal(ok.status, 200)
  assert.deepEqual((await ok.json()).products, [{ id: 7, name: "Belt A", available: 3, unitCost: 100 }])
  for (const role of ["accountant", "sales-rep", "warehouse-rep"]) {
    assert.equal((await route.GET(req("http://t/api/job-orders/lookups?kind=products&q=belt", role))).status, 403, role)
  }
})

test("panel uses t() keys present in EN and AR, and is on the order page", () => {
  const panel = read("components/job-orders/parts-quote-panel.tsx")
  const keys = [...panel.matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1])
  assert.ok(keys.length > 10, "panel is translated")
  for (const k of keys) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
  assert.match(read("components/job-orders/order-page.tsx"), /<PartsQuotePanel\b/)
})

test("worker-facing files import nothing from pricing", () => {
  const files = ["app/m/[secret]/page.tsx", ...fs.readdirSync(path.join(REPO, "components/worker-upload")).map((f) => `components/worker-upload/${f}`)]
  for (const f of files) assert.doesNotMatch(read(f), /job-orders\/pricing|quote-panel|quote-actions/, f)
})

// Final review fixes (I1-I4)
import { canPriceJob } from "../job-orders/quote-rules"
import { call } from "./route-harness"

test("I1: «Approve quotations» leaves job quotations out", () => {
  assert.match(read("components/modules/approve-sales-quotations-module.tsx"), /!q\.converted_so && !q\.job_number/)
})

test("I2: the quotation editor (PATCH) refuses a job quotation", async () => {
  const db = make()
  const m: any = await makeJobQuote(db, actor, 5, input)
  useDb(db)
  const route = await import("../../app/api/sales-quotations/route")
  const r = await call(route.PATCH as any, "PATCH", { quotation_id: m.quote.quotation_id, items: [{ product_name: "X", quantity: 1, unit_price: 1 }] })
  assert.equal(r.status, 409)
  assert.match(String(r.body.errorAr), /صفحة الأمر/)
})

test("I3: a final quote does not block a new one when a later visit needs parts", () => {
  assert.equal(canPriceJob("waiting_parts", null, 2), true)
  assert.equal(canPriceJob("waiting_parts", "draft", 2), true)
  assert.equal(canPriceJob("waiting_parts", "other_price", 2), true)
  assert.equal(canPriceJob("waiting_parts", "approved", 2), true)
  assert.equal(canPriceJob("waiting_parts", "refused", 2), true)
  assert.equal(canPriceJob("getting_parts", "approved", 2), false)
  assert.equal(canPriceJob("quote_refused", "refused", 2), false)
  assert.equal(canPriceJob("waiting_customer", "sent", 2), false)
  assert.equal(canPriceJob("closed", null, 2), false)
  assert.equal(canPriceJob("waiting_parts", null, 0), false)
  assert.match(read("components/job-orders/parts-quote-panel.tsx"), /canPriceJob\(/)
})

test("I4: a job closed while «موافق» is saved keeps no reserved stock", async () => {
  const db = make(10)
  const m: any = await makeJobQuote(db, actor, 5, input)
  await sendJobQuote(db, actor, m.quote.id)
  const orig = db.from.bind(db)
  db.from = (t: string) => {
    if (t === "job_order_reservations") db.tables.job_orders.find((j: any) => j.id === 5).status = "closed"
    return orig(t)
  }
  const r: any = await answerJobQuote(db, actor, m.quote.id, "approved")
  db.from = orig
  assert.equal(r.ok, false)
  assert.equal(r.status, 409)
  assert.deepEqual(db.tables.job_order_reservations.filter((x: any) => x.state === "reserved"), [])
  assert.equal(db.tables.job_order_quotes.find((q: any) => q.id === m.quote.id).status, "sent")
})
