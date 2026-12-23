// Accountant home: the cards come straight from the database (no AI).
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { loadHomeCards } from "../accountant-home/cards"
import * as cardsRoute from "../../app/api/accountant-home/cards/route"

const TODAY = "2026-12-11"

function seed(extra: Record<string, any[]> = {}) {
  const db = new FakeDb({
    customers: [{ customer_id: 5, customer_name: "Bostanji" }, { customer_id: 6, customer_name: "Avatar" }],
    suppliers: [{ supplier_id: 9, supplier_name: "Mostafa" }],
    sales_orders: [{ so_id: 4, so_number: "SO-4", customer_id: 5 }, { so_id: 8, so_number: "SO-8", customer_id: 6 }],
    accounts_payable: [],
    accounts_receivable: [],
    delivery_permits: [],
    invoice_delivery_permits: [],
    customer_payments: [],
    supplier_payments: [],
    ...extra,
  })
  useDb(db)
  return db
}
const bill = (id: number, due: string, amount: number, paid: number) => ({ invoice_id: id, invoice_number: `B-${id}`, supplier_id: 9, amount, paid_amount: paid, due_date: due, status: "pending" })
const inv = (id: number, customer: number, due: string, balance: number) => ({ invoice_id: id, invoice_number: `INV-${id}`, customer_id: customer, amount: 1000, balance, due_date: due, status: "pending" })
const permit = (id: number, status: string, so: number, customer: number) => ({ permit_id: id, permit_no: `DP-${id}`, status, sales_order_id: so, customer_id: customer, submitted_signed_at: "2026-12-10T09:00:00" })

test("cards: bills due today or late are urgent, later ones not", async () => {
  const db = seed({ accounts_payable: [bill(1, "2026-12-11", 500, 0), bill(2, "2026-12-01", 300, 100), bill(3, "2026-12-20", 400, 0), bill(4, "2027-02-01", 900, 0)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.bills.map((b) => [b.invoiceId, b.urgent, b.left, b.paidBefore]), [[2, true, 200, 100], [1, true, 500, 0], [3, false, 400, 0]])
  assert.equal(c.bills[0].supplier, "Mostafa")
  assert.equal(c.money.supplierBillsThisWeek, 700) // due by 2026-12-18: bills 2 and 1
})

test("cards: fully paid bills are left out", async () => {
  const db = seed({ accounts_payable: [bill(1, "2026-12-05", 500, 500), bill(2, "2026-12-05", 500, 499.999), bill(3, "2026-12-05", 500, 400)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.bills.map((b) => b.invoiceId), [3])
})

test("cards: one overdue card per customer, most late first", async () => {
  const db = seed({
    accounts_receivable: [inv(1, 5, "2026-12-01", 100), inv(2, 5, "2026-12-08", 50), inv(3, 6, "2026-11-01", 700), inv(4, 6, "2026-12-11", 999), inv(5, 5, "2026-11-01", 0)],
    customer_payments: [{ payment_id: 1, invoice_id: 1, amount: 40, payment_date: TODAY }, { payment_id: 2, invoice_id: 1, amount: 60, payment_date: "2026-12-10" }],
  })
  const c = await loadHomeCards(db, TODAY)
  const overdue = c.singles.filter((s) => s.kind === "overdue_customer")
  assert.deepEqual(overdue.map((s) => [s.key, s.urgency]), [["overdue-6", 40], ["overdue-5", 10]])
  assert.equal(c.money.customersOverdue, 850)
  assert.equal(c.money.collectedToday, 40)
})

test("cards: customers equally late are listed larger amount first", async () => {
  const db = seed({ accounts_receivable: [inv(1, 5, "2026-12-01", 100), inv(2, 6, "2026-12-01", 700)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.singles.map((s) => s.key), ["overdue-6", "overdue-5"])
})

test("cards: permits already on an invoice are not invoice_ready", async () => {
  const db = seed({
    delivery_permits: [permit(1, "APPROVED", 4, 5), permit(2, "APPROVED", 4, 5), permit(3, "APPROVED", 8, 6), permit(4, "OUT_FOR_DELIVERY", 9, 6)],
    invoice_delivery_permits: [{ invoice_id: 1, permit_id: 3 }],
  })
  const c = await loadHomeCards(db, TODAY)
  const ready = c.singles.filter((s) => s.kind === "invoice_ready")
  assert.deepEqual(ready.map((s) => [s.key, s.urgency]), [["invoice-4", 1]])
})

test("cards: only SUBMITTED_SIGNED permits wait for approval", async () => {
  const db = seed({ delivery_permits: [permit(1, "SUBMITTED_SIGNED", 4, 5), permit(2, "APPROVED", 4, 5), permit(3, "PRINTED", 8, 6)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.permits, [{ permitId: 1, number: "DP-1", customer: "Bostanji", soNumber: "SO-4", signedAt: "2026-12-10T09:00:00" }])
})

test("cards route works with no AI key set", async () => {
  const names = ["CLAUDE_API_KEY", "grokAPI", "GROQ_API_KEY", "XAI_API_KEY"]
  const saved = names.map((n) => process.env[n])
  for (const name of names) delete process.env[name]
  seed({ accounts_payable: [bill(1, "2026-12-01", 500, 0)] })
  let r: Response
  try {
    r = await cardsRoute.GET()
  } finally {
    names.forEach((n, i) => (saved[i] === undefined ? delete process.env[n] : (process.env[n] = saved[i])))
  }
  assert.equal(r.status, 200)
  const body: any = await r.json()
  assert.deepEqual(Object.keys(body).sort(), ["bills", "money", "permits", "singles"])
  assert.equal(body.bills.length, 1)
})

test("cards: an order invoiced whole is not invoice_ready", async () => {
  const db = seed({
    delivery_permits: [permit(1, "APPROVED", 4, 5), permit(2, "APPROVED", 8, 6), { ...permit(3, "APPROVED", 9, 6), invoice_id: 77 }, permit(5, "APPROVED", 10, 6)],
    accounts_receivable: [
      { ...inv(1, 5, "2027-01-01", 1000), so_id: 4 }, // whole order, no permit links
      { ...inv(2, 6, "2027-01-01", 1000), so_id: 8, status: "cancelled" }, // cancelled: order still needs an invoice
      { ...inv(3, 6, "2027-01-01", 1000), so_id: 10 }, // permit invoice (linked): other permits could still wait
    ],
    invoice_delivery_permits: [{ invoice_id: 3, permit_id: 99 }],
  })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.singles.filter((s) => s.kind === "invoice_ready").map((s) => s.key), ["invoice-8", "invoice-10"])
})

test("cards: cancelled customer invoices are not overdue", async () => {
  const db = seed({ accounts_receivable: [{ ...inv(1, 5, "2026-11-01", 500), status: "cancelled" }, inv(2, 6, "2026-11-01", 200)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.singles.map((s) => s.key), ["overdue-6"])
  assert.equal(c.money.customersOverdue, 200)
})

test("cards: bills that cannot be paid are left out (paid, cancelled, replaced, NULL paid_amount)", async () => {
  const db = seed({ accounts_payable: [{ ...bill(1, "2026-12-05", 500, 0), status: "paid" }, { ...bill(2, "2026-12-05", 500, 0), status: "cancelled" }, { ...bill(3, "2026-12-05", 500, 0), status: "replaced" }, { ...bill(4, "2026-12-05", 500, 0), paid_amount: null }, bill(5, "2026-12-05", 500, 0)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.bills.map((b) => b.invoiceId), [5])
  assert.equal(c.money.supplierBillsThisWeek, 500)
})

test("cards: only APPROVED permits are ready to invoice (DELIVERED is not)", async () => {
  const db = seed({ delivery_permits: [permit(1, "DELIVERED", 4, 5), permit(2, "APPROVED", 8, 6)] })
  const c = await loadHomeCards(db, TODAY)
  assert.deepEqual(c.singles.filter((s) => s.kind === "invoice_ready").map((s) => s.key), ["invoice-8"])
})

test("cards: each bill carries the supplier's last payment method", async () => {
  const db = seed({
    accounts_payable: [bill(1, "2026-12-05", 500, 0)],
    supplier_payments: [
      { payment_id: 1, supplier_id: 9, payment_method: "cash", payment_date: "2026-11-01" },
      { payment_id: 2, supplier_id: 9, payment_method: "cheque", payment_date: "2026-11-20" },
    ],
  })
  const c = await loadHomeCards(db, TODAY)
  assert.equal(c.bills[0].supplierId, 9)
  assert.equal(c.bills[0].lastMethod, "cheque")
  const none = await loadHomeCards(seed({ accounts_payable: [bill(1, "2026-12-05", 500, 0)] }), TODAY)
  assert.equal(none.bills[0].lastMethod, "")
})
