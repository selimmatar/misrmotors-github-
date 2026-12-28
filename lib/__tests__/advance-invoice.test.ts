// Advance invoice (owner 2026-12-21: "make an invoice ... without having a delivery permit ... get the money first and
// then we deliver"): an invoice made from the sales order for chosen lines and quantities. Its lines are stored in
// ar_invoice_lines (so_item_id, product_id; scripts/sql/2026-12-21-advance-invoice-lines.sql).
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb, type Row } from "./fake-db"
import { useDb } from "./route-harness"
import {
  billedLinesForInvoice, createAdvanceInvoice, createDpInvoices, evaluateAdvanceInvoice, loadSoInvoicingState, overBilledValue,
} from "../invoicing"
import { validateSoEdit } from "../so-edit"
import * as advanceRoute from "../../app/api/accounts-receivable/create-advance/route"
import { installReissueRpcs } from "../../scripts/sql/2026-11-15-eta-step2.fake"
import { advanceOptions } from "../invoicing"

// 10 pumps at 100 (stock item 100) + one installation at 500 (no product); no discount; 14 % VAT per line.
function orderDb(opts: { status?: string; permits?: Row[]; permitItems?: Row[]; invoices?: Row[]; links?: Row[]; lines?: Row[]; returns?: Row[]; returnItems?: Row[] } = {}) {
  const db = new FakeDb({
    sales_orders: [{ so_id: 1, so_number: "SO-ADV-1", customer_id: 5, status: opts.status ?? "accountant_approved", total: 1710, subtotal: 1500, discount_amount: 0, payment_type: "cash" }],
    customers: [{ customer_id: 5, customer_name: "C" }],
    products: [{ product_id: 100, product_name: "Pump" }],
    sales_order_items: [
      { so_item_id: 11, so_id: 1, product_id: 100, outsourced_name: null, quantity: 10, unit_price: 100, total: 1000 },
      { so_item_id: 12, so_id: 1, product_id: null, outsourced_name: "Installation", quantity: 1, unit_price: 500, total: 500 },
    ],
    delivery_permits: opts.permits || [],
    delivery_permit_items: opts.permitItems || [],
    invoice_delivery_permits: opts.links || [],
    accounts_receivable: opts.invoices || [],
    ar_invoice_lines: opts.lines || [],
    product_returns: opts.returns || [],
    return_items: opts.returnItems || [],
  })
  db.jitter = false
  return db
}
const pumpPermit = (qty: number, status = "APPROVED") => ({
  permits: [{ permit_id: 1, permit_no: "DP-1", sales_order_id: 1, status }],
  permitItems: [{ item_id: 1, permit_id: 1, product_id: 100, item_name_snapshot: "Pump", quantity: qty, unit_price: 100, total: qty * 100 }],
})

test("AI1. an advance invoice bills the chosen lines: amount per line with VAT, lines stored with order line and product", async () => {
  const db = orderDb()
  const res = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 4 }, { soItemId: 12, quantity: 1 }])
  assert.equal(res.status, 200, JSON.stringify(res.body))
  const inv = db.tables.accounts_receivable[0]
  assert.equal(inv.so_id, 1)
  assert.equal(inv.amount, 1026) // (400 + 500) x 1.14
  assert.equal((db.tables.invoice_delivery_permits || []).length, 0, "no delivery permit")
  const lines = db.tables.ar_invoice_lines.map((l) => [l.line_no, l.description, l.quantity, l.unit_price, l.so_item_id, l.product_id])
  assert.deepEqual(lines, [[1, "Pump", 4, 100, 11, 100], [2, "Installation", 1, 500, 12, null]])
  // the stored lines are what the e-invoice and the print bill
  const state = (await loadSoInvoicingState(db, 1))!
  const billed = billedLinesForInvoice(state, state.invoices[0], { merge: false }).map((b) => [b.line.name, b.line.quantity, b.line.unitPrice, b.productId])
  assert.deepEqual(billed, [["Pump", 4, 100, 100], ["Installation", 1, 500, null]])
})

test("AI2. per item, everything invoiced never passes what was ordered", async () => {
  const db = orderDb()
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 4 }])).status, 200)
  const over = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 7 }])
  assert.equal(over.status, 409)
  assert.match(over.body.error, /only 6 of 10/)
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 6 }])).status, 200)
  assert.equal(db.tables.accounts_receivable.length, 2)
  assert.equal(overBilledValue((await loadSoInvoicingState(db, 1))!), 0)
})

test("AI3. bad requests are refused in plain words; nothing is created", async () => {
  const db = orderDb()
  for (const [req, re] of [
    [[], /Choose at least one item/],
    [[{ soItemId: 99, quantity: 1 }], /not on sales order SO-ADV-1/],
    [[{ soItemId: 11, quantity: 0 }], /above 0/],
    [[{ soItemId: 11, quantity: 11 }], /the order line has 10/],
    [[{ soItemId: 11, quantity: 1 }, { soItemId: 11, quantity: 1 }], /listed twice/],
  ] as const) {
    const res = await createAdvanceInvoice(db, 1, req as any)
    assert.ok(res.status >= 400, JSON.stringify(req))
    assert.match(res.body.error, re)
  }
  const pending = await createAdvanceInvoice(orderDb({ status: "pending" }), 1, [{ soItemId: 11, quantity: 1 }])
  assert.equal(pending.status, 409)
  assert.match(pending.body.error, /only an approved sales order/)
  assert.equal(db.tables.accounts_receivable.length, 0)
})

test("AI4. once the order has an advance invoice, its delivery permits are not invoiced (invoice the rest from the order)", async () => {
  const db = orderDb(pumpPermit(10))
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 4 }])).status, 200)
  const dp = await createDpInvoices(db, [1])
  assert.equal(dp.status, 409)
  assert.match(dp.body.error, /has an advance invoice .* from the sales order/)
  // the rest is invoiced from the order
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 6 }])).status, 200)
})

test("AI5. after a permit invoice, an advance invoice bills only what is left", async () => {
  const db = orderDb(pumpPermit(5))
  assert.equal((await createDpInvoices(db, [1])).status, 200)
  const over = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 6 }])
  assert.equal(over.status, 409)
  assert.match(over.body.error, /only 5 of 10/)
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 5 }, { soItemId: 12, quantity: 1 }])).status, 200)
})

test("AI6. an old whole-order invoice (no lines) still means invoiced in full: no advance, no permit invoice", async () => {
  const db = orderDb({ ...pumpPermit(10), invoices: [{ invoice_id: 7, invoice_number: "INV-OLD", so_id: 1, amount: 1710, status: "pending", created_at: "2026-10-01T00:00:00Z" }] })
  const adv = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 1 }])
  assert.equal(adv.status, 409)
  assert.match(adv.body.error, /invoiced in full/)
  const dp = await createDpInvoices(db, [1])
  assert.equal(dp.status, 409)
  assert.match(dp.body.error, /invoiced in full/)
})

test("AI7. before the database update is applied: refused, nothing left behind", async () => {
  const db = orderDb()
  db.missingColumns.ar_invoice_lines = ["so_item_id", "product_id"]
  const res = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 1 }])
  assert.equal(res.status, 503)
  assert.match(res.body.error, /database update for advance invoices/)
  assert.equal(db.tables.accounts_receivable.length, 0)
  assert.equal(db.tables.ar_invoice_lines.length, 0)
  // and the order still loads (no advance lines)
  assert.ok(await loadSoInvoicingState(db, 1))
})

test("AI8. the value check: an order discount is applied to the advance lines like a permit invoice", async () => {
  const db = orderDb()
  db.tables.sales_orders[0].discount_amount = 150 // 10 %
  db.tables.sales_orders[0].total = 1539
  const state = (await loadSoInvoicingState(db, 1))!
  const v = evaluateAdvanceInvoice(state, [{ soItemId: 11, quantity: 10 }], new Map([[100, "Pump"]]))
  assert.ok(v.ok)
  assert.equal((v as any).newValue, 1026) // 1000 less 10 % = 900, x 1.14
})

test("AI9. a sales-order edit may not lower or reprice a line billed on an advance invoice", async () => {
  const db = orderDb()
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 4 }])).status, 200)
  const items = (qty: number, price = 100) => [
    { id: 11, productId: 100, productName: "Pump", quantity: qty, unitPrice: price },
    { id: 12, outsourcedName: "Installation", quantity: 1, unitPrice: 500 },
  ]
  const lower = await validateSoEdit(db, 1, { items: items(3) })
  assert.equal(lower.ok, false)
  assert.match((lower as any).error, /billed on advance invoice/)
  const reprice = await validateSoEdit(db, 1, { items: items(10, 90) })
  assert.equal(reprice.ok, false)
  assert.match((reprice as any).error, /price cannot be changed/)
  assert.equal((await validateSoEdit(db, 1, { items: items(12) })).ok, true, "raising the quantity is fine")
})

test("AI9b. a line priced from its total (unit price 0 or empty) can still be edited when its price stays the same", async () => {
  const db = orderDb()
  db.tables.sales_order_items.push({ so_item_id: 13, so_id: 1, product_id: null, outsourced_name: "Survey", quantity: 3, unit_price: 0, total: 1000 })
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 13, quantity: 3 }])).status, 200)
  const items = (survey: any) => [
    { id: 11, productId: 100, productName: "Pump", quantity: 10, unitPrice: 100 },
    { id: 12, outsourcedName: "Installation", quantity: 1, unitPrice: 500 },
    { id: 13, outsourcedName: "Survey", quantity: 3, ...survey },
  ]
  assert.equal((await validateSoEdit(db, 1, { items: items({ unitPrice: 0, total: 1000 }) })).ok, true, "unit price 0, same total")
  assert.equal((await validateSoEdit(db, 1, { items: items({ unitPrice: "", total: 1000 }) })).ok, true, "empty unit price, same total")
  assert.equal((await validateSoEdit(db, 1, { items: items({ unitPrice: 333.33, total: 1000 }) })).ok, true, "the rounded price of the same line")
  const changed = await validateSoEdit(db, 1, { items: items({ unitPrice: 0, total: 900 }) })
  assert.equal(changed.ok, false, "a new total is a new price")
  assert.match((changed as any).error, /price cannot be changed/)
})

test("AI9c. an order line with neither product nor name can be advance-invoiced, and only up to its quantity", async () => {
  const db = orderDb()
  db.tables.sales_order_items.push({ so_item_id: 14, so_id: 1, product_id: null, outsourced_name: null, quantity: 2, unit_price: 200, total: 400 })
  const res = await createAdvanceInvoice(db, 1, [{ soItemId: 14, quantity: 1 }])
  assert.equal(res.status, 200, JSON.stringify(res.body))
  const line = db.tables.ar_invoice_lines.find((l) => l.so_item_id === 14)!
  assert.deepEqual([line.quantity, line.unit_price, line.product_id], [1, 200, null])
  // the second one is still there to invoice; a third is not
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 14, quantity: 2 }])).status, 409)
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 14, quantity: 1 }])).status, 200)
  // the order can still be edited, and the billed line still may not go below what was billed
  const items = (qty: number) => [
    { id: 11, productId: 100, productName: "Pump", quantity: 10, unitPrice: 100 },
    { id: 12, outsourcedName: "Installation", quantity: 1, unitPrice: 500 },
    { id: 14, quantity: qty, unitPrice: 200 },
  ]
  assert.equal((await validateSoEdit(db, 1, { items: items(2) })).ok, true, JSON.stringify(await validateSoEdit(db, 1, { items: items(2) })))
  assert.equal((await validateSoEdit(db, 1, { items: items(1) })).ok, false)
})

test("AI10. the route: accountant posts so_id and lines; bad input is a 400", async () => {
  const db = orderDb()
  useDb(db)
  const post = (body: any) => advanceRoute.POST(new Request("http://test.local/api/accounts-receivable/create-advance", { method: "POST", body: JSON.stringify(body) }))
  assert.equal((await post({ so_id: "x", lines: [] })).status, 400)
  assert.equal((await post({ so_id: 1, lines: [] })).status, 400)
  const ok = await post({ so_id: 1, lines: [{ so_item_id: 11, quantity: 2 }] })
  assert.equal(ok.status, 200)
  assert.equal((await ok.json()).advance, true)
})

test("AI11. the window shows what is left per line, after permit and advance invoices", async () => {
  const db = orderDb(pumpPermit(3))
  assert.equal((await createDpInvoices(db, [1])).status, 200)
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 2 }])).status, 200)
  useDb(db)
  const res = await advanceRoute.GET(new Request("http://test.local/api/accounts-receivable/create-advance?so_id=1"))
  assert.equal(res.status, 200)
  const body = await res.json()
  assert.deepEqual(body.lines.map((l: any) => [l.soItemId, l.name, l.ordered, l.left, l.unitPrice]), [[11, "Pump", 10, 5, 100], [12, "Installation", 1, 1, 500]])
})

test("AI12. two order lines of the same product: each line is billed at its own price, up to its own quantity", async () => {
  const db = orderDb()
  // a second pump line at 80: 10 x Pump @ 100 (line 11) and 5 x Pump @ 80 (line 13)
  db.tables.sales_order_items.push({ so_item_id: 13, so_id: 1, product_id: 100, outsourced_name: null, quantity: 5, unit_price: 80, total: 400 })
  Object.assign(db.tables.sales_orders[0], { subtotal: 1900, total: 2166 })
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 13, quantity: 5 }])).status, 200)
  const again = await createAdvanceInvoice(db, 1, [{ soItemId: 13, quantity: 1 }])
  assert.equal(again.status, 409)
  assert.match(again.body.error, /only 0 of 5 on this order line/)
  const left = advanceOptions((await loadSoInvoicingState(db, 1))!, new Map([[100, "Pump"]])).map((o) => [o.soItemId, o.left])
  assert.deepEqual(left, [[11, 10], [12, 1], [13, 0]])
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 10 }])).status, 200)
})

test("AI13. a permit invoice under correction can still be reissued from its permits after an advance invoice", async () => {
  const db = orderDb(pumpPermit(4))
  installReissueRpcs(db)
  for (const t of ["customer_payments", "payment_schedules", "customer_credits", "balance_entries", "workflow_events", "eta_documents"]) db.tables[t] = db.tables[t] || []
  assert.equal((await createDpInvoices(db, [1])).status, 200)
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 6 }])).status, 200)
  // the permit invoice is reversed on the portal and opened for correction
  const dpInv = db.tables.accounts_receivable.find((r) => r.source_delivery_permit_id === 1)!
  Object.assign(dpInv, { status: "replaced", replaced_by_invoice_id: null })
  const res = await createDpInvoices(db, [1])
  assert.equal(res.status, 200, JSON.stringify(res.body))
  assert.equal(res.body.replacesInvoiceId, dpInv.invoice_id)
  // still no double billing: a further pump on the order is refused
  assert.equal((await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 1 }])).status, 409)
})

test("AI14. only approved orders: quotations and orders awaiting approval are refused by the server", async () => {
  for (const status of ["pending_accountant", "pending_ceo", "draft_quotation", "approved_quotation", "pending", "cancelled"]) {
    const db = orderDb({ status })
    const res = await createAdvanceInvoice(db, 1, [{ soItemId: 11, quantity: 1 }])
    assert.equal(res.status, 409, status)
    assert.equal((db.tables.accounts_receivable || []).length, 0)
  }
  for (const status of ["accountant_approved", "ready_for_delivery", "delivered"]) {
    assert.equal((await createAdvanceInvoice(orderDb({ status }), 1, [{ soItemId: 11, quantity: 1 }])).status, 200, status)
  }
})
