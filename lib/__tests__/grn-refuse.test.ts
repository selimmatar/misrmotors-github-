// Owner report 2026-11-25: "Reject receipt" did nothing (an approved PO cannot become "rejected"); after a partial
// receipt the receiving card still showed the full quantities. Decision: reject = refuse this delivery, PO stays open.
import { useDb } from "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FakeDb } from "./fake-db"
import { allows, ruleFor } from "../auth/permissions"
import { linkedSalesOrderLabels } from "../po-linked-so"
import * as refuseRoute from "../../app/api/goods-receipts/refuse/route"

const REPO = process.env.REPO_ROOT || process.cwd()
const rq = (body: unknown, role = "warehouse-rep"): any =>
  new Request("http://test.local/api/goods-receipts/refuse", { method: "POST", headers: { "content-type": "application/json", "x-mm-roles": role, "x-mm-user-id": "7" }, body: JSON.stringify(body) })

function db() {
  const d = new FakeDb({
    users: [{ user_id: 7 }],
    purchase_orders: [
      { po_id: 1, po_number: "PO-1", status: "approved", total: 500 },
      { po_id: 2, po_number: "PO-2", status: "partially_received", total: 900 },
      { po_id: 3, po_number: "PO-3", status: "pending", total: 100 },
    ],
    workflow_events: [],
  })
  d.jitter = false
  useDb(d)
  return d
}

test("GR1. refusing a delivery: reason saved as a PO note and a history event; the order stays open; money untouched", async () => {
  const d = db()
  const res = await refuseRoute.POST(rq({ id: 1, reason: "Damaged boxes" }))
  assert.equal(res.status, 200)
  assert.deepEqual(await res.json(), { ok: true, poNumber: "PO-1", status: "approved" })
  assert.equal(d.tables.purchase_orders[0].status, "approved")
  assert.equal(d.tables.purchase_orders[0].total, 500)
  const notes = d.tables.workflow_events.filter((e) => e.event_type === "NOTE")
  assert.equal(notes.length, 1)
  assert.equal(notes[0].entity_type, "PURCHASE_ORDER")
  assert.equal(notes[0].entity_id, 1)
  assert.match(notes[0].notes, /Damaged boxes/)
  assert.equal(notes[0].performed_by, 7)
  assert.equal(d.tables.workflow_events.filter((e) => e.event_type === "DELIVERY_REFUSED").length, 1)
  assert.equal((await refuseRoute.POST(rq({ id: 2, reason: "Wrong item" }))).status, 200, "a partly received order too")
})

test("GR2. refused: no reason, unknown order, an order not waiting for goods; nothing written", async () => {
  const d = db()
  assert.equal((await refuseRoute.POST(rq({ id: 1, reason: "  " }))).status, 400)
  assert.equal((await refuseRoute.POST(rq({ id: 99, reason: "x" }))).status, 404)
  assert.equal((await refuseRoute.POST(rq({ id: 3, reason: "x" }))).status, 409)
  assert.equal(d.tables.workflow_events.length, 0)
})

test("GR3. the warehouse may refuse (goods-receipts rule); sales may not", () => {
  const rule = ruleFor("/api/goods-receipts/refuse")!
  assert.equal(allows(rule, "POST", ["warehouse-rep"] as any), true)
  assert.equal(allows(rule, "POST", ["sales-rep"] as any), false)
  // owner 2026-12-30: the accountant sees the goods receipt tab and may receive and refuse
  assert.equal(allows(rule, "POST", ["accountant"] as any), true)
  assert.equal(allows(ruleFor("/api/goods-receipts")!, "POST", ["accountant"] as any), true)
  assert.equal(allows(ruleFor("/api/goods-receipts")!, "POST", ["po-rep"] as any), false)
})

test("GR4. the screen calls the refuse route and reports failures; the card shows only what is still to come", () => {
  const src = readFileSync(join(REPO, "components/modules/goods-receipt-module.tsx"), "utf8")
  assert.match(src, /fetch\("\/api\/goods-receipts\/refuse"/)
  assert.ok(!/status: "rejected" as const/.test(src), "no longer tries to set an approved PO to rejected")
  assert.match(src, /if \(!res\.ok\) \{\s*alert\(fill\(t\("gr\.refuse-failed"\)/)
  assert.match(src, /const left = Math\.max\(0, ordered - received\)\s*if \(received > 0 && left <= 0\) return null/)
  assert.match(src, /setReceivedVersion\(\(v\) => v \+ 1\)/, "refreshed after receiving")
})

// owner 2026-12-30: "prices should be removed from goods receipt, and if this grn was made for a certain sales order,
// the sales order and customer name should be mentioned"
test("GR5. the goods receipt screen shows no prices, and names the sales order and customer", () => {
  const src = readFileSync(join(REPO, "components/modules/goods-receipt-module.tsx"), "utf8")
  assert.ok(!/<Money\b/.test(src), "no money amounts")
  assert.ok(!/po\.total|item\.total|gr\.egp-per|common\.egp/.test(src), "no PO total, line total or price per unit")
  assert.equal((src.match(/linkedSalesOrderLabels\((po|selectedPOForPhotos), salesOrders\)/g) || []).length >= 2, true, "on the card and in the receive window")
  const tracking = readFileSync(join(REPO, "components/modules/goods-receipt-tracking-module.tsx"), "utf8")
  assert.match(tracking, /linkedSalesOrderLabels\(po, salesOrders\)/, "and on each received GRN")
  assert.ok(!/<Money\b|unitCost/.test(tracking), "the tracking list shows no prices either")
})

test("GR6. linkedSalesOrderLabels: each sales order once, with its customer; from the lines or the price request", () => {
  const sos = [
    { id: "5", soNumber: "SO-0005", customerName: "Customer A" },
    { id: "9", soNumber: "SO-0009", customerName: "" },
  ]
  assert.deepEqual(linkedSalesOrderLabels({ items: [{ sourceSoId: "5" }, { sourceSoId: "5" }, { sourceSoId: "" }] }, sos), ["SO-0005 · Customer A"])
  assert.deepEqual(linkedSalesOrderLabels({ items: [{ source_so_id: 9 }], poRequestSoId: "5" }, sos), ["SO-0009", "SO-0005 · Customer A"])
  assert.deepEqual(linkedSalesOrderLabels({ items: [{ sourceSoId: "77" }] }, sos), [], "an order not in the list is left out")
  assert.deepEqual(linkedSalesOrderLabels({ items: [] }, sos), [])
  assert.deepEqual(linkedSalesOrderLabels(undefined, sos), [])
})
