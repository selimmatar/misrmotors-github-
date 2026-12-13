// Accountant assistant: Confirm saves a card through the normal routes, only for the roles that may, never stale, never twice.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { RULES } from "../auth/permissions"
import * as confirmRoute from "../../app/api/ai/accountant-chat/confirm/route"

const RECEIPT = "https://abc123.public.blob.vercel-storage.com/1700-receipt.jpg"

function seed() {
  const db = new FakeDb({
    customers: [{ customer_id: 5, customer_name: "Bostanji" }],
    suppliers: [{ supplier_id: 9, supplier_name: "Mostafa" }],
    products: [{ product_id: 7, product_name: "Drill 20V", sku: "DR-20", unit_price: 1500 }],
    warehouses: [{ warehouse_id: 1, warehouse_name: "Main" }],
    inventory: [{ inventory_id: 1, product_id: 7, warehouse_id: 1, quantity: 20, is_returned: false }],
    sales_orders: [{ so_id: 4, so_number: "SO-4", customer_id: 5, status: "accountant_approved", total: 15000 }],
    sales_order_items: [{ so_item_id: 1, so_id: 4, product_id: 7, quantity: 10, unit_price: 1500, total: 15000, item_type: "inventory" }],
    delivery_permits: [{ permit_id: 20, permit_no: "DP-20", sales_order_id: 4, customer_id: 5, status: "SUBMITTED_SIGNED" }],
    delivery_permit_items: [],
    product_returns: [],
    return_items: [],
    invoice_delivery_permits: [],
    accounts_receivable: [],
    accounts_payable: [
      { invoice_id: 31, invoice_number: "AP-1", po_id: 91, supplier_id: 9, amount: 1000, paid_amount: 0, months_paid: 0, status: "pending" },
      { invoice_id: 32, invoice_number: "AP-2", po_id: 92, supplier_id: 9, amount: 2000, paid_amount: 500, months_paid: 0, status: "partially_paid" },
      { invoice_id: 33, invoice_number: "AP-3", po_id: 93, supplier_id: 9, amount: 3000, paid_amount: 0, months_paid: 0, status: "pending" },
    ],
    supplier_payments: [],
    idempotency_log: [],
    payment_schedules: [],
    customer_credits: [],
    purchase_orders: [],
    balance_entries: [],
    workflow_events: [],
    users: [{ user_id: 1, full_name: "Selim" }],
  })
  useDb(db)
  return db
}

/** The confirm route as the middleware would call it: roles and user on the headers. */
async function confirm(proposal: any, opts: { roles?: string; receiptUrl?: string } = {}) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-mm-user-id": "1" }
  if (opts.roles !== undefined) headers["x-mm-roles"] = opts.roles
  const res = await confirmRoute.POST(new Request("http://test.local/api/ai/accountant-chat/confirm", { method: "POST", headers, body: JSON.stringify({ proposal, ...(opts.receiptUrl ? { receiptUrl: opts.receiptUrl } : {}) }) }))
  return { status: res.status, body: (await res.json()) as any }
}
const ACC = { roles: "accountant" }
const permitCard = (over: any = {}) => ({ kind: "delivery_permit", title: "x", key: "chat-pppppp-1", soId: 4, soNumber: "SO-4", customerId: 5, recipientName: "Ali", recipientPhone: "011", deliveryAddress: "Cairo", items: [{ product_id: 7, name: "Drill 20V", quantity: 4, warehouse_id: 1 }], ...over })
const billCard = (id: number, number: string, amount: number, paidBefore: number, key: string) => ({ invoiceId: id, invoiceNumber: number, amount, paidBefore, key })

test("confirm: sales-rep gets 403 and nothing is written", async () => {
  const db = seed()
  const before = JSON.stringify(db.tables)
  for (const roles of ["sales-rep", "warehouse-rep", "po-rep", ""]) {
    const r = await confirm(permitCard(), { roles })
    assert.equal(r.status, 403, roles)
    assert.equal(r.body.error, "You do not have access to this")
  }
  assert.equal((await confirm({ kind: "permit_approve", permitId: 20, number: "DP-20" }, { roles: "sales-rep" })).status, 403)
  assert.equal(JSON.stringify(db.tables), before)
})

test("confirm: a role that may open the chat but not the target route is refused before the route is called", async () => {
  const db = seed()
  // admin always passes; an accountant without the AP rule cannot happen, so check the rule helper through a customer with no write role
  const r = await confirm({ kind: "payment", side: "supplier", method: "cash", invoiceId: 31, invoiceNumber: "AP-1", amount: 100, paidBefore: 0, key: "chat-aaaaaa-1" }, { roles: "warehouse-rep", receiptUrl: RECEIPT })
  assert.equal(r.status, 403)
  assert.equal(db.tables.supplier_payments.length, 0)
})

test("confirm permit_approve: already approved permit → 409 ask again", async () => {
  const db = seed()
  db.tables.delivery_permits[0].status = "APPROVED"
  const r = await confirm({ kind: "permit_approve", title: "x", permitId: 20, number: "DP-20", customer: "Bostanji" }, ACC)
  assert.equal(r.status, 409)
  assert.equal(r.body.error, "This permit has changed. Ask again.")
  assert.equal(db.tables.workflow_events.length, 0)
  db.tables.delivery_permits[0].status = "SUBMITTED_SIGNED"
  assert.equal((await confirm({ kind: "permit_approve", title: "x", permitId: 20, number: "DP-OTHER", customer: "" }, ACC)).status, 409, "a different number is refused too")
})

test("confirm payment: bill paid since the card → 409, no second payment", async () => {
  const db = seed()
  const card = { kind: "payment", title: "x", side: "supplier", method: "cash", invoiceId: 31, invoiceNumber: "AP-1", amount: 400, paidBefore: 0, key: "chat-bbbbbb-1" }
  db.tables.accounts_payable[0].paid_amount = 250 // someone paid since
  const r = await confirm(card, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(r.status, 409)
  assert.match(r.body.error, /another payment/)
  assert.equal(db.tables.supplier_payments.length, 0)
  assert.equal(db.tables.accounts_payable[0].paid_amount, 250)
})

test("confirm supplier_bills: one bill per card (owner 2026-12-12); a card with several is refused and nothing is paid", async () => {
  const db = seed()
  const many = { kind: "supplier_bills", title: "x", method: "cash", total: 2500, bills: [billCard(31, "AP-1", 1000, 0, "chat-cccccc-1"), billCard(33, "AP-3", 3000, 0, "chat-cccccc-3")] }
  const refused = await confirm(many, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(refused.status, 400)
  assert.match(refused.body.error, /one bill at a time/)
  assert.equal(db.tables.supplier_payments.length, 0)
  const card = { kind: "supplier_bills", title: "x", method: "cash", total: 1000, bills: [billCard(31, "AP-1", 1000, 0, "chat-cccccc-1")] }
  // no receipt, no payment
  assert.equal((await confirm(card, ACC)).status, 400)
  const r = await confirm(card, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.ok, true)
  assert.equal(db.tables.accounts_payable.find((x: any) => x.invoice_id === 31)!.paid_amount, 1000)
  // the same card again: already recorded, never paid twice
  await confirm(card, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(db.tables.supplier_payments.length, 1)
  // a stale card (the bill was part paid since) is refused for that bill
  const stale = await confirm({ ...card, bills: [billCard(32, "AP-2", 1500, 0, "chat-cccccc-2")] }, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(stale.body.ok, false)
  assert.match(stale.body.results[0].message, /another payment/)
})

test("confirm delivery_permit: over the order quantity → the permit route's error is shown, nothing saved", async () => {
  const db = seed()
  const r = await confirm(permitCard({ items: [{ product_id: 7, name: "Drill 20V", quantity: 11, warehouse_id: 1 }] }), ACC)
  assert.equal(r.status, 409)
  assert.match(r.body.error, /exceeds what is left on the sales order/)
  assert.equal(db.tables.delivery_permits.length, 1)
  assert.equal(db.tables.delivery_permit_items.length, 0)
  assert.equal(db.tables.workflow_events.length, 0)
})

test("confirm delivery_permit: saves through the permit route with the order's unit prices; changed order → 409", async () => {
  const db = seed()
  assert.equal((await confirm(permitCard({ soNumber: "SO-OTHER" }), ACC)).status, 409)
  const r = await confirm(permitCard(), ACC)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.match(r.body.message, /Delivery permit DP-\S+ created for SO-4/)
  assert.equal(db.tables.delivery_permits.length, 2)
  const item = db.tables.delivery_permit_items[0]
  assert.deepEqual([item.product_id, item.quantity, item.unit_price, item.total, item.item_name_snapshot], [7, 4, 1500, 6000, "Drill 20V"])
})

test("confirm delivery_permit: an outside-bought line saves with the order price, its name and supplier; more than arrived → 409", async () => {
  const db = seed()
  db.tables.sales_order_items.push({ so_item_id: 2, so_id: 4, product_id: null, outsourced_name: "Water cart", outsourced_description: "Supplier: AMA | x", quantity: 7, unit_price: 14200, item_type: "outsourced" })
  db.tables.purchase_order_items = [{ po_item_id: 101, source_so_item_id: 2 }]
  db.tables.goods_receipt_lines = [{ id: 1, po_item_id: 101, quantity_received: 5 }]
  const line = (quantity: number) => ({ product_id: null, so_item_id: 2, name: "Water cart", quantity, warehouse_id: null })
  const over = await confirm(permitCard({ key: "chat-oooooo-1", items: [line(6)] }), ACC)
  assert.equal(over.status, 409)
  assert.equal(db.tables.delivery_permit_items.length, 0)
  const r = await confirm(permitCard({ key: "chat-oooooo-2", items: [line(5)] }), ACC)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const item = db.tables.delivery_permit_items[0]
  assert.deepEqual([item.product_id, item.quantity, item.unit_price, item.total, item.item_name_snapshot, item.outsourced_name], [null, 5, 14200, 71000, "Water cart", "AMA"])
})

test("confirm delivery_permit: the number on the card is the permit's number; a number taken since → refused, nothing saved", async () => {
  const db = seed()
  const r = await confirm(permitCard({ number: "DP-3566" }), ACC)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.match(r.body.message, /Delivery permit DP-3566 created for SO-4/)
  assert.equal(db.tables.delivery_permits.at(-1)!.permit_no, "DP-3566")
  const again = await confirm(permitCard({ key: "chat-pppppp-9", number: "DP-3566" }), ACC)
  assert.notEqual(again.status, 200)
  assert.equal(db.tables.delivery_permits.length, 2)
  assert.equal((await confirm(permitCard({ key: "chat-pppppp-8", number: 3566 }), ACC)).status, 400)
})

test("confirm invoice_from_delivery: a DELIVERED permit is refused (only APPROVED is invoiced)", async () => {
  const db = seed()
  db.tables.delivery_permits[0].status = "DELIVERED"
  const r = await confirm({ kind: "invoice_from_delivery", title: "x", soNumber: "SO-4", permitIds: [20], permitNumbers: ["DP-20"], total: 6000 }, ACC)
  assert.equal(r.status, 409)
  assert.equal(db.tables.accounts_receivable.length, 0)
})

test("confirm invoice_from_delivery: a permit no longer waiting → 409, nothing invoiced", async () => {
  const db = seed()
  db.tables.delivery_permits[0].status = "APPROVED"
  const card = { kind: "invoice_from_delivery", title: "x", soNumber: "SO-4", permitIds: [20], permitNumbers: ["DP-20"], total: 6000 }
  db.tables.invoice_delivery_permits.push({ invoice_id: 77, permit_id: 20 }) // invoiced meanwhile
  const r = await confirm(card, ACC)
  assert.equal(r.status, 409)
  assert.equal(db.tables.accounts_receivable.length, 0)
  db.tables.invoice_delivery_permits.length = 0
  assert.equal((await confirm({ ...card, soNumber: "SO-9" }, ACC)).status, 409, "a card for another order is refused")
})

test("confirm writes the accountant-assistant note", async () => {
  const db = seed()
  const card = { kind: "payment", title: "x", side: "supplier", method: "cash", invoiceId: 31, invoiceNumber: "AP-1", amount: 400, paidBefore: 0, key: "chat-dddddd-1" }
  const r = await confirm(card, { ...ACC, receiptUrl: RECEIPT })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const ev = db.tables.workflow_events.filter((e: any) => e.metadata?.source === "accountant-chat")
  assert.equal(ev.length, 1)
  assert.deepEqual([ev[0].entity_type, ev[0].entity_id, ev[0].notes, ev[0].performed_by], ["AP_INVOICE", 31, "Done from the accountant assistant", 1])
  const p = await confirm(permitCard(), ACC)
  assert.equal(p.status, 200)
  assert.ok(db.tables.workflow_events.some((e: any) => e.entity_type === "DELIVERY_PERMIT" && e.metadata?.source === "accountant-chat"))
})

test("confirm delivery_permit: pressing Confirm twice makes one permit", async () => {
  const db = seed()
  const one = await confirm(permitCard(), ACC)
  assert.equal(one.status, 200, JSON.stringify(one.body))
  const two = await confirm(permitCard(), ACC)
  assert.equal(two.status, 200)
  assert.equal(two.body.message, "This delivery permit was already made")
  assert.equal(db.tables.delivery_permits.length, 2, "one new permit, not two")
  assert.equal(db.tables.delivery_permit_items.length, 1)
  assert.equal(db.tables.workflow_events.filter((e: any) => e.metadata?.source === "accountant-chat").length, 1, "one note")
  assert.equal((await confirm(permitCard({ key: "bad key" }), ACC)).status, 400, "a card without a valid key is refused")
  // stuck half way: refused, never repeated
  db.tables.idempotency_log.push({ id: 900, operation_type: "accountant_chat_delivery_permit", idempotency_key: "chat-stuck-123", status: "processing" })
  assert.equal((await confirm(permitCard({ key: "chat-stuck-123" }), ACC)).status, 409)
  assert.equal(db.tables.delivery_permits.length, 2)
  // refused by the permit route (over quantity): the card may be tried again after the order changes
  const over = permitCard({ key: "chat-retry-123", items: [{ product_id: 7, name: "Drill 20V", quantity: 99, warehouse_id: 1 }] })
  assert.equal((await confirm(over, ACC)).status, 409)
  assert.equal((await confirm({ ...over, items: [{ product_id: 7, name: "Drill 20V", quantity: 1, warehouse_id: 1 }] }, ACC)).status, 200)
})

test("confirm delivery_permit: unit price is the order line's own; the same item at two prices is refused", async () => {
  const db = seed()
  db.tables.sales_order_items.push({ so_item_id: 3, so_id: 4, product_id: 7, quantity: 2, unit_price: 1400, total: 2800, item_type: "inventory" })
  const r = await confirm(permitCard(), ACC)
  assert.equal(r.status, 409)
  assert.equal(r.body.error, "This order has the same item at different prices. Make the permit on its page.")
  assert.equal(db.tables.delivery_permits.length, 1)
  assert.equal(db.tables.idempotency_log.length, 0, "nothing claimed")
})

test("confirm: the target route is checked on its own, after the chat gate", async () => {
  const db = seed()
  const strict = { prefix: "/api/delivery-permits", read: "signed-in" as const, write: ["warehouse-rep" as const] }
  RULES.unshift(strict)
  try {
    const r = await confirm(permitCard(), ACC)
    assert.equal(r.status, 403)
    assert.equal(r.body.error, "You do not have access to this")
    assert.equal((await confirm({ kind: "permit_approve", permitId: 20, number: "DP-20" }, ACC)).status, 403)
    assert.equal(db.tables.delivery_permits.length, 1)
    assert.equal(db.tables.delivery_permits[0].status, "SUBMITTED_SIGNED")
    assert.equal(db.tables.idempotency_log.length, 0)
    assert.equal(db.tables.workflow_events.length, 0)
  } finally {
    RULES.splice(RULES.indexOf(strict), 1)
  }
  assert.equal((await confirm(permitCard(), ACC)).status, 200, "the rule is back")
})

test("confirm permit_approve: approves a signed permit and writes the note", async () => {
  const db = seed()
  const r = await confirm({ kind: "permit_approve", title: "x", permitId: 20, number: "DP-20", customer: "Bostanji" }, ACC)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.message, "Delivery permit DP-20 approved")
  assert.equal(db.tables.delivery_permits[0].status, "APPROVED")
  const ev = db.tables.workflow_events.filter((e: any) => e.metadata?.source === "accountant-chat")
  assert.deepEqual(ev.map((e: any) => [e.entity_type, e.entity_id, e.notes]), [["DELIVERY_PERMIT", 20, "Done from the accountant assistant"]])
})

test("confirm invoice_from_delivery: invoices the approved permit, note on the new invoice", async () => {
  const db = seed()
  db.tables.delivery_permits[0].status = "APPROVED"
  db.tables.delivery_permit_items.push({ item_id: 1, permit_id: 20, product_id: 7, item_name_snapshot: "Drill 20V", quantity: 4, unit_price: 1500, total: 6000 })
  const r = await confirm({ kind: "invoice_from_delivery", title: "x", soNumber: "SO-4", permitIds: [20], permitNumbers: ["DP-20"], total: 6000 }, ACC)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(db.tables.accounts_receivable.length, 1)
  assert.match(r.body.message, /^Invoice \S+ created for SO-4$/)
  const ev = db.tables.workflow_events.filter((e: any) => e.metadata?.source === "accountant-chat")
  assert.deepEqual(ev.map((e: any) => [e.entity_type, e.entity_id]), [["CUSTOMER_INVOICE", db.tables.accounts_receivable[0].invoice_id]])
  const again = await confirm({ kind: "invoice_from_delivery", title: "x", soNumber: "SO-4", permitIds: [20], permitNumbers: ["DP-20"], total: 6000 }, ACC)
  assert.equal(again.status, 409, "now it is invoiced")
  assert.equal(db.tables.accounts_receivable.length, 1)
})

test("confirm payment: a replay says already recorded and writes no second note", async () => {
  const db = seed()
  const card = { kind: "payment", title: "x", side: "supplier", method: "cash", invoiceId: 31, invoiceNumber: "AP-1", amount: 400, paidBefore: 0, key: "chat-eeeeee-1" }
  assert.equal((await confirm(card, { ...ACC, receiptUrl: RECEIPT })).status, 200)
  const again = await confirm(card, { ...ACC, receiptUrl: RECEIPT })
  assert.match(again.body.message, /already recorded/)
  assert.equal(db.tables.workflow_events.filter((e: any) => e.metadata?.source === "accountant-chat").length, 1)
})

test("confirm: unknown or empty card is refused", async () => {
  seed()
  assert.equal((await confirm({ kind: "nope" }, ACC)).status, 400)
  assert.equal((await confirm(null as any, ACC)).status, 400)
})
