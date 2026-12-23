// Accountant assistant: its tool list, the four new proposals, and who may reach the chat route.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { accountantTools } from "../ai/accountant-tools"
import { allows, ruleFor } from "../auth/permissions"
import * as chatRoute from "../../app/api/ai/accountant-chat/route"

function seed(extra: Record<string, any[]> = {}) {
  const db = new FakeDb({
    customers: [{ customer_id: 5, customer_name: "Bostanji", phone: "010" }],
    suppliers: [{ supplier_id: 9, supplier_name: "Mostafa" }, { supplier_id: 10, supplier_name: "AMA" }],
    products: [{ product_id: 7, product_name: "Drill 20V", sku: "DR-20", unit_price: 1500 }, { product_id: 8, product_name: "Saw", sku: "SW", unit_price: 700 }],
    warehouses: [{ warehouse_id: 1, warehouse_name: "Main" }, { warehouse_id: 2, warehouse_name: "Second" }],
    inventory: [
      { inventory_id: 1, product_id: 7, warehouse_id: 1, quantity: 2, is_returned: false },
      { inventory_id: 2, product_id: 7, warehouse_id: 2, quantity: 9, is_returned: false },
    ],
    sales_orders: [{ so_id: 4, so_number: "SO-4", customer_id: 5, delivery_contact_name: "Ali", delivery_contact_phone: "011", delivery_address: "Cairo" }],
    sales_order_items: [
      { so_item_id: 1, so_id: 4, product_id: 7, quantity: 10, unit_price: 1500, total: 15000, item_type: "inventory" },
      { so_item_id: 2, so_id: 4, product_id: 8, quantity: 3, unit_price: 700, total: 2100, item_type: "inventory" },
    ],
    delivery_permits: [],
    delivery_permit_items: [],
    product_returns: [],
    return_items: [],
    invoice_delivery_permits: [],
    accounts_receivable: [],
    accounts_payable: [],
    supplier_payments: [],
    purchase_orders: [],
    balance_entries: [],
    ...extra,
  })
  useDb(db)
  return db
}
const run = (db: any, name: string, args: any) => accountantTools(db).run(name, args)
const names = (list: any[]) => list.map((t) => t.name)

test("tools: reports with profit in the accountant list; no PO or quotation tools", () => {
  const list = names(accountantTools(seed()).claude)
  for (const bad of ["order_overview", "propose_po_advance", "propose_purchase_order", "propose_quotation", "propose_quotation_decision", "propose_po_decision", "find_quotations", "find_purchase_orders", "purchase_order_details", "orders_needing_po", "propose_note"]) {
    assert.ok(!list.includes(bad), bad)
  }
  for (const good of ["sales_report", "purchases_report", "sales_history", "find_sales_orders", "payments_due", "customer_balance", "supplier_balance", "stock_lookup", "find_delivery_permits", "signed_permits_waiting", "propose_customer_payment", "propose_supplier_payment", "propose_email", "propose_delivery_permit", "propose_permit_approve", "propose_invoice_from_delivery", "propose_supplier_bills"]) {
    assert.ok(list.includes(good), good)
  }
  assert.deepEqual(names(accountantTools(seed()).backup.map((t) => t.function)), list)
  const pay = accountantTools(seed()).claude.find((t) => t.name === "propose_supplier_payment")
  assert.match(pay.description, /instapay/i)
})

test("propose_permit_approve refuses a permit not SUBMITTED_SIGNED", async () => {
  const db = seed({ delivery_permits: [{ permit_id: 1, permit_no: "DP-1", status: "DRAFT", sales_order_id: 4, customer_id: 5 }, { permit_id: 2, permit_no: "DP-2", status: "SUBMITTED_SIGNED", sales_order_id: 4, customer_id: 5 }] })
  const before = JSON.stringify(db.tables)
  const bad: any = await run(db, "propose_permit_approve", { number: "DP-1" })
  assert.equal(bad.proposal, undefined)
  assert.match(JSON.stringify(bad.result), /DRAFT/)
  const ok: any = await run(db, "propose_permit_approve", { number: "DP-2" })
  assert.deepEqual(ok.proposal, { kind: "permit_approve", title: "Approve delivery permit DP-2 (Bostanji)", permitId: 2, number: "DP-2", customer: "Bostanji" })
  assert.equal(JSON.stringify(db.tables), before)
})

test("propose_delivery_permit proposes only quantity not yet on a permit", async () => {
  const db = seed({
    delivery_permits: [{ permit_id: 1, permit_no: "DP-1", status: "DELIVERED", sales_order_id: 4 }, { permit_id: 2, permit_no: "DP-2", status: "REJECTED", sales_order_id: 4 }],
    delivery_permit_items: [{ item_id: 1, permit_id: 1, product_id: 7, quantity: 4 }, { item_id: 2, permit_id: 2, product_id: 7, quantity: 6 }, { item_id: 3, permit_id: 1, product_id: 8, quantity: 3 }],
  })
  const out: any = await run(db, "propose_delivery_permit", { so_number: "SO-4" })
  assert.equal(out.proposal.kind, "delivery_permit")
  assert.deepEqual(out.proposal.items, [{ product_id: 7, name: "Drill 20V", quantity: 6, warehouse_id: 2 }])
  assert.deepEqual([out.proposal.soId, out.proposal.soNumber, out.proposal.customerId, out.proposal.recipientName, out.proposal.recipientPhone, out.proposal.deliveryAddress], [4, "SO-4", 5, "Ali", "011", "Cairo"])
  // everything already on permits
  db.tables.delivery_permit_items.push({ item_id: 4, permit_id: 1, product_id: 7, quantity: 6 })
  const none: any = await run(db, "propose_delivery_permit", { so_number: "SO-4" })
  assert.equal(none.proposal, undefined)
  assert.deepEqual(none.result, { error: "Everything on SO-4 is already on a delivery permit" })
})

test("propose_delivery_permit (owner, 2026-12-13): the user's permit number from the paper book goes on the card; a used one is refused", async () => {
  const db = seed({ delivery_permits: [{ permit_id: 1, permit_no: "DP-3562", status: "DELIVERED", sales_order_id: 9 }], delivery_permit_items: [] })
  const out: any = await run(db, "propose_delivery_permit", { so_number: "SO-4", permit_number: " 3566 " })
  assert.equal(out.proposal?.number, "DP-3566", JSON.stringify(out.result))
  assert.equal((await run(db, "propose_delivery_permit", { so_number: "SO-4" }) as any).proposal.number, undefined, "no number → the automatic one")
  assert.match(JSON.stringify((await run(db, "propose_delivery_permit", { so_number: "SO-4", permit_number: "dp-3562" }) as any).result), /already used/)
  // a book number typed on the screen is saved bare ("3567"): asking for 3567 or DP-3567 is the same permit
  db.tables.delivery_permits.push({ permit_id: 2, permit_no: "3567", status: "PRINTED", sales_order_id: 9 })
  for (const n of ["3567", "DP-3567"]) assert.match(JSON.stringify((await run(db, "propose_delivery_permit", { so_number: "SO-4", permit_number: n }) as any).result), /already used/)
})

test("propose_delivery_permit: outside-bought lines go on only once received, up to what arrived", async () => {
  const db = seed({
    sales_orders: [{ so_id: 6, so_number: "SO-6", customer_id: 5 }],
    sales_order_items: [
      { so_item_id: 11, so_id: 6, product_id: null, outsourced_name: "Water cart", outsourced_description: "Supplier: AMA | x", quantity: 7, unit_price: 14200, item_type: "outsourced" },
      { so_item_id: 12, so_id: 6, product_id: null, outsourced_name: "Grease pump", quantity: 8, unit_price: 900, item_type: "outsourced" },
      { so_item_id: 13, so_id: 6, product_id: null, outsourced_name: "Hose", quantity: 5, unit_price: 50, item_type: "outsourced" },
    ],
    purchase_order_items: [{ po_item_id: 101, source_so_item_id: 11 }, { po_item_id: 103, source_so_item_id: 13 }],
    goods_receipt_lines: [{ line_id: 1, po_item_id: 101, quantity_received: 7 }, { line_id: 2, po_item_id: 103, quantity_received: 3 }],
    delivery_permits: [{ permit_id: 1, permit_no: "DP-1", status: "DELIVERED", sales_order_id: 6 }],
    delivery_permit_items: [{ item_id: 1, permit_id: 1, product_id: null, item_name_snapshot: "Hose", quantity: 1 }],
  })
  // the live table has line_id, no id column (live failure 2026-12-12: "column goods_receipt_lines.id does not exist")
  db.missingColumns.goods_receipt_lines = ["id"]
  const out: any = await run(db, "propose_delivery_permit", { so_number: "SO-6" })
  assert.deepEqual(out.proposal.items, [
    { product_id: null, so_item_id: 11, name: "Water cart", quantity: 7, warehouse_id: null },
    { product_id: null, so_item_id: 13, name: "Hose", quantity: 2, warehouse_id: null },
  ])
  assert.deepEqual(out.proposal.notArrived, ["Grease pump"])
  // nothing received at all: says so, never "already on a permit"
  db.tables.goods_receipt_lines.length = 0
  const none: any = await run(db, "propose_delivery_permit", { so_number: "SO-6" })
  assert.equal(none.proposal, undefined)
  assert.match(none.result.error, /not been received yet/)
  assert.match(none.result.error, /Water cart/)
})

test("propose_delivery_permit: only the lines and quantities asked for, capped at what can go out; delivery place from the user", async () => {
  // live 2026-12-12: "2 carts and 2 grease machines, deliver at Moharam Bek" came back as 7 and 8 at the order's address
  const db = seed({
    sales_orders: [{ so_id: 6, so_number: "SO-6", customer_id: 5, delivery_address: "Order address" }],
    sales_order_items: [
      { so_item_id: 11, so_id: 6, product_id: null, outsourced_name: "عربة إستقبال مياه التبريد", quantity: 7, unit_price: 14200, item_type: "outsourced" },
      { so_item_id: 12, so_id: 6, product_id: null, outsourced_name: "ماكينة ضغط الشحم", quantity: 8, unit_price: 900, item_type: "outsourced" },
      { so_item_id: 13, so_id: 6, product_id: null, outsourced_name: "Hose", quantity: 5, unit_price: 50, item_type: "outsourced" },
    ],
    purchase_order_items: [{ po_item_id: 101, source_so_item_id: 11 }, { po_item_id: 102, source_so_item_id: 12 }, { po_item_id: 103, source_so_item_id: 13 }],
    goods_receipt_lines: [{ line_id: 1, po_item_id: 101, quantity_received: 7 }, { line_id: 2, po_item_id: 102, quantity_received: 8 }, { line_id: 3, po_item_id: 103, quantity_received: 2 }],
    delivery_permits: [],
    delivery_permit_items: [],
  })
  const before = JSON.stringify(db.tables)
  // Arabic spelling differences (إ/ا, ة/ه) still match; lines not asked for are left off
  const out: any = await run(db, "propose_delivery_permit", { so_number: "SO-6", items: [{ name: "عربه استقبال مياه", quantity: 2 }, { name: "ماكينة الشحم", quantity: 2 }], delivery_address: "  محرم بك  " })
  assert.deepEqual(out.proposal.items, [
    { product_id: null, so_item_id: 11, name: "عربة إستقبال مياه التبريد", quantity: 2, warehouse_id: null },
    { product_id: null, so_item_id: 12, name: "ماكينة ضغط الشحم", quantity: 2, warehouse_id: null },
  ])
  assert.equal(out.proposal.deliveryAddress, "محرم بك")
  assert.equal(out.proposal.customer, "Bostanji")
  // more than can go out: says how many can, no card
  const tooMany: any = await run(db, "propose_delivery_permit", { so_number: "SO-6", items: [{ name: "Hose", quantity: 3 }] })
  assert.equal(tooMany.proposal, undefined)
  assert.match(tooMany.result.error, /only 2 of Hose/i)
  // a name not on the order: lists what can go out
  const unknown: any = await run(db, "propose_delivery_permit", { so_number: "SO-6", items: [{ name: "Drill", quantity: 1 }] })
  assert.equal(unknown.proposal, undefined)
  assert.match(unknown.result.error, /Hose/)
  // a name that fits two lines: asks which
  const vague: any = await run(db, "propose_delivery_permit", { so_number: "SO-6", items: [{ name: "م", quantity: 1 }] })
  assert.equal(vague.proposal, undefined)
  assert.match(vague.result.error, /more than one/i)
  // a zero or missing quantity is refused
  const zero: any = await run(db, "propose_delivery_permit", { so_number: "SO-6", items: [{ name: "Hose", quantity: 0 }] })
  assert.equal(zero.proposal, undefined)
  // without items or an address: everything that can go out, at the order's address (as before)
  const all: any = await run(db, "propose_delivery_permit", { so_number: "SO-6" })
  assert.deepEqual(all.proposal.items.map((i: any) => i.quantity), [7, 8, 2])
  assert.equal(all.proposal.deliveryAddress, "Order address")
  assert.equal(JSON.stringify(db.tables), before)
  const schema = accountantTools(db).claude.find((t) => t.name === "propose_delivery_permit").input_schema
  assert.ok(schema.properties.items && schema.properties.delivery_address)
})

test("propose_invoice_from_delivery lists only permits not yet invoiced", async () => {
  const db = seed({
    delivery_permits: [
      { permit_id: 1, permit_no: "DP-1", status: "APPROVED", sales_order_id: 4, customer_id: 5, invoice_id: null },
      { permit_id: 5, permit_no: "DP-5", status: "DELIVERED", sales_order_id: 4, customer_id: 5, invoice_id: null },
      { permit_id: 2, permit_no: "DP-2", status: "APPROVED", sales_order_id: 4, customer_id: 5, invoice_id: null },
      { permit_id: 3, permit_no: "DP-3", status: "APPROVED", sales_order_id: 4, customer_id: 5, invoice_id: 77 },
      { permit_id: 4, permit_no: "DP-4", status: "DRAFT", sales_order_id: 4, customer_id: 5, invoice_id: null },
    ],
    delivery_permit_items: [{ item_id: 1, permit_id: 1, product_id: 7, quantity: 2, unit_price: 100, total: 200 }, { item_id: 2, permit_id: 2, product_id: 7, quantity: 1, unit_price: 100, total: 100 }, { item_id: 3, permit_id: 2, product_id: 8, quantity: 1, unit_price: 50, total: 50 }],
    invoice_delivery_permits: [{ invoice_id: 5, permit_id: 1 }],
    accounts_receivable: [{ invoice_id: 5, invoice_number: "INV-5", customer_id: 5, so_id: 4, amount: 200, balance: 200, status: "pending" }],
  })
  const out: any = await run(db, "propose_invoice_from_delivery", { so_number: "SO-4" })
  assert.deepEqual(out.proposal, { kind: "invoice_from_delivery", title: "Invoice SO-4 for delivery permit DP-2", soNumber: "SO-4", permitIds: [2], permitNumbers: ["DP-2"], total: 150 })
  // a whole-order invoice means nothing is left to invoice
  db.tables.accounts_receivable.push({ invoice_id: 6, invoice_number: "INV-6", customer_id: 5, so_id: 4, amount: 1, balance: 1, status: "pending" })
  const none: any = await run(db, "propose_invoice_from_delivery", { so_number: "SO-4" })
  assert.equal(none.proposal, undefined)
  assert.match(JSON.stringify(none.result), /error/)
})

const bill = (id: number, supplier: number, amount: number, paid: number, status = "pending") => ({ invoice_id: id, invoice_number: `B-${id}`, supplier_id: supplier, amount, paid_amount: paid, status })

test("propose_supplier_bills totals the left amounts and refuses a paid bill", async () => {
  const db = seed({
    accounts_payable: [bill(1, 9, 500, 100), bill(2, 9, 300, 0), bill(3, 9, 200, 200, "paid")],
    supplier_payments: [
      { payment_id: 1, supplier_id: 9, payment_method: "cash", payment_date: "2026-11-01" },
      { payment_id: 2, supplier_id: 9, payment_method: "instapay", payment_date: "2026-12-01" },
      { payment_id: 3, supplier_id: 10, payment_method: "cheque", payment_date: "2026-12-05" },
    ],
  })
  // one bill per card (owner 2026-12-12)
  const two: any = await run(db, "propose_supplier_bills", { invoice_numbers: ["B-1", "B-2"] })
  assert.equal(two.proposal, undefined)
  assert.match(two.result.error, /one bill at a time/)
  const out: any = await run(db, "propose_supplier_bills", { invoice_numbers: ["B-1"] })
  assert.equal(out.proposal.kind, "supplier_bills")
  assert.equal(out.proposal.method, "instapay") // the last method used for that supplier
  assert.equal(out.proposal.total, 400)
  assert.deepEqual(out.proposal.bills.map((b: any) => [b.invoiceId, b.invoiceNumber, b.amount, b.paidBefore]), [[1, "B-1", 400, 100]])
  assert.ok(out.proposal.bills.every((b: any) => b.key))
  const given: any = await run(db, "propose_supplier_bills", { invoice_numbers: ["B-2"], method: "cash" })
  assert.equal(given.proposal.method, "cash")
  const paid: any = await run(db, "propose_supplier_bills", { invoice_numbers: ["B-3"] })
  assert.equal(paid.proposal, undefined)
  assert.match(JSON.stringify(paid.result), /B-3/)
  const fresh: any = await run(seed({ accounts_payable: [bill(1, 9, 500, 0)] }), "propose_supplier_bills", { invoice_numbers: ["B-1"] })
  assert.equal(fresh.proposal.method, "bank_transfer")
})

test("chat route: a sales-rep is refused by the permission rules", () => {
  const rule = ruleFor("/api/ai/accountant-chat")!
  assert.equal(rule.prefix, "/api/ai/accountant-chat")
  assert.equal(allows(rule, "POST", ["sales-rep"]), false)
  assert.equal(allows(rule, "POST", ["accountant"]), true)
  assert.equal(allows(rule, "POST", ["ceo"]), true)
  assert.equal(allows(ruleFor("/api/ai/ceo-chat")!, "POST", ["accountant"]), false)
})

test("chat route: answers in the person's language and never writes", async () => {
  process.env.CLAUDE_API_KEY = "test-key"
  for (const name of ["grokAPI", "GROQ_API_KEY", "XAI_API_KEY"]) delete process.env[name]
  const db = seed({ delivery_permits: [{ permit_id: 2, permit_no: "DP-2", status: "SUBMITTED_SIGNED", sales_order_id: 4, customer_id: 5 }] })
  const before = JSON.stringify(db.tables)
  const sent: any[] = []
  const answers: any[] = [
    { type: "message", role: "assistant", content: [{ type: "tool_use", id: "t1", name: "propose_permit_approve", input: { number: "DP-2" } }], stop_reason: "tool_use" },
    { type: "message", role: "assistant", content: [{ type: "text", text: "Prepared." }], stop_reason: "end_turn" },
  ]
  const real = globalThis.fetch
  globalThis.fetch = (async (_u: any, init: any) => {
    sent.push(JSON.parse(init.body))
    return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { "content-type": "application/json" } })
  }) as any
  try {
    const r = await chatRoute.POST(new Request("http://test.local/api/ai/accountant-chat", { method: "POST", headers: { "x-mm-roles": "accountant" }, body: JSON.stringify({ messages: [{ role: "user", content: "وافق على DP-2" }] }) }))
    const body = await r.text()
    assert.match(body, /\np:\{"kind":"permit_approve"/)
    assert.match(JSON.stringify(sent[0].system), /language the person writes in/)
    assert.match(JSON.stringify(sent[0].system), /full page/)
    const toolNames = sent[0].tools.map((t: any) => t.name)
    assert.ok(!toolNames.includes("propose_purchase_order"))
  } finally {
    globalThis.fetch = real
  }
  assert.equal(JSON.stringify(db.tables), before)
})

test("e-invoice questions: the assistant points to the right page, never reads the words as a customer name", () => {
  const fs = require("node:fs")
  const path = require("node:path")
  const root = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
  const route = fs.readFileSync(path.join(root, "app/api/ai/accountant-chat/route.ts"), "utf8")
  assert.match(route, /E-invoices \(الفاتورة الإلكترونية/)
  assert.match(route, /never search for these words as a customer or order/)
  assert.match(route, /«إرسال إلى البوابة»/)
})

test("customers_owing: every customer who owes, due or not yet due, biggest first, with what is late", async () => {
  // owner 2026-12-12: "اديني تقرير بكل المدينين حتى المعاد السداد مجاش" got "I can't list everyone from here"
  const db = seed({
    customers: [{ customer_id: 5, customer_name: "Bostanji" }, { customer_id: 6, customer_name: "Toyota" }, { customer_id: 7, customer_name: "Paid Co" }],
    accounts_receivable: [
      { invoice_id: 1, invoice_number: "INV-1", customer_id: 5, amount: 1000, balance: 400, due_date: "2020-01-01", status: "partially_paid" },
      { invoice_id: 2, invoice_number: "INV-2", customer_id: 5, amount: 600, balance: 600, due_date: "2099-01-01", status: "pending" },
      { invoice_id: 3, invoice_number: "INV-3", customer_id: 6, amount: 5000, balance: 5000, due_date: "2099-02-01", status: "pending" },
      { invoice_id: 4, invoice_number: "INV-4", customer_id: 7, amount: 900, balance: 0, due_date: "2020-01-01", status: "paid" },
      { invoice_id: 5, invoice_number: "INV-5", customer_id: 6, amount: 700, balance: 700, due_date: "2099-03-01", status: "cancelled" },
    ],
  })
  const out: any = (await run(db, "customers_owing", {})).result
  assert.equal(out.total_owed, 6000)
  assert.equal(out.total_overdue, 400)
  assert.equal(out.customers_count, 2)
  assert.deepEqual(out.customers.map((c: any) => [c.customer, c.still_owed, c.overdue, c.open_invoices, c.next_due]), [
    ["Toyota", 5000, 0, 1, "2099-02-01"],
    ["Bostanji", 1000, 400, 2, "2020-01-01"],
  ])
  assert.ok(names(accountantTools(db).claude).includes("customers_owing"))
})

test("Download PDF in the assistant: own route for the same people, bundled PDF maker, button and prompt (owner, 2026-12-13)", async () => {
  const fs = require("node:fs")
  const path = require("node:path")
  const root = process.env.REPO_ROOT || process.cwd()
  const rule = ruleFor("/api/ai/accountant-chat/pdf")!
  assert.equal(rule.prefix, "/api/ai/accountant-chat")
  assert.equal(allows(rule, "POST", ["accountant"]), true)
  assert.equal(allows(rule, "POST", ["sales-rep"]), false)
  const { POST } = await import("../../app/api/ai/accountant-chat/pdf/route")
  const req = (body: unknown) => new Request("http://x/api/ai/accountant-chat/pdf", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) })
  assert.equal((await POST(req({ text: "" }))).status, 400)
  assert.equal((await POST(req({ text: "x".repeat(60_001) }))).status, 413)
  const { reportHtml } = await import("../ai/report-html")
  assert.match(reportHtml("### المديونيات\n| العميل | المتبقي |\n|---|---:|\n| بستانجي | 10 |", "x", "accountant"), /تقرير من المساعد الذكي/)
  assert.match(reportHtml("### Debtors", "x", "accountant"), /Smart Assistant report/)
  assert.match(reportHtml("### Sales", "x"), /CEO Assistant report/, "the CEO chat keeps its own label")
  const cfg = fs.readFileSync(path.join(root, "next.config.mjs"), "utf8")
  assert.match(cfg, /"\/api\/ai\/accountant-chat\/pdf": \[\s*"\.\/node_modules\/@sparticuz\/chromium\/bin\/\*\*"/, "the PDF maker is packed with the route")
  const sheet = fs.readFileSync(path.join(root, "components/accountant-home/chat-sheet.tsx"), "utf8")
  assert.match(sheet, /<PdfButton text=\{stripCardLines\(m\.content\)\} endpoint="\/api\/ai\/accountant-chat\/pdf" \/>/)
  assert.match(sheet, /isReportLike\(/)
  const prompt = fs.readFileSync(path.join(root, "app/api/ai/accountant-chat/route.ts"), "utf8")
  assert.match(prompt, /Never say you cannot make a PDF/)
})

test("report PDF layout: logo and company names, first heading as title, numbers lined up, bold total row", async () => {
  const { reportHtml } = await import("../ai/report-html")
  const html = reportHtml("### المديونيات\nأقرب دفعة غداً (2026-12-14).\n\n| العميل | المتبقي |\n|---|---|\n| بستانجي | 510,144.15 |\n| **الإجمالي** | **510,144.15** |", "x", "accountant", "data:image/png;base64,AAAA")
  assert.match(html, /<img class="logo" src="data:image\/png;base64,AAAA"/)
  assert.match(html, /شركة مصر للمحركات/)
  assert.match(html, /<h1>المديونيات<\/h1>/)
  assert.equal((html.match(/المديونيات/g) || []).length, 1, "the title is not repeated in the body")
  assert.match(html, /<td class="end num"><bdi dir="ltr">510,144.15<\/bdi><\/td>/)
  assert.match(html, /<tr class="total">/)
  assert.match(html, /\(<bdi dir="ltr">2026-12-14<\/bdi>\)/)
  assert.doesNotMatch(reportHtml("x", "y", "accountant", "javascript:alert(1)"), /<img/, "only an image data URL is used as the logo")
})
