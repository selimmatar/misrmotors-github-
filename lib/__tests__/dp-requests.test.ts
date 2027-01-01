// Delivery permit requests (owner-approved 2026-12-30, "B ok"): the CEO asks the accountant to make a delivery permit
// for some items of a sales order; the accountant sees it on the home page and makes the permit, which closes it.
// Real route handlers on the in-memory FakeDb (route-harness.ts).
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb, type Row } from "./fake-db"
import { call, useDb } from "./route-harness"
import { checkDpRequest, leftAfterPermit, lineRemaining, requestedStart } from "../dp-requests"
import { allows, ruleFor } from "../auth/permissions"
import * as requestsRoute from "../../app/api/dp-requests/route"
import * as dpRoute from "../../app/api/delivery-permits/route"

function seed(extra: Record<string, Row[]> = {}) {
  const db = new FakeDb({
    users: [{ user_id: 6, full_name: "Test CEO", username: "ceo" }],
    sales_orders: [
      { so_id: 1, so_number: "SO-T-1", customer_id: 5, status: "accountant_approved", fulfillment_status: "PENDING", total: 1140, customers: { customer_name: "Test Customer" } },
      { so_id: 2, so_number: "SO-T-2", customer_id: 5, status: "pending", total: 100 },
    ],
    customers: [{ customer_id: 5, customer_name: "Test Customer" }],
    warehouses: [{ warehouse_id: 1 }],
    sales_order_items: [
      { so_item_id: 11, so_id: 1, product_id: 7, quantity: 10, unit_price: 100, total: 1000, item_type: "stock", products: { product_name: "Pump A" } },
      { so_item_id: 12, so_id: 1, product_id: null, outsourced_name: "Grease pump", quantity: 3, unit_price: 1500, total: 4500, item_type: "outsourced" },
      { so_item_id: 21, so_id: 2, product_id: 7, quantity: 1, unit_price: 100, total: 100, item_type: "stock" },
    ],
    delivery_permits: [],
    delivery_permit_items: [],
    dp_requests: [],
    inventory: [{ inventory_id: 100, product_id: 7, warehouse_id: 1, is_returned: false, quantity: 50, unit_cost: 50, reorder_point: 0 }],
    ...extra,
  })
  useDb(db)
  return db
}

/** call() with the roles the middleware would put on the request */
async function as(roles: string, handler: (req: any) => Promise<Response>, method: string, body?: unknown, url = "http://test.local/api/dp-requests") {
  const req = new Request(url, {
    method,
    headers: { "content-type": "application/json", "x-mm-roles": roles, "x-mm-user-id": "6" },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  })
  const res = await handler(req as any)
  return { status: res.status, body: await res.json().catch(() => null) }
}

test("who may use it: the accountant reads and marks done; asking and cancelling are the CEO's (and admin's)", async () => {
  const rule = ruleFor("/api/dp-requests")!
  assert.equal(rule.prefix, "/api/dp-requests")
  assert.equal(allows(rule, "GET", ["accountant"] as any), true)
  assert.equal(allows(rule, "GET", ["sales-rep"] as any), false)
  assert.equal(allows(rule, "POST", ["warehouse-rep"] as any), false)
  const db = seed()
  const body = { soId: 1, items: [{ soItemId: 11, quantity: 2 }] }
  assert.equal((await as("accountant", requestsRoute.POST, "POST", body)).status, 403, "the accountant cannot ask")
  assert.equal(db.tables.dp_requests.length, 0)
  assert.equal((await as("ceo", requestsRoute.POST, "POST", body)).status, 200)
  assert.equal((await as("admin", requestsRoute.POST, "POST", body)).status, 200)
  const id = db.tables.dp_requests[0].request_id
  assert.equal((await as("accountant", requestsRoute.PATCH, "PATCH", { requestId: id, action: "cancel" })).status, 403, "the accountant cannot cancel")
  assert.equal(db.tables.dp_requests[0].status, "open")
})

test("the CEO's request: items of this order with whole quantities, a note and a wanted date; the accountant sees it", async () => {
  const db = seed()
  const r = await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 4 }, { soItemId: 12, quantity: 0 }], note: " Before Sunday ", wantedDate: "2027-01-03" })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const row = db.tables.dp_requests[0]
  assert.deepEqual([row.so_id, row.status, row.note, row.wanted_date, row.requested_by], [1, "open", "Before Sunday", "2027-01-03", 6])
  assert.deepEqual(row.items, [{ soItemId: 11, name: "Pump A", quantity: 4 }], "a line left at 0 is not asked for")
  const open = await call(requestsRoute.GET, "GET", undefined, "http://test.local/api/dp-requests")
  assert.equal(open.status, 200)
  assert.deepEqual(
    open.body.requests.map((q: any) => [q.soNumber, q.customerName, q.status, q.requestedBy, q.items.length]),
    [["SO-T-1", "Test Customer", "open", "Test CEO", 1]],
  )
  // refused: an order not approved yet, a line of another order, more than ordered, a part quantity, nothing, a bad date
  assert.equal((await as("ceo", requestsRoute.POST, "POST", { soId: 2, items: [{ soItemId: 21, quantity: 1 }] })).status, 409)
  for (const bad of [
    { soId: 1, items: [{ soItemId: 21, quantity: 1 }] },
    { soId: 1, items: [{ soItemId: 11, quantity: 11 }] },
    { soId: 1, items: [{ soItemId: 11, quantity: 1.5 }] },
    { soId: 1, items: [{ soItemId: 11, quantity: 1 }, { soItemId: 11, quantity: 1 }] },
    { soId: 1, items: [] },
    { soId: 1, items: [{ soItemId: 11, quantity: 1 }], wantedDate: "2027-02-30" },
    { soId: 1, items: [{ soItemId: 11, quantity: 1 }], note: "x".repeat(501) },
  ]) assert.equal((await as("ceo", requestsRoute.POST, "POST", bad)).status, 400, JSON.stringify(bad))
  assert.equal((await as("ceo", requestsRoute.POST, "POST", { soId: 99, items: [{ soItemId: 11, quantity: 1 }] })).status, 404)
  assert.equal(db.tables.dp_requests.length, 1)
})

test("saving the permit from the request closes it; another order's request or a closed one stays as it is", async () => {
  const db = seed()
  await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 2 }] })
  const id = db.tables.dp_requests[0].request_id
  const post = (extra: Row) =>
    call(dpRoute.POST, "POST", {
      salesOrderId: "1", customerId: "5", recipientName: "Contact", recipientPhone: "0100", deliveryAddress: "Cairo",
      items: [{ productId: "7", productName: "Pump A", quantity: 2, unitPrice: 100, total: 200 }],
      ...extra,
    })
  // a permit of another order never closes it
  db.tables.dp_requests.push({ request_id: 50, so_id: 2, items: [], status: "open" })
  const other = await post({ dpRequestId: 50 })
  assert.equal(other.status, 200)
  assert.equal(db.tables.dp_requests.find((r) => r.request_id === 50)!.status, "open")
  const made = await post({ dpRequestId: id })
  assert.equal(made.status, 200, JSON.stringify(made.body))
  const closed = db.tables.dp_requests.find((r) => r.request_id === id)!
  assert.deepEqual([closed.status, closed.permit_id], ["done", Number(made.body.id)])
  assert.ok(closed.done_at)
  // a permit made without the request leaves it open (the accountant marks it done, below)
  await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 1 }] })
  const second = db.tables.dp_requests.at(-1)!
  assert.equal((await post({})).status, 200)
  assert.equal(second.status, "open")
  // a bad or gone request id never stops the permit
  assert.equal((await post({ dpRequestId: "abc" })).status, 200)
  assert.equal((await post({ dpRequestId: 9999 })).status, 200)
})

test("owner 2027-01-02 (2 ok): a permit with only what could go keeps the request open for the rest; it closes when all went", async () => {
  const db = seed()
  await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 4 }, { soItemId: 12, quantity: 3 }] })
  const id = db.tables.dp_requests[0].request_id
  const post = (items: any[]) =>
    call(dpRoute.POST, "POST", { salesOrderId: "1", customerId: "5", recipientName: "Contact", recipientPhone: "0100", deliveryAddress: "Cairo", items, dpRequestId: id })
  // the pumps go now; the grease pumps have not arrived
  assert.equal((await post([{ productId: "7", productName: "Pump A", quantity: 4, unitPrice: 100, total: 400 }])).status, 200)
  let req = db.tables.dp_requests.find((r) => r.request_id === id)!
  assert.deepEqual([req.status, req.permit_id ?? null], ["open", null])
  assert.deepEqual(req.items, [{ soItemId: 12, name: "Grease pump", quantity: 3 }], "only what is still to go")
  // one grease pump arrived and went: 2 still asked for
  assert.equal((await post([{ productId: null, productName: "Grease pump", quantity: 1, unitPrice: 1500, total: 1500 }])).status, 200)
  req = db.tables.dp_requests.find((r) => r.request_id === id)!
  assert.deepEqual([req.status, req.items], ["open", [{ soItemId: 12, name: "Grease pump", quantity: 2 }]])
  // the last two: done, with this permit
  const last = await post([{ productId: null, productName: "Grease pump", quantity: 2, unitPrice: 1500, total: 3000 }])
  req = db.tables.dp_requests.find((r) => r.request_id === id)!
  assert.deepEqual([req.status, req.permit_id], ["done", Number(last.body.id)])
  // the rule on its own: a permit unit counts once, matched by product, else by name
  assert.deepEqual(
    leftAfterPermit(
      [{ soItemId: 1, name: "A", quantity: 2 }, { soItemId: 2, name: "A", quantity: 2 }, { soItemId: 3, name: "Lift", quantity: 1 }],
      [{ so_item_id: 1, product_id: 7, name: "A" }, { so_item_id: 2, product_id: 7, name: "A" }, { so_item_id: 3, product_id: null, name: "Lift" }],
      [{ productId: "7", name: "A", quantity: 3 }, { name: "Other", quantity: 1 }],
    ),
    [{ soItemId: 2, name: "A", quantity: 1 }, { soItemId: 3, name: "Lift", quantity: 1 }],
  )
})

test("the accountant can mark a request done (with one of the order's permits); the CEO can cancel; never deleted", async () => {
  const db = seed({ delivery_permits: [{ permit_id: 70, permit_no: "DP-70", sales_order_id: 1, status: "DRAFT" }, { permit_id: 71, permit_no: "DP-71", sales_order_id: 2, status: "DRAFT" }] })
  await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 2 }] })
  await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 12, quantity: 1 }] })
  const [a, b] = db.tables.dp_requests
  assert.equal((await as("accountant", requestsRoute.PATCH, "PATCH", { requestId: a.request_id, action: "done", permitId: 71 })).status, 400, "another order's permit")
  assert.equal(a.status, "open")
  const done = await as("accountant", requestsRoute.PATCH, "PATCH", { requestId: a.request_id, action: "done", permitId: 70 })
  assert.equal(done.status, 200, JSON.stringify(done.body))
  assert.deepEqual([a.status, a.permit_id], ["done", 70])
  assert.equal((await as("ceo", requestsRoute.PATCH, "PATCH", { requestId: a.request_id, action: "cancel" })).status, 409, "no longer open")
  assert.equal((await as("ceo", requestsRoute.PATCH, "PATCH", { requestId: b.request_id, action: "cancel" })).status, 200)
  assert.deepEqual([b.status, b.cancelled_by], ["cancelled", 6])
  assert.equal(db.tables.dp_requests.length, 2)
  const forOrder = await call(requestsRoute.GET, "GET", undefined, "http://test.local/api/dp-requests?soId=1")
  assert.deepEqual(forOrder.body.requests.map((r: any) => r.status).sort(), ["cancelled", "done"])
  assert.equal(forOrder.body.requests.find((r: any) => r.status === "done").permitNo, "DP-70")
  assert.deepEqual((await call(requestsRoute.GET, "GET", undefined, "http://test.local/api/dp-requests")).body.requests, [], "nothing open")
})

test("before the database update: the list is empty and asking says so", async () => {
  const db = seed()
  db.failOn["dp_requests:select"] = 'relation "dp_requests" does not exist'
  db.failCode["dp_requests:select"] = "42P01"
  db.failOn["dp_requests:insert"] = 'relation "dp_requests" does not exist'
  db.failCode["dp_requests:insert"] = "42P01"
  const list = await call(requestsRoute.GET, "GET", undefined, "http://test.local/api/dp-requests")
  assert.deepEqual([list.status, list.body.dbReady, list.body.requests], [200, false, []])
  const ask = await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 1 }] })
  assert.deepEqual([ask.status, ask.body.code], [409, "DB_UPDATE_NEEDED"])
})

test("lineRemaining / checkDpRequest / requestedStart", () => {
  const permits = [
    { items: [{ productId: "7", quantity: 4, returnedQuantity: 1 }, { itemNameSnapshot: "Grease pump", quantity: 1 }] },
    { items: [{ productId: "7", quantity: 2 }] },
  ]
  assert.deepEqual(lineRemaining({ productId: "7", quantity: 10 }, permits), { ordered: 10, planned: 5, remaining: 5, open: 5, outsourced: false, partlyReceived: false })
  // an outsourced line goes out only up to what has arrived; the CEO may still ask for the rest
  const grease = lineRemaining({ outsourcedName: "Grease pump", quantity: 3, receivedQuantity: 2 }, permits)
  assert.deepEqual([grease.planned, grease.remaining, grease.open, grease.partlyReceived], [1, 1, 2, true])
  assert.equal(lineRemaining({ outsourcedName: "Grease pump", quantity: 3, fulfilledAt: "2026-12-01" }, permits).remaining, 2)
  const lines = [{ so_item_id: 11, quantity: 10, name: "Pump A" }]
  assert.deepEqual(checkDpRequest({ items: [{ soItemId: "11", quantity: "3" }], wantedDate: "" }, lines), { ok: true, items: [{ soItemId: 11, name: "Pump A", quantity: 3 }], note: null, wantedDate: null })
  // the permit window starts at what was asked, never above what can go now; a line not asked for starts at 0
  const req = { items: [{ soItemId: 11, name: "Pump A", quantity: 3 }] }
  assert.equal(requestedStart(req, "11", 5), 3)
  assert.equal(requestedStart(req, 11, 2), 2)
  assert.equal(requestedStart(req, 12, 5), 0)
  assert.equal(requestedStart(null, 11, 5), null)
})

// ---------------------------------------------------------------- the CEO chat (owner 2026-12-30: "B ok")
import { runTool } from "../ai/ceo-tools"
import * as confirmRoute from "../../app/api/ai/ceo-chat/confirm/route"

test("chat: the CEO asks in words; the card names the order's lines; Confirm saves the request (never a permit)", async () => {
  const db = seed({
    delivery_permits: [{ permit_id: 70, permit_no: "DP-70", sales_order_id: 1, status: "DRAFT" }, { permit_id: 71, permit_no: "DP-71", sales_order_id: 1, status: "REJECTED" }],
    delivery_permit_items: [{ item_id: 1, permit_id: 70, product_id: 7, item_name_snapshot: "Pump A", quantity: 6 }, { item_id: 2, permit_id: 71, product_id: 7, item_name_snapshot: "Pump A", quantity: 4 }],
  })
  const ctx = { seesProfit: true } as any
  const one = await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "pump a", quantity: 3 }], note: "Before Sunday", wanted_date: "2027-01-03" }, ctx)
  const card: any = one.proposal
  assert.ok(card, JSON.stringify(one.result))
  assert.deepEqual([card.kind, card.soId, card.soNumber, card.customer, card.note, card.wantedDate], ["dp_request", 1, "SO-T-1", "Test Customer", "Before Sunday", "2027-01-03"])
  assert.deepEqual(card.items, [{ soItemId: 11, name: "Pump A", quantity: 3 }])
  // "everything that is left": 10 ordered − 6 on the draft permit (the rejected one does not count), and all 3 grease pumps
  const all: any = (await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", all_left: true }, ctx)).proposal
  assert.deepEqual(all.items, [{ soItemId: 11, name: "Pump A", quantity: 4 }, { soItemId: 12, name: "Grease pump", quantity: 3 }])
  // refused in words the chat can pass on
  assert.match(((await runTool(db as any, "propose_dp_request", { so_number: "SO-T-2", all_left: true }, ctx)).result as any).error, /not approved/)
  assert.match(((await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "drill", quantity: 1 }] }, ctx)).result as any).error, /No line "drill".*Pump A, Grease pump/)
  assert.match(((await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "pump", quantity: 1 }] }, ctx)).result as any).error, /Several lines/)
  assert.match(((await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "Pump A", quantity: 11 }] }, ctx)).result as any).error, /not valid/)
  assert.equal(db.tables.dp_requests.length, 0, "a card saves nothing")
  const url = "http://test.local/api/ai/ceo-chat/confirm"
  const ok = await as("ceo", confirmRoute.POST as any, "POST", { proposal: card }, url)
  assert.equal(ok.status, 200, JSON.stringify(ok.body))
  assert.equal(db.tables.dp_requests.length, 1)
  assert.deepEqual([db.tables.dp_requests[0].so_id, db.tables.dp_requests[0].requested_by, db.tables.dp_requests[0].items], [1, 6, [{ soItemId: 11, name: "Pump A", quantity: 3 }]])
  assert.equal(db.tables.delivery_permits.length, 2, "no permit is made")
  // a card whose order number no longer matches is refused
  assert.equal((await as("ceo", confirmRoute.POST as any, "POST", { proposal: { ...card, soNumber: "SO-OTHER" } }, url)).status, 400)
  assert.equal((await as("ceo", confirmRoute.POST as any, "POST", { proposal: { ...card, items: [] } }, url)).status, 400)
  assert.equal(db.tables.dp_requests.length, 1)
})

// ---------------------------------------------------------------- blanket orders and the edit window's due date
import * as soRoute from "../../app/api/sales-orders/route"
import { matchesBlanket } from "../blanket-order"
import { closedRequests, doneText, readDone } from "../../components/accountant-home/copy"
import { readFileSync } from "node:fs"
import { join } from "node:path"
const ROOT = process.env.REPO_ROOT || join(__dirname, "../../../..")
const src = (f: string) => readFileSync(join(ROOT, f), "utf8")

test("blanket orders: a label read with the order, ticked or unticked in the edit window, and a list filter", async () => {
  const db = seed()
  db.tables.sales_orders[0].is_blanket = true
  const list = await call(soRoute.GET as any, "GET")
  assert.equal(list.status, 200, JSON.stringify(list.body))
  const by = new Map(list.body.map((o: any) => [o.soNumber, o]))
  assert.deepEqual([(by.get("SO-T-1") as any).isBlanket, (by.get("SO-T-2") as any).isBlanket], [true, false], "an order without the column reads as not blanket")
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 1, isBlanket: false })).status, 200) // what the shared save sends for editIsBlanket
  assert.equal(db.tables.sales_orders[0].is_blanket, false)
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 2, isBlanket: true })).status, 200)
  assert.equal(db.tables.sales_orders[1].is_blanket, true)
  // an edit that does not send it leaves it (and an older database without the column never gets it written)
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 2, notes: "x" })).status, 200)
  assert.equal(db.tables.sales_orders[1].is_blanket, true)
  assert.deepEqual(
    [{ isBlanket: true }, { isBlanket: false }, {}].map((o) => ["ALL", "BLANKET", "NOT_BLANKET"].map((f) => matchesBlanket(o, f as any))),
    [[true, true, false], [true, false, true], [true, false, true]],
  )
  // the approval writes it only when ticked (so nothing changes for an unticked one)
  const approve = src("app/api/sales-quotations/approve/route.ts")
  assert.match(approve, /body\.isBlanket === true \? \{ is_blanket: true \} : \{\}/)
  const dialog = src("components/sales-quotation/approve-convert-quotation-dialog.tsx")
  assert.match(dialog, /isBlanket \? \{ isBlanket: true \} : \{\}/)
  const mod = src("components/modules/sales-order-module.tsx")
  assert.match(mod, /matchesBlanket\(order, blanketFilter\)/)
  assert.match(mod, /order\.isBlanket && <BlanketBadge/)
})

test("edit window: a single payment's due date is shown, changed and kept; an edit without it leaves it", async () => {
  const db = seed()
  Object.assign(db.tables.sales_orders[0], { payment_type: "cheque", payment_start_date: "2027-01-10", cheque_due_date: "2027-01-10" })
  const list = await call(soRoute.GET as any, "GET")
  assert.equal(list.body.find((o: any) => o.soNumber === "SO-T-1").paymentDetails.dueDate, "2027-01-10")
  // editing only the notes keeps the agreed date
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 1, notes: "call first" })).status, 200)
  assert.deepEqual([db.tables.sales_orders[0].payment_start_date, db.tables.sales_orders[0].cheque_due_date], ["2027-01-10", "2027-01-10"])
  // the window changes it: a cheque's date moves with it
  const moved = await call(soRoute.PUT as any, "PUT", { so_id: 1, paymentType: "cheque", paymentDetails: { paymentType: "cheque" }, editDueDate: "2027-02-01" })
  assert.equal(moved.status, 200, JSON.stringify(moved.body))
  assert.deepEqual([db.tables.sales_orders[0].payment_start_date, db.tables.sales_orders[0].cheque_due_date], ["2027-02-01", "2027-02-01"])
  // a cash order: only the due date; a bad date is refused before anything is written
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 1, paymentType: "cash", paymentDetails: { paymentType: "cash" }, editDueDate: "2027-02-30" })).status, 400)
  assert.equal(db.tables.sales_orders[0].payment_type, "cheque")
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 1, paymentType: "cash", paymentDetails: { paymentType: "cash" }, editDueDate: "2027-03-01" })).status, 200)
  assert.deepEqual([db.tables.sales_orders[0].payment_type, db.tables.sales_orders[0].payment_start_date], ["cash", "2027-03-01"])
  // installments keep their own start date: the due date box is for single payments only
  Object.assign(db.tables.sales_orders[1], { payment_type: "installments", payment_start_date: "2027-01-01" })
  assert.equal((await call(soRoute.PUT as any, "PUT", { so_id: 2, paymentType: "installments", paymentDetails: { paymentType: "installments", installmentMonths: 6 }, editDueDate: "2027-09-09" })).status, 200)
  assert.equal(db.tables.sales_orders[1].payment_start_date, "2027-01-01")
  assert.match(src("components/sales-order/edit-approved-order-dialog.tsx"), /isSinglePayment\(paymentType\) && \(/)
})

test("a save carrying a copy of the order (a status change) never rewrites the blanket label or the due dates", async () => {
  const db = seed()
  Object.assign(db.tables.sales_orders[0], { status: "pending", is_blanket: true, payment_type: "cheque", payment_start_date: "2027-01-10", cheque_due_date: "2027-01-20" })
  const order = (await call(soRoute.GET as any, "GET")).body.find((o: any) => o.soNumber === "SO-T-1")
  // what the shared save (lib/app-context.tsx updateSalesOrder) sends for { ...order, status }: no edit keys
  const res = await call(soRoute.PUT as any, "PUT", { so_id: 1, status: "pending_accountant", notes: order.notes, payment_type: order.paymentType, total: order.total, paymentDetails: order.paymentDetails })
  assert.equal(res.status, 200, JSON.stringify(res.body))
  const so = db.tables.sales_orders[0]
  assert.deepEqual([so.status, so.is_blanket, so.payment_start_date, so.cheque_due_date], ["pending_accountant", true, "2027-01-10", "2027-01-20"])
  const ctx = src("lib/app-context.tsx")
  assert.match(ctx, /extended\.editIsBlanket !== undefined\) payload\.isBlanket/)
  assert.match(ctx, /extended\.editDueDate !== undefined\) payload\.editDueDate/)
  assert.doesNotMatch(ctx, /extended\.isBlanket/)
  // the edit window sends them only when changed
  const dialog = src("components/sales-order/edit-approved-order-dialog.tsx")
  assert.match(dialog, /isBlanket !== \(order\.isBlanket === true\) \? \{ editIsBlanket: isBlanket \}/)
  assert.match(dialog, /\{ editDueDate: \(paymentDetails as any\)\.dueDate \|\| null \}/)
})

test("accountant home: the CEO's requests card; one seen open today and gone now shows in Done today", () => {
  const open = [{ requestId: 2, soId: 1, soNumber: "SO-T-1", customerName: "C", items: [], note: null, wantedDate: null, requestedBy: null }]
  assert.deepEqual(closedRequests([{ id: 1, so: "SO-T-9" }, { id: 2, so: "SO-T-1" }], open), [{ id: "dpr-1", unit: "dp-requests", kind: "dp-request", name: "SO-T-9" }])
  assert.equal(doneText({ id: "dpr-1", unit: "dp-requests", kind: "dp-request", name: "SO-T-9" }, "en"), "Closed the delivery permit request for SO-T-9.")
  const store = { getItem: () => JSON.stringify([{ id: "dpr-1", unit: "dp-requests", kind: "dp-request", name: "SO-T-9" }]) } as any
  assert.equal(readDone(store, "2026-12-30").length, 1, "kept after a reload")
  const home = src("components/accountant-home/accountant-home.tsx")
  assert.match(home, /<DpRequestsCard/)
  assert.match(home, /place\("dp-requests"\)/)
  const card = src("components/accountant-home/dp-requests-card.tsx")
  assert.match(card, /sessionStorage\.setItem\(DP_REQUEST_HANDOFF_KEY/)
  assert.match(card, /onNavigate\("sales-orders"\)/)
  // the Sales Orders screen picks it up once, opens that order's permit window filled in, and sends the request id
  const mod = src("components/modules/sales-order-module.tsx")
  assert.match(mod, /sessionStorage\.getItem\(DP_REQUEST_HANDOFF_KEY\)/)
  assert.match(mod, /removeItem\(DP_REQUEST_HANDOFF_KEY\)/)
  assert.match(mod, /handleOpenCreateDpDialog\(order, request\)/)
  assert.match(mod, /dpRequestId: dpRequestForDialog\.requestId/)
  assert.match(mod, /requestedStart\(dpRequestForDialog, soItemId, remainingQty\)/)
  assert.match(mod, /canApproveSO && !dpBlocked/)
})

import { lineReadiness, needsPurchaseOrder } from "../dp-readiness"
import { askForPo } from "../ai/card-notes"

test("items not arrived yet (owner 2027-01-02): the accountant's card says what each waits for; the chat card and Confirm say so too", async () => {
  const db = seed({ purchase_orders: [], purchase_order_items: [], goods_receipt_lines: [] })
  // the CEO asks for both lines; the grease pumps (outsourced) are on no purchase order
  assert.equal((await as("ceo", requestsRoute.POST, "POST", { soId: 1, items: [{ soItemId: 11, quantity: 2 }, { soItemId: 12, quantity: 3 }] })).status, 200)
  const read = async () => (await call(requestsRoute.GET, "GET", undefined, "http://test.local/api/dp-requests")).body.requests[0].items
  let items = await read()
  assert.deepEqual(items.map((i: any) => [i.name, i.ready, i.waitingOnPos]), [["Pump A", true, []], ["Grease pump", false, []]])
  assert.deepEqual(await needsPurchaseOrder(db, 1), ["3 × Grease pump"], "a sales order with items on no PO")
  // the chat card lists what is not in yet
  const card: any = (await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "grease pump", quantity: 3 }] }, { seesProfit: true } as any)).proposal
  assert.deepEqual(card.waiting, [{ name: "Grease pump", pos: [] }])
  const stock: any = (await runTool(db as any, "propose_dp_request", { so_number: "SO-T-1", items: [{ item: "pump a", quantity: 1 }] }, { seesProfit: true } as any)).proposal
  assert.equal(stock.waiting, undefined, "a stock line is never waiting")
  // on a purchase order, nothing received: it names the PO (a cancelled one is left out)
  db.tables.purchase_orders.push({ po_id: 5, po_number: "PO-T-5", status: "approved" }, { po_id: 6, po_number: "PO-T-6", status: "cancelled" })
  db.tables.purchase_order_items.push({ po_item_id: 50, po_id: 5, source_so_item_id: 12, quantity: 3 }, { po_item_id: 60, po_id: 6, source_so_item_id: 12, quantity: 3 })
  items = await read()
  assert.deepEqual([items[1].ready, items[1].waitingOnPos], [false, ["PO-T-5"]])
  assert.deepEqual(await needsPurchaseOrder(db, 1), [], "on a PO now")
  // some received: it can go out (up to what arrived, as before)
  db.tables.goods_receipt_lines.push({ line_id: 1, po_item_id: 50, quantity_received: 1 })
  items = await read()
  assert.deepEqual([items[1].ready, items[1].waitingOnPos], [true, []])
  assert.equal((await lineReadiness(db, [12])).get(12)?.received, 1)

  // the accountant's button is off while nothing on the request can go out
  const cardSrc = src("components/accountant-home/dp-requests-card.tsx")
  assert.match(cardSrc, /const canMake = r\.items\.length === 0 \|\| r\.items\.some\(\(i\) => i\.ready !== false\)/)
  assert.match(cardSrc, /disabled=\{saving \|\| !canMake\}/)
  assert.match(cardSrc, /c\.dprNoPo/)
  // a sales order made in the chat with items on no PO: the chat asks for the PO at once, in the chat's language
  assert.match(src("app/api/ai/ceo-chat/confirm/route.ts"), /needsPo: \{ soNumber, items: toBuy \}/)
  assert.match(src("components/modules/ceo-chat-assistant.tsx"), /askForPo\(o\.needsPo/)
  assert.equal(askForPo({ soNumber: "SO-T-1", items: ["2 × Car Lift"] }, "en"), "SO-T-1 needs a purchase order for: 2 × Car Lift. Which supplier, and at what cost? And how will we pay (cash, bank transfer, cheque…) and by when? I'll prepare the PO for you to confirm.")
  assert.match(askForPo({ soNumber: "SO-T-1", items: ["2 × Car Lift", "1 × Jack"] }, "ar"), /أمر شراء لـ: 2 × Car Lift، 1 × Jack\. من أي مورد/)
})
