// Assistant reports (owner, 2026-12-13: "per customer, and in a certain date and many useful reports").
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { FakeDb } from "./fake-db"
import { accountantTools } from "../ai/accountant-tools"

function seed() {
  return new FakeDb({
    customers: [
      { customer_id: 1, customer_name: "Nile Hotel" },
      { customer_id: 2, customer_name: "Nile Hotel Annex" },
      { customer_id: 3, customer_name: "Delta Farms" },
    ],
    suppliers: [{ supplier_id: 9, supplier_name: "Grundfos Egypt" }],
    accounts_receivable: [
      { invoice_id: 10, invoice_number: "INV-10", customer_id: 1, invoice_date: "2026-10-05", due_date: "2026-11-05", amount: 1000, balance: 0, status: "paid" },
      { invoice_id: 11, invoice_number: "INV-11", customer_id: 1, invoice_date: "2026-11-10", due_date: "2026-12-10", amount: 500, balance: 500, status: "pending" },
      { invoice_id: 12, invoice_number: "INV-12", customer_id: 1, invoice_date: "2026-11-12", due_date: "2026-12-12", amount: 9999, balance: 9999, status: "cancelled" },
      { invoice_id: 13, invoice_number: "INV-13", customer_id: 3, invoice_date: "2026-11-20", due_date: "2026-12-20", amount: 300, balance: 100, status: "partially_paid" },
    ],
    customer_payments: [
      { payment_id: 1, invoice_id: 10, customer_id: 1, amount: 1000, payment_date: "2026-10-20", payment_method: "cash", reference_number: "R1" },
      { payment_id: 2, invoice_id: 12, customer_id: 1, amount: 50, payment_date: "2026-11-13", payment_method: "cash" },
      { payment_id: 3, invoice_id: 13, customer_id: 3, amount: 200, payment_date: "2026-11-25", payment_method: "bank_transfer" },
    ],
    accounts_payable: [
      { invoice_id: 20, invoice_number: "B-20", supplier_id: 9, invoice_date: "2026-11-01", amount: 700, status: "pending" },
    ],
    supplier_payments: [{ payment_id: 5, invoice_id: 20, supplier_id: 9, amount: 300, payment_date: "2026-11-15", payment_method: "bank_transfer" }],
  })
}

test("customer statement: opening, running balance, closing; cancelled invoice left out", async () => {
  const t = accountantTools(seed())
  const r: any = (await t.run("customer_statement", { customer: "Nile Hotel", from: "2026-11-01", to: "2026-11-30" })).result
  assert.equal(r.customer, "Nile Hotel")
  assert.equal(r.opening_balance, 0) // 1000 invoiced, 1000 paid before November
  assert.deepEqual(r.lines.map((l: any) => [l.invoice, l.debit, l.credit, l.balance]), [["INV-11", 500, 0, 500], [null, 0, 50, 450]])
  assert.equal(r.closing_balance, 450)
  assert.equal(r.total_invoiced, 500)
  const all: any = (await t.run("customer_statement", { customer: "Nile Hotel" })).result
  assert.equal(all.from, "the first record")
    assert.equal(all.lines.filter((l: any) => l.type === "invoice").length, 2) // INV-12 (cancelled) left out
  assert.equal(all.closing_balance, 450) // its 50 payment still counts, as on the Reports page
  assert.equal(all.owed_on_invoice_records, 500)
})

test("supplier statement and date checks", async () => {
  const t = accountantTools(seed())
  const r: any = (await t.run("supplier_statement", { supplier: "grundfos" })).result
  assert.equal(r.closing_balance, 400)
  assert.match(((await t.run("customer_statement", { customer: "Delta", from: "1/11/2026" })).result as any).error, /date like/)
  assert.match(((await t.run("customer_statement", { customer: "Delta", from: "2026-12-01", to: "2026-11-01" })).result as any).error, /after/)
  assert.match(((await t.run("customer_statement", { customer: "Nile" })).result as any).error, /More than one customer/)
  assert.match(((await t.run("customer_statement", { customer: "Nobody" })).result as any).error, /No customer/)
})

test("payments report: totals by customer and by method in the period", async () => {
  const t = accountantTools(seed())
  const r: any = (await t.run("payments_report", { from: "2026-11-01", to: "2026-11-30" })).result
  assert.equal(r.total, 250)
  assert.equal(r.payments_count, 2)
  assert.deepEqual(r.by_method, [{ method: "bank_transfer", amount: 200 }, { method: "cash", amount: 50 }])
  assert.equal(r.by_party[0].customer, "Delta Farms")
  const one: any = (await t.run("payments_report", { from: "2026-10-01", to: "2026-11-30", name: "Delta" })).result
  assert.equal(one.total, 200)
  const sup: any = (await t.run("payments_report", { side: "supplier", from: "2026-11-01", to: "2026-11-30" })).result
  assert.equal(sup.total, 300)
  assert.equal(sup.by_party[0].supplier, "Grundfos Egypt")
})

test("invoices issued in a period", async () => {
  const t = accountantTools(seed())
  const r: any = (await t.run("invoices_issued", { from: "2026-11-01", to: "2026-11-30" })).result
  assert.deepEqual(r.invoices.map((i: any) => i.number), ["INV-11", "INV-13"])
  assert.equal(r.total_invoiced, 800)
  assert.equal(r.still_owed, 600)
  const one: any = (await t.run("invoices_issued", { from: "2026-10-01", to: "2026-11-30", customer: "Delta" })).result
  assert.equal(one.invoices_count, 1)
  assert.equal(one.customer, "Delta Farms")
})

test("tools are offered and the prompt explains periods and report titles", () => {
  const names = accountantTools(new FakeDb()).claude.map((c: any) => c.name)
  for (const n of ["customer_statement", "supplier_statement", "payments_report", "invoices_issued", "sales_report", "purchases_report"]) assert.ok(names.includes(n), n)
  const src = readFileSync("app/api/ai/accountant-chat/route.ts", "utf8")
  assert.match(src, /last month" = the whole previous calendar month/)
  assert.match(src, /start with "### /)
})

test("sales report for the accountant never shows cost or profit", async () => {
  const db = new FakeDb({
    customers: [{ customer_id: 1, customer_name: "Nile Hotel" }],
    sales_orders: [{ so_id: 1, so_number: "SO-1", customer_id: 1, order_date: "2026-11-02", total_amount: 1140, status: "approved" }],
    sales_order_items: [{ so_item_id: 1, so_id: 1, product_id: null, description: "Pump repair", quantity: 1, unit_price: 1000, total: 1000, outsourced_name: "Pump repair" }],
  })
  const r: any = (await accountantTools(db).run("sales_report", { from: "2026-11-01", to: "2026-11-30", group_by: "customer" })).result
  assert.ok(!r.error, r.error)
  assert.equal(r.orders, 1)
  for (const group_by of ["customer", "item", "month"]) {
    const g: any = (await accountantTools(db).run("sales_report", { from: "2026-11-01", to: "2026-11-30", group_by })).result
    assert.doesNotMatch(JSON.stringify(g), /profit|our_cost|cost per unit|landed/i, group_by)
  }
  const p: any = (await accountantTools(db).run("purchases_report", { from: "2026-11-01", to: "2026-11-30" })).result
  assert.doesNotMatch(JSON.stringify(p), /profit|landed/i)
})
