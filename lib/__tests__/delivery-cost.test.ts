// Delivery cost per order (owner approved 2026-12-14 / 2026-12-20): zones with amounts, «إضافة التوصيل إلى أسعار
// الأصناف», carried from the quotation to the sales order, the real cost on the delivery permit (accountant / CEO),
// profit, and the estimate-against-real report by zone. Invented names and amounts only.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FakeDb } from "./fake-db"
import { call, useDb } from "./route-harness"
import {
  NO_DELIVERY,
  amountInPrices,
  basePrices,
  choiceFromRow,
  cleanDelivery,
  cleanZones,
  deliveryCostForProfit,
  deliveryFields,
  pricesToSave,
  rescalePrices,
  spreadPrices,
  spreadShare,
  zoneFromRow,
  zoneReport,
} from "../delivery-cost"
import { cleanActualCost, readPermitDeliveryCost, savePermitDeliveryCost } from "../delivery-cost-db"
import { soProfit } from "../so-overview"
import { allows, ruleFor } from "../auth/permissions"
import * as zonesRoute from "../../app/api/delivery-zones/route"
import * as costRoute from "../../app/api/delivery-permits/delivery-cost/route"
import * as reportRoute from "../../app/api/delivery-permits/delivery-cost/report/route"
import * as quotationRoute from "../../app/api/sales-quotations/route"
import * as approveRoute from "../../app/api/sales-quotations/approve/route"

const src = (p: string) => readFileSync(join(process.env.REPO_ROOT || process.cwd(), p), "utf8")

const ZONES = [
  { zone_id: 1, name_ar: "القاهرة", name_en: "Cairo", default_amount: 300, is_active: true, sort_order: 1 },
  { zone_id: 2, name_ar: "الجيزة", name_en: "Giza", default_amount: 450, is_active: true, sort_order: 2 },
  { zone_id: 3, name_ar: "خارج القاهرة", name_en: "Outside Cairo", default_amount: 1200, is_active: false, sort_order: 3 },
]

test("DC1. the choice a save sends is checked; a save that sends none leaves the saved one alone", () => {
  assert.deepEqual(cleanDelivery({ notes: "x" }), { ok: true, fields: null })
  assert.deepEqual(cleanDelivery({ delivery_zone_id: null }), { ok: true, fields: { delivery_zone_id: null, delivery_cost: null, delivery_in_prices: false } })
  assert.deepEqual(cleanDelivery({ delivery_zone_id: 2, delivery_cost: "450.456", delivery_in_prices: true }), {
    ok: true,
    fields: { delivery_zone_id: 2, delivery_cost: 450.46, delivery_in_prices: true },
  })
  // nothing to carry: the switch goes off
  assert.deepEqual(cleanDelivery({ delivery_zone_id: 2, delivery_cost: 0, delivery_in_prices: true }), {
    ok: true,
    fields: { delivery_zone_id: 2, delivery_cost: 0, delivery_in_prices: false },
  })
  assert.equal(cleanDelivery({ delivery_zone_id: "abc" }).ok, false)
  assert.equal(cleanDelivery({ delivery_zone_id: 1, delivery_cost: -5 }).ok, false)
  assert.equal(cleanDelivery({ delivery_zone_id: 1, delivery_cost: 1e9 }).ok, false)
  assert.deepEqual(choiceFromRow({ delivery_zone_id: 2, delivery_cost: 450, delivery_in_prices: true }), { zoneId: 2, amount: 450, inPrices: true })
  assert.deepEqual(choiceFromRow({}), NO_DELIVERY)
  assert.deepEqual(deliveryFields({ zoneId: 1, amount: 300, inPrices: true }), { delivery_zone_id: 1, delivery_cost: 300, delivery_in_prices: true })
  assert.deepEqual(deliveryFields(NO_DELIVERY), { delivery_zone_id: null, delivery_cost: null, delivery_in_prices: false })
})

test("DC2. «add delivery to item prices» spreads the amount by each line's value; changing it moves every price by one factor", () => {
  const lines = [
    { quantity: 2, unitPrice: 1000 }, // 2,000
    { quantity: 1, unitPrice: 3000 }, // 3,000
  ]
  // 500 on 5,000 = 10%
  assert.deepEqual(spreadPrices(lines, 500), [1100, 3300])
  assert.equal(spreadShare(5000, 500), 0.1)
  // prices that carry 500 moved to carry 250, then back to none
  const carrying = [
    { quantity: 2, unitPrice: 1100 },
    { quantity: 1, unitPrice: 3300 },
  ]
  assert.deepEqual(rescalePrices(carrying, 500, 250), [1050, 3150])
  assert.deepEqual(rescalePrices(carrying, 500, 0), [1000, 3000])
  // nothing to scale: prices stay
  assert.deepEqual(rescalePrices([{ quantity: 0, unitPrice: 10 }], 0, 100), [10])
  assert.equal(amountInPrices({ zoneId: 1, amount: 300, inPrices: false }), 0)
  assert.equal(amountInPrices({ zoneId: 1, amount: 300, inPrices: true }), 300)
})

test("DC3. profit counts the real costs on the permits once any is entered, else the order's estimate", () => {
  const order = { delivery_zone_id: 1, delivery_cost: 300 }
  assert.deepEqual(deliveryCostForProfit(order, []), { amount: 300, source: "estimate" })
  assert.deepEqual(deliveryCostForProfit(order, [{ actual_delivery_cost: 250 }, { actual_delivery_cost: null }, { actual_delivery_cost: 100 }]), {
    amount: 350,
    source: "actual",
  })
  assert.deepEqual(deliveryCostForProfit({ delivery_zone_id: null, delivery_cost: null }, []), { amount: 0, source: "none" })
})

test("DC4. zones: everyone reads them; only the CEO / admin change them; a zone needs a name and a fair amount", async () => {
  const r = ruleFor("/api/delivery-zones")!
  assert.equal(allows(r, "GET", ["sales-rep"] as any), true)
  assert.equal(allows(r, "PUT", ["sales-rep"] as any), false)
  assert.equal(allows(r, "PUT", ["accountant"] as any), false)
  assert.equal(allows(r, "PUT", ["ceo"] as any), true)
  assert.equal(cleanZones([{ nameAr: "", nameEn: "" }]).ok, false)
  assert.equal(cleanZones([{ nameAr: "س", defaultAmount: -1 }]).ok, false)
  assert.equal(cleanZones([]).ok, false)
  const db = new FakeDb({ delivery_zones: ZONES.map((z) => ({ ...z })) })
  useDb(db)
  const got = await call(zonesRoute.GET as any, "GET")
  assert.equal(got.status, 200)
  assert.deepEqual(got.body.zones.map((z: any) => z.nameEn), ["Cairo", "Giza", "Outside Cairo"])
  assert.deepEqual(zoneFromRow(ZONES[2]), { id: 3, nameAr: "خارج القاهرة", nameEn: "Outside Cairo", defaultAmount: 1200, active: false, sortOrder: 3 })
})

test("DC5. a quotation saves its delivery, and approving it carries the delivery to the sales order", async () => {
  const db = new FakeDb({ sales_quotations: [], sales_quotation_items: [] })
  db.rpcHandlers.generate_quotation_number = () => "Q-AUTO-1"
  useDb(db)
  const made = await call(quotationRoute.POST as any, "POST", {
    customer_name: "Test Customer",
    items: [{ product_name: "Pump", quantity: 1, unit_price: 1100 }],
    delivery_zone_id: 1,
    delivery_cost: 100,
    delivery_in_prices: true,
  })
  assert.ok(made.status < 300, JSON.stringify(made.body))
  const q = db.tables.sales_quotations.at(-1)!
  assert.deepEqual([q.delivery_zone_id, q.delivery_cost, q.delivery_in_prices], [1, 100, true])
  const bad = await call(quotationRoute.POST as any, "POST", { customer_name: "Test Customer", items: [{ product_name: "Pump", quantity: 1, unit_price: 1 }], delivery_zone_id: 1, delivery_cost: -1 })
  assert.equal(bad.status, 400)

  const db2 = new FakeDb({
    sales_quotations: [
      { id: 1, quotation_number: "Q-1", status: "sent", customer_id: 5, subtotal: 200, total: 228, net_total: 228, payment_type: "cash", payment_details: {}, order_date: new Date().toISOString().slice(0, 10), delivery_zone_id: 2, delivery_cost: 450, delivery_in_prices: false },
    ],
    sales_quotation_items: [{ id: 1, quotation_id: 1, line_no: 1, product_id: 7, product_name: "Product 7", quantity: 2, unit_price: 100, item_type: "inventory" }],
    sales_orders: [],
    sales_order_items: [], delivery_permits: [], delivery_permit_items: [], suppliers: [], accounts_receivable: [], po_requests: [], po_request_items: [],
    inventory: [{ inventory_id: 1, product_id: 7, warehouse_id: 1, quantity: 10, unit_cost: 50, is_returned: false }],
  })
  for (const x of db2.tables.sales_quotations) x.items = db2.tables.sales_quotation_items.filter((l) => l.quotation_id === x.id)
  db2.rpcHandlers.generate_so_number = () => "SO-AUTO-1"
  useDb(db2)
  const ok = await call(approveRoute.POST as any, "POST", { quotation_id: 1 })
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  const so = db2.tables.sales_orders.at(-1)!
  assert.deepEqual([so.delivery_zone_id, so.delivery_cost, so.delivery_in_prices], [2, 450, false])
})

test("DC6. the sales order's Edit window changes the delivery (own keys); other saves leave it alone; the list sends it", async () => {
  const soRoute = await import("../../app/api/sales-orders/route")
  const put = (body: any) => soRoute.PUT(new Request("http://t/api/sales-orders", { method: "PUT", body: JSON.stringify({ so_id: 1, ...body }) }))
  const db = new FakeDb({
    sales_orders: [{ so_id: 1, so_number: "SO-1", customer_id: 5, status: "approved", total: 114, subtotal: 100, discount_amount: 0, payment_type: "cash", delivery_zone_id: 1, delivery_cost: 300, delivery_in_prices: false }],
    customers: [{ customer_id: 5, customer_name: "Test Customer" }],
    sales_order_items: [], delivery_permits: [], delivery_permit_items: [], product_returns: [], return_items: [], invoice_delivery_permits: [], accounts_receivable: [],
  })
  useDb(db)
  let r = await put({ notes: "just a note" })
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()))
  assert.deepEqual([db.tables.sales_orders[0].delivery_zone_id, db.tables.sales_orders[0].delivery_cost], [1, 300])
  r = await put({ delivery_zone_id: 2, delivery_cost: 450, delivery_in_prices: false })
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()))
  assert.deepEqual([db.tables.sales_orders[0].delivery_zone_id, db.tables.sales_orders[0].delivery_cost], [2, 450])
  r = await put({ delivery_zone_id: null })
  assert.equal(r.status, 200)
  assert.equal(db.tables.sales_orders[0].delivery_zone_id, null)
  assert.equal((await put({ delivery_zone_id: 1, delivery_cost: "lots" })).status, 400)
  // once the order has a delivery permit the delivery is locked; sending it unchanged is fine
  db.tables.sales_orders[0].delivery_zone_id = 1
  db.tables.sales_orders[0].delivery_cost = 300
  db.tables.delivery_permits.push({ permit_id: 1, permit_no: "DP-1", sales_order_id: 1, status: "PRINTED" })
  r = await put({ delivery_zone_id: 2, delivery_cost: 450, delivery_in_prices: false })
  assert.equal(r.status, 409)
  assert.equal((await r.json()).code, "DELIVERY_LOCKED")
  assert.equal(db.tables.sales_orders[0].delivery_zone_id, 1)
  r = await put({ delivery_zone_id: 1, delivery_cost: 300, delivery_in_prices: false, notes: "ok" })
  assert.equal(r.status, 200, JSON.stringify(await r.clone().json()))
  // the Edit window sends its own key; the shared save function passes it on, and never from a plain copy of the order
  const ctx = src("lib/app-context.tsx")
  assert.match(ctx, /extended\.editDelivery !== undefined\) Object\.assign\(payload, extended\.editDelivery\)/)
  const dialog = src("components/sales-order/edit-approved-order-dialog.tsx")
  assert.match(dialog, /editDelivery: deliveryFields\(delivery\)/)
  assert.match(dialog, /disabled=\{hasDeliveryHistory\}/)
  assert.match(src("app/api/sales-orders/route.ts"), /delivery: choiceFromRow\(order\)/)
})

test("DC7. the real cost on a permit: accountant / CEO / admin only; cleared with an empty box; the order's profit uses it", async () => {
  for (const path of ["/api/delivery-permits/delivery-cost", "/api/delivery-permits/delivery-cost/report"]) {
    const r = ruleFor(path)!
    assert.equal(r.prefix, "/api/delivery-permits/delivery-cost", path)
    for (const role of ["sales-rep", "warehouse-rep", "po-rep", "maintenance"]) {
      assert.equal(allows(r, "GET", [role] as any), false, `${path} ${role}`)
      assert.equal(allows(r, "PUT", [role] as any), false, `${path} ${role}`)
    }
    assert.equal(allows(r, "PUT", ["accountant"] as any), true)
    assert.equal(allows(r, "GET", ["ceo"] as any), true)
  }
  assert.deepEqual(cleanActualCost(""), { ok: true, value: null })
  assert.deepEqual(cleanActualCost("275.555"), { ok: true, value: 275.56 })
  assert.equal(cleanActualCost(-1).ok, false)
  assert.equal(cleanActualCost("abc").ok, false)

  const db = new FakeDb({
    users: [{ user_id: 4, name: "Test Accountant" }],
    delivery_zones: ZONES.map((z) => ({ ...z })),
    sales_orders: [{ so_id: 1, so_number: "SO-1", total: 1000, delivery_zone_id: 1, delivery_cost: 300, delivery_in_prices: true }],
    sales_order_items: [],
    delivery_permits: [
      { permit_id: 10, permit_no: "DP-10", sales_order_id: 1, status: "APPROVED" },
      { permit_id: 11, permit_no: "DP-11", sales_order_id: 1, status: "PRINTED" },
    ],
  })
  useDb(db)
  let view = (await readPermitDeliveryCost(db, 10))!
  assert.deepEqual(
    [view.actual, view.zoneId, view.zoneNameEn, view.estimate, view.inPrices, view.orderCost],
    [null, 1, "Cairo", 300, true, { amount: 300, source: "estimate" }],
  )
  assert.equal((await soProfit(db, 1))!.deliveryCost, 300)

  const saved = await call(costRoute.PUT as any, "PUT", { permitId: 10, amount: "250" })
  assert.equal(saved.status, 200, JSON.stringify(saved.body))
  assert.equal(db.tables.delivery_permits[0].actual_delivery_cost, 250)
  assert.ok(db.tables.delivery_permits[0].actual_delivery_cost_at)
  assert.deepEqual(saved.body.orderCost, { amount: 250, source: "actual" })
  const profit = (await soProfit(db, 1))!
  assert.deepEqual([profit.deliveryCost, profit.deliverySource, profit.cost, profit.profit], [250, "actual", 250, 750])

  assert.equal((await call(costRoute.PUT as any, "PUT", { permitId: 10, amount: -3 })).status, 400)
  assert.equal((await call(costRoute.PUT as any, "PUT", { permitId: 99, amount: 1 })).status, 404)
  assert.equal((await call(costRoute.PUT as any, "PUT", { amount: 1 })).status, 400)
  const got = await call(costRoute.GET as any, "GET", undefined, "http://test.local/api/delivery-permits/delivery-cost?permitId=10")
  assert.equal(got.status, 200)
  assert.equal(got.body.actual, 250)

  const cleared = await savePermitDeliveryCost(db, 10, "", 4)
  assert.equal(cleared.ok, true)
  assert.deepEqual(
    [db.tables.delivery_permits[0].actual_delivery_cost, db.tables.delivery_permits[0].actual_delivery_cost_by, db.tables.delivery_permits[0].actual_delivery_cost_at],
    [null, null, null],
  )
  // the box is on the permit details window, for the people who approve permits only
  const mod = src("components/modules/delivery-permits-module.tsx")
  assert.match(mod, /\{canApprove && selectedPermit && <PermitDeliveryCostBox permitId=\{selectedPermit\.id\} \/>\}/)
})

test("DC8. estimate against real cost, by zone: only orders that have a real cost are compared", async () => {
  const zones = ZONES.map(zoneFromRow)
  const rows = zoneReport(
    [
      { so_id: 1, delivery_zone_id: 1, delivery_cost: 300 },
      { so_id: 2, delivery_zone_id: 1, delivery_cost: 300 },
      { so_id: 3, delivery_zone_id: 2, delivery_cost: 450 },
      { so_id: 4, delivery_zone_id: null, delivery_cost: null },
    ],
    [
      { sales_order_id: 1, actual_delivery_cost: 200 },
      { sales_order_id: 1, actual_delivery_cost: 150 },
      { sales_order_id: 3, actual_delivery_cost: 400 },
    ],
    zones,
  )
  assert.deepEqual(rows.map((r) => [r.nameEn, r.orders, r.estimate, r.withReal, r.estimateOfReal, r.real, r.difference]), [
    ["Cairo", 2, 600, 1, 300, 350, 50],
    ["Giza", 1, 450, 1, 450, 400, -50],
  ])

  const db = new FakeDb({
    delivery_zones: ZONES.map((z) => ({ ...z })),
    sales_orders: [
      { so_id: 1, order_date: "2027-01-05", status: "approved", delivery_zone_id: 1, delivery_cost: 300 },
      { so_id: 2, order_date: "2027-01-06", status: "cancelled", delivery_zone_id: 1, delivery_cost: 300 },
      { so_id: 3, order_date: "2026-11-01", status: "approved", delivery_zone_id: 2, delivery_cost: 450 },
    ],
    delivery_permits: [{ permit_id: 1, sales_order_id: 1, actual_delivery_cost: 320 }],
  })
  useDb(db)
  const got = await call(reportRoute.GET as any, "GET", undefined, "http://test.local/api/delivery-permits/delivery-cost/report?from=2027-01-01&to=2027-01-31")
  assert.equal(got.status, 200, JSON.stringify(got.body))
  assert.deepEqual(got.body.rows.map((r: any) => [r.nameEn, r.orders, r.real, r.difference]), [["Cairo", 1, 320, 20]])
  const bad = await call(reportRoute.GET as any, "GET", undefined, "http://test.local/api/delivery-permits/delivery-cost/report?from=2027-02-01&to=2027-01-01")
  assert.equal(bad.status, 400)
})

test("DC9. screens: the approval window and the quotation screen save the delivery; the customer's papers never show it", () => {
  const approve = src("components/sales-quotation/approve-convert-quotation-dialog.tsx")
  assert.match(approve, /<DeliveryFields/)
  assert.match(approve, /delivery_in_prices: delivery\.zoneId !== null && delivery\.inPrices/)
  assert.match(src("components/modules/approve-sales-quotations-module.tsx"), /canEditZones=\{userRole === "ceo" \|\| userRole === "admin"\}/)
  assert.match(src("components/modules/sales-quotation-module.tsx"), /unit_price: linePrice\(index\)/)
  for (const f of ["lib/so-print-html.ts", "app/api/quotations/generate/route.ts", "app/api/delivery-permits/pdf/route.ts", "app/api/invoices/ar/[id]/pdf/route.ts"]) {
    assert.doesNotMatch(src(f), /delivery_cost|actual_delivery_cost/, f)
  }
})

test("DC10. the windows edit prices without the delivery; a removed line or a new quantity keeps the whole amount in the prices", () => {
  const choice = { zoneId: 1, amount: 500, inPrices: true }
  // saved: 2 × 1,100 and 1 × 3,300 carry 500 on 5,000 of goods
  const stored = [
    { quantity: 2, unitPrice: 1100 },
    { quantity: 1, unitPrice: 3300 },
  ]
  const base = basePrices(stored, choice)
  assert.deepEqual(base, [1000, 3000])
  const start = { base: stored.map((l, k) => ({ quantity: l.quantity, unitPrice: base[k] })), stored: stored.map((l) => l.unitPrice), choice }
  // nothing changed: the stored prices go back as they were
  assert.deepEqual(pricesToSave(start.base, choice, start), [1100, 3300])
  // the customer approved only the second line: it now carries the whole 500
  const one = pricesToSave([{ quantity: 1, unitPrice: 3000 }], choice, start)
  assert.deepEqual(one, [3500])
  // a new quantity: 1 × 1,000 + 1 × 3,000 = 4,000, plus 500
  const moved = pricesToSave([{ quantity: 1, unitPrice: 1000 }, { quantity: 1, unitPrice: 3000 }], choice, start)
  assert.equal(Math.round(moved.reduce((s, p) => s + p, 0) * 100) / 100, 4500)
  // the switch off: plain prices
  assert.deepEqual(pricesToSave(start.base, { ...choice, inPrices: false }, start), [1000, 3000])
  // not in the prices: base = stored
  assert.deepEqual(basePrices(stored, { ...choice, inPrices: false }), [1100, 3300])
  // both windows save through it
  for (const f of ["components/sales-quotation/approve-convert-quotation-dialog.tsx", "components/sales-order/edit-approved-order-dialog.tsx"]) {
    assert.match(src(f), /pricesToSave\(/, f)
    assert.match(src(f), /basePrices\(/, f)
  }
})
