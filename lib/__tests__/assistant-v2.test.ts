// AI Assistant v2 (owner, 2026-12-11): photos / PDFs in the chat, the payment date chosen on the card, the reminder e-mail.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { accountantTools } from "../ai/accountant-tools"
import { parseHistory } from "../ai/chat-engine"
import { reminderDefaults, buildReminderEmail } from "../email/payment-reminder"
import { resetPrintoutGuard } from "../eta/after-send"
import type { EtaPortal } from "../eta/portal"
import * as chatRoute from "../../app/api/ai/accountant-chat/route"
import * as confirmRoute from "../../app/api/ai/accountant-chat/confirm/route"

// the company's print pages as PDFs: never a real Chromium in tests (a fake that names the page it was given)
reminderDefaults.toPdf = async (url: string) => Buffer.from(`%PDF print ${url.length}`)

const PHOTO = "https://abc123.public.blob.vercel-storage.com/1700-cheque.jpg"
const PDF = "https://abc123.public.blob.vercel-storage.com/1700-slip.pdf"
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
const shift = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

function seed() {
  const db = new FakeDb({
    customers: [
      { customer_id: 5, customer_name: "Bostanji", email: "pay@bostanji.com", accountant_email: "acc@bostanji.com" },
      { customer_id: 6, customer_name: "Avatar", email: null, accountant_email: null },
    ],
    suppliers: [{ supplier_id: 9, supplier_name: "Mostafa" }],
    sales_orders: [{ so_id: 4, so_number: "SO-4", customer_id: 5, status: "accountant_approved", total: 5000 }],
    accounts_receivable: [
      { invoice_id: 1, invoice_number: "INV-1", customer_id: 5, so_id: 4, amount: 5000, collected_amount: 0, balance: 5000, due_date: "2026-01-01", status: "pending" },
      { invoice_id: 2, invoice_number: "INV-2", customer_id: 5, so_id: 4, amount: 3000, collected_amount: 3000, balance: 0, due_date: "2026-01-01", status: "paid" },
      { invoice_id: 3, invoice_number: "INV-3", customer_id: 5, so_id: 4, amount: 900, collected_amount: 0, balance: 900, due_date: "2099-01-01", status: "pending" },
      { invoice_id: 4, invoice_number: "INV-4", customer_id: 6, so_id: 4, amount: 700, collected_amount: 0, balance: 700, due_date: "2026-02-01", status: "pending" },
    ],
    accounts_payable: [{ invoice_id: 31, invoice_number: "AP-1", po_id: 91, supplier_id: 9, amount: 1000, paid_amount: 0, months_paid: 0, status: "pending" }],
    customer_payments: [],
    supplier_payments: [],
    idempotency_log: [],
    payment_schedules: [],
    customer_credits: [],
    purchase_orders: [],
    balance_entries: [],
    workflow_events: [],
    delivery_permits: [],
    delivery_permit_items: [],
    invoice_delivery_permits: [],
    users: [{ user_id: 1, full_name: "Selim" }],
  })
  useDb(db)
  return db
}

function fakeClaude(answers: any[]) {
  const sent: any[] = []
  const real = globalThis.fetch
  globalThis.fetch = (async (_url: any, init: any) => {
    sent.push(JSON.parse(init.body))
    return new Response(JSON.stringify(answers.shift()), { status: 200, headers: { "content-type": "application/json" } })
  }) as any
  return { sent, restore: () => (globalThis.fetch = real) }
}
const say = (text: string) => ({ type: "message", role: "assistant", content: [{ type: "text", text }], stop_reason: "end_turn" })
const ask = (name: string, input: any) => ({ type: "message", role: "assistant", content: [{ type: "tool_use", id: `t${name}`, name, input }], stop_reason: "tool_use" })

async function confirm(proposal: any, receiptUrl?: string) {
  const headers: Record<string, string> = { "content-type": "application/json", "x-mm-user-id": "1", "x-mm-roles": "accountant" }
  const res = await confirmRoute.POST(new Request("http://test.local/api/ai/accountant-chat/confirm", { method: "POST", headers, body: JSON.stringify({ proposal, ...(receiptUrl ? { receiptUrl } : {}) }) }))
  return { status: res.status, body: (await res.json()) as any }
}

test("files: only our Blob links, images or PDF, at most 3; a file alone still makes a message", () => {
  const h = parseHistory([
    {
      role: "user",
      content: "",
      attachments: [
        { url: PHOTO, name: "cheque.jpg", type: "image/jpeg" },
        { url: "https://evil.example.com/x.jpg", name: "x.jpg", type: "image/jpeg" },
        { url: "https://abc123.public.blob.vercel-storage.com/a.exe", name: "a.exe", type: "application/octet-stream" },
        { url: PDF, name: "slip.pdf", type: "application/pdf" },
      ],
    },
  ])!
  assert.equal(h.length, 1)
  assert.deepEqual(h[0].files, [{ url: PHOTO, name: "cheque.jpg", kind: "image" }, { url: PDF, name: "slip.pdf", kind: "pdf" }])
  assert.ok(h[0].text.length > 0)
  // files on an assistant message are ignored
  assert.equal(parseHistory([{ role: "assistant", content: "hi", attachments: [{ url: PHOTO }] }, { role: "user", content: "x" }])![0].files, undefined)
})

test("chat: the cheque photo goes to Claude as an image; the payment card gets the photo as receipt and the cheque date", async () => {
  process.env.CLAUDE_API_KEY = "test-key"
  for (const name of ["grokAPI", "GROQ_API_KEY", "XAI_API_KEY"]) delete process.env[name]
  seed()
  const g = fakeClaude([ask("propose_customer_payment", { invoice_number: "INV-1", amount: 1000, reference: "123456", cheque_date: "2027-01-15" }), say("Cheque **1,000.00** for INV-1. Press Confirm.")])
  try {
    const old = { role: "user", content: "older file", attachments: [{ url: PDF, name: "old.pdf", type: "application/pdf" }] }
    const filler = [{ role: "assistant", content: "ok" }, { role: "user", content: "a" }, { role: "assistant", content: "b" }, { role: "user", content: "c" }, { role: "assistant", content: "d" }]
    const now = { role: "user", content: "this is to settle INV-1", attachments: [{ url: PHOTO, name: "cheque.jpg", type: "image/jpeg" }] }
    const r = await chatRoute.POST(new Request("http://test.local/api/ai/accountant-chat", { method: "POST", body: JSON.stringify({ messages: [old, ...filler, now] }) }))
    const lines = (await r.text()).split("\n")
    const msgs = g.sent[0].messages
    assert.deepEqual(msgs.at(-1).content, [{ type: "image", source: { type: "url", url: PHOTO } }, { type: "text", text: "this is to settle INV-1" }])
    assert.equal(msgs[0].content, "older file\n[Attached: old.pdf]", "an older file becomes a note")
    const card = JSON.parse(lines.find((l) => l.startsWith("p:"))!.slice(2))
    assert.deepEqual([card.kind, card.invoiceNumber, card.amount, card.reference, card.chequeDate, card.receiptUrl], ["payment", "INV-1", 1000, "123456", "2027-01-15", PHOTO])
    assert.match(g.sent[0].system, /1-2 short lines/)
  } finally {
    g.restore()
  }
})

test("confirm payment: the date chosen on the card is saved; empty = today; more than a year away is refused", async () => {
  const db = seed()
  const card = (key: string, extra: any = {}) => ({ kind: "payment", title: "x", side: "customer", method: "installment_payment", invoiceId: 1, invoiceNumber: "INV-1", amount: 100, ...extra, key })
  const bad = await confirm(card("chat-dddddd-1", { paidBefore: 0, paymentDate: shift(400) }), PHOTO)
  assert.equal(bad.status, 400)
  assert.match(bad.body.error, /payment date/)
  assert.equal(db.tables.customer_payments.length, 0)
  const later = shift(30)
  const r = await confirm(card("chat-dddddd-2", { paidBefore: 0, paymentDate: later }), PHOTO)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(db.tables.customer_payments.length, 1)
  assert.equal(db.tables.customer_payments[0].payment_date, later)
  const r2 = await confirm(card("chat-dddddd-3", { paidBefore: 100 }), PDF)
  assert.equal(r2.status, 200, JSON.stringify(r2.body))
  assert.equal(db.tables.customer_payments[1].payment_date, cairoToday())
  // a supplier payment takes the chosen date too
  const s = await confirm({ kind: "payment", title: "x", side: "supplier", method: "cheque", invoiceId: 31, invoiceNumber: "AP-1", amount: 100, paidBefore: 0, paymentDate: later, key: "chat-dddddd-4" }, PHOTO)
  assert.equal(s.status, 200, JSON.stringify(s.body))
  assert.equal(db.tables.supplier_payments[0].payment_date, later)
})

test("reminder: the card lists only late invoices still owed; no address → asks; Confirm sends once", async () => {
  const db = seed()
  const tools = accountantTools(db as any)
  const { proposal } = await tools.run("propose_payment_reminder", { customer: "bostanji" })
  assert.equal(proposal.kind, "payment_reminder")
  assert.deepEqual(proposal.invoices.map((i: any) => i.number), ["INV-1"])
  assert.equal(proposal.total, 5000)
  assert.deepEqual(proposal.to, ["pay@bostanji.com", "acc@bostanji.com"])
  const none = await tools.run("propose_payment_reminder", { customer: "avatar" })
  assert.match((none.result as any).error, /No e-mail address/)
  assert.equal(db.tables.idempotency_log.length, 0, "nothing written by the proposal")

  const sent: any[] = []
  reminderDefaults.transport = { send: async (m) => (sent.push(m), { messageId: "m1" }) }
  reminderDefaults.env = { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" }
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.match(r.body.message, /Reminder sent/)
    assert.equal(sent.length, 1)
    assert.deepEqual(sent[0].to, ["pay@bostanji.com", "acc@bostanji.com"])
    assert.match(sent[0].text, /INV-1/)
    assert.doesNotMatch(sent[0].text, /INV-3|INV-2/)
    const again = await confirm(proposal)
    assert.equal(again.status, 200)
    assert.match(again.body.message, /already sent/)
    assert.equal(sent.length, 1, "one card, one e-mail")
    // a failed send can be tried again with the same card
    const card2 = { ...proposal, key: "chat-rrrrrr-2" }
    reminderDefaults.transport = { send: async () => { throw new Error("server said no") } }
    assert.equal((await confirm(card2)).status, 502)
    reminderDefaults.transport = { send: async (m) => (sent.push(m), { messageId: "m2" }) }
    assert.equal((await confirm(card2)).status, 200)
    assert.equal(sent.length, 2)
  } finally {
    delete reminderDefaults.transport
    delete reminderDefaults.env
  }
})

test("reminder e-mail (owner, 2026-12-13): Arabic only, in the company template with the logo, names escaped", () => {
  const e = buildReminderEmail("A<b>", [{ invoiceId: 1, number: "INV-1", due: "2026-01-01", left: 1234.5, late: true }], "logo@misrmotors")
  assert.match(e.text, /السادة/)
  assert.match(e.text, /1,234\.50/)
  assert.doesNotMatch(e.text + e.html + e.subject, /Dear|Payment reminder|Total due|past their due|friendly reminder/i, "no English part")
  assert.doesNotMatch(e.html, /A<b>/)
  assert.match(e.html, /<html lang="ar" dir="rtl">/)
  assert.match(e.html, /src="cid:logo@misrmotors"/)
  assert.match(e.html, /مصر للمحركات/)
  assert.doesNotMatch(buildReminderEmail("A", [{ invoiceId: 1, number: "INV-1", due: "2026-01-01", left: 1, late: true }]).html, /cid:/, "no logo → no broken image")
  // a mix of late and not-yet-due: friendly wording, the late one marked in Arabic
  const mix = buildReminderEmail("A", [
    { invoiceId: 1, number: "INV-1", due: "2026-01-01", left: 10, late: true },
    { invoiceId: 2, number: "INV-2", due: "2099-01-01", left: 20, late: false },
  ])
  assert.match(mix.text, /INV-1 \| 2026-01-01 \(متأخرة\)/)
  assert.doesNotMatch(mix.text, /INV-2 \| 2099-01-01 \(/)
})

test("files Claude cannot read (iPhone HEIC photo) become a note, not an image; they still count as the receipt", async () => {
  const { parseFiles, claudeBlocks } = await import("../ai/attachments")
  const heic = "https://abc.public.blob.vercel-storage.com/chat-files/IMG_1.heic"
  const jpg = "https://abc.public.blob.vercel-storage.com/chat-files/a.jpg"
  const files = parseFiles([{ url: heic, name: "IMG_1.HEIC", type: "image/heic" }, { url: jpg, name: "a.jpg", type: "image/jpeg" }])
  assert.deepEqual(files.map((f) => f.kind), ["other", "image"])
  const blocks: any[] = claudeBlocks("pay this", files)
  assert.equal(blocks.filter((b) => b.type === "image").length, 1)
  assert.equal(blocks[0].source.url, jpg)
  const text = blocks[blocks.length - 1].text
  assert.match(text, /IMG_1\.HEIC/)
  assert.match(text, /^pay this/)
})

test("receivables payment: an impossible day (31 February) is refused before anything is written", async () => {
  const { recordArPayment } = await import("../ar-payments")
  const db = new FakeDb()
  const r: any = await recordArPayment(db as any, { invoiceId: 1, amount: 10, idempotencyKey: "test-feb31-key", paymentDate: "2026-02-31" })
  assert.equal(r.status ?? r.code, 400)
  assert.match(JSON.stringify(r), /paymentDate must be YYYY-MM-DD/)
})

test("reminder for one late invoice (owner, 2026-12-13): only that invoice in the card and the e-mail; not late or unknown → said", async () => {
  const db = seed()
  db.tables.accounts_receivable.push({ invoice_id: 7, invoice_number: "INV-7", customer_id: 5, so_id: 4, amount: 1200, collected_amount: 200, balance: 1000, due_date: "2026-03-01", status: "partially_paid" })
  const tools = accountantTools(db as any)
  const { proposal } = await tools.run("propose_payment_reminder", { invoice_numbers: ["inv-7"] })
  assert.equal(proposal.kind, "payment_reminder", JSON.stringify(proposal))
  assert.equal(proposal.customer, "Bostanji")
  assert.deepEqual(proposal.invoices.map((i: any) => i.number), ["INV-7"])
  assert.deepEqual(proposal.only, [7])
  assert.equal(proposal.total, 1000)
  const all = (await tools.run("propose_payment_reminder", { customer: "bostanji" })).proposal
  assert.deepEqual(all.invoices.map((i: any) => i.number), ["INV-1", "INV-7"], "without invoice numbers: every late invoice")
  assert.equal(all.only, undefined)
  assert.match(((await tools.run("propose_payment_reminder", { invoice_numbers: ["INV-3"] })).result as any).error, /not late yet/)
  assert.match(((await tools.run("propose_payment_reminder", { invoice_numbers: ["INV-99"] })).result as any).error, /No invoice/)
  assert.match(((await tools.run("propose_payment_reminder", { invoice_numbers: ["INV-1", "INV-4"] })).result as any).error, /one customer/)
  assert.match(((await tools.run("propose_payment_reminder", {})).result as any).error, /Which customer/)

  const sent: any[] = []
  reminderDefaults.transport = { send: async (m) => (sent.push(m), { messageId: "m1" }) }
  reminderDefaults.env = { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" }
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.match(r.body.message, /1 late invoice\)/)
    assert.match(sent[0].text, /INV-7/)
    assert.doesNotMatch(sent[0].text, /INV-1\b/, "the other late invoice is not in this e-mail")
    // paid in the meantime → nothing is sent
    db.tables.accounts_receivable.find((r: any) => r.invoice_id === 7)!.status = "paid"
    const r2 = await confirm({ ...proposal, key: "chat-oooooo-2" })
    assert.equal(r2.status, 409)
    assert.equal(sent.length, 1)
    assert.equal((await confirm({ ...proposal, key: "chat-oooooo-3", only: ["x"] })).status, 400, "a bad invoice list is refused")
  } finally {
    delete reminderDefaults.transport
    delete reminderDefaults.env
  }
})

test("reminder before the due date when the person asks anyway (owner, 2026-12-13): friendly wording, never 'late'", async () => {
  const db = seed()
  const inv3 = db.tables.accounts_receivable.find((r: any) => r.invoice_number === "INV-3")
  const tools = accountantTools(db as any)
  const { proposal, result } = await tools.run("propose_payment_reminder", { invoice_numbers: ["INV-3"], include_not_due: true })
  assert.equal(proposal?.kind, "payment_reminder", JSON.stringify(result))
  assert.equal(proposal.upcoming, true)
  assert.deepEqual(proposal.invoices.map((i: any) => [i.number, i.late]), [["INV-3", false]])
  // the "not late" answer tells the assistant it can still send one
  assert.match(((await tools.run("propose_payment_reminder", { invoice_numbers: ["INV-3"] })).result as any).error, /include_not_due/)

  const sent: any[] = []
  reminderDefaults.transport = { send: async (m) => (sent.push(m), { messageId: "m1" }) }
  reminderDefaults.env = { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" }
  reminderDefaults.loadLogo = async () => Buffer.from("png")
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.match(sent[0].text, /INV-3/)
    assert.doesNotMatch(sent[0].text + sent[0].subject, /متأخر|تجاوزت|past their due|overdue/i, "nothing says late")
    assert.equal(sent[0].attachments?.[0]?.cid, "logo@misrmotors", "the logo goes with the e-mail")
    assert.match(sent[0].html, /cid:logo@misrmotors/)
    assert.match(sent[0].text, /موعد استحقاق/)
    assert.equal((await confirm({ ...proposal, key: "chat-oooooo-4", upcoming: "yes" })).status, 400, "a bad flag is refused")
    // paid in the meantime → nothing is sent
    inv3!.status = "paid"
    assert.equal((await confirm({ ...proposal, key: "chat-oooooo-5" })).status, 409)
  } finally {
    delete reminderDefaults.loadLogo
    delete reminderDefaults.transport
    delete reminderDefaults.env
  }
})

test("reminder documents (owner, 2026-12-13): the e-invoice number in each row; the e-invoice, invoice, sales order and signed permit attached like the invoice e-mail", async () => {
  const db = seed()
  db.tables.accounts_receivable.push(
    { invoice_id: 5, invoice_number: "INV-5", customer_id: 5, so_id: 4, amount: 100, collected_amount: 0, balance: 100, due_date: "2026-01-02", status: "pending" },
    { invoice_id: 6, invoice_number: "INV-6", customer_id: 5, so_id: 4, amount: 100, collected_amount: 0, balance: 100, due_date: "2026-01-03", status: "pending" },
    { invoice_id: 7, invoice_number: "INV-7", customer_id: 5, so_id: 4, amount: 100, collected_amount: 0, balance: 100, due_date: "2026-01-04", status: "pending" },
  )
  db.tables.eta_documents = [
    { doc_id: 11, invoice_id: 1, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-AAA", document: null },
    { doc_id: 12, invoice_id: 5, document_type: "I", environment: "test", version: 1, status: "valid", eta_uuid: "UUID-TEST", document: null },
    { doc_id: 13, invoice_id: 7, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-DDD", document: null },
  ]
  // one permit shared by INV-1 and INV-5: its signed copy goes once; the same sales order goes once
  db.tables.delivery_permits = [{ permit_id: 1, permit_no: "DP-1", sales_order_id: 4 }]
  db.tables.invoice_delivery_permits = [{ invoice_id: 1, permit_id: 1 }, { invoice_id: 5, permit_id: 1 }]
  db.tables.delivery_permit_files = [{ file_id: 1, permit_id: 1, file_type: "SIGNED_PERMIT", file_url: "https://abc.public.blob.vercel-storage.com/dp/1.pdf", file_name: "1.pdf" }]
  const tools = accountantTools(db as any)
  const { proposal } = await tools.run("propose_payment_reminder", { customer: "bostanji" })
  assert.deepEqual(proposal.invoices.map((i: any) => i.number), ["INV-1", "INV-5", "INV-6", "INV-7"])

  const printed: string[] = []
  const no = async () => { throw new Error("no") }
  const portal = { printout: async (uuid: string) => (printed.push(uuid), new TextEncoder().encode("%PDF e-invoice").buffer) } as unknown as EtaPortal
  const sent: any[] = []
  Object.assign(reminderDefaults, {
    transport: { send: async (m: any) => (sent.push(m), { messageId: "m1" }) },
    env: { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" },
    loadLogo: async () => Buffer.from("png"),
    portalFor: () => portal, credentialsSet: () => true, sleep: async () => {},
    fetchFile: async () => ({ bytes: Buffer.from("%PDF signed"), type: "application/pdf" }),
  })
  resetPrintoutGuard()
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    const m = sent[0]
    const names = m.attachments.map((a: any) => a.filename)
    assert.deepEqual(names, [
      "misr-motors-logo.png",
      "e-invoice-INV-1.pdf", "misr-motors-invoice-INV-1.pdf", "sales-order-SO-4.pdf", "signed-DP-1-1.pdf",
      "misr-motors-invoice-INV-5.pdf",
      "misr-motors-invoice-INV-6.pdf",
    ], "shared sales order and permit once; the 4th invoice is linked, not attached")
    assert.deepEqual(printed, ["UUID-AAA"], "only the real portal's e-invoice, for the first invoices")
    assert.match(m.text, /رقم الفاتورة الإلكترونية: UUID-AAA/)
    assert.match(m.text, /رقم الفاتورة الإلكترونية: UUID-DDD/, "the number is shown even when its PDF is not attached")
    assert.doesNotMatch(m.text + m.html, /UUID-TEST/, "a test-portal number is never sent to a customer")
    assert.match(m.html, /UUID-AAA/)
    assert.match(m.text, /المرفقات:[\s\S]*أمر البيع SO-4[\s\S]*إذن التسليم DP-1 موقعًا/)
    assert.match(m.text, /روابط[\s\S]*الفاتورة INV-7:\n  https:\/\/erp\.example\.com\/api\/doc-link\//)
    assert.doesNotMatch(m.text + m.html, /abcd efgh/)
  } finally {
    for (const k of ["transport", "env", "loadLogo", "portalFor", "credentialsSet", "sleep", "fetchFile"]) delete (reminderDefaults as any)[k]
  }
})

test("reminder documents: a portal or print failure never stops the reminder (linked instead)", async () => {
  const db = seed()
  db.tables.eta_documents = [{ doc_id: 11, invoice_id: 1, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-AAA", document: null }]
  const tools = accountantTools(db as any)
  const { proposal } = await tools.run("propose_payment_reminder", { customer: "bostanji" })
  const sent: any[] = []
  const portal = { printout: async () => { throw new Error("portal down") } } as unknown as EtaPortal
  const toPdf = reminderDefaults.toPdf
  Object.assign(reminderDefaults, {
    transport: { send: async (m: any) => (sent.push(m), { messageId: "m1" }) },
    env: { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" },
    loadLogo: async () => null,
    portalFor: () => portal, credentialsSet: () => true, sleep: async () => {},
    toPdf: async () => { throw new Error("no chromium") },
  })
  resetPrintoutGuard()
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(sent[0].attachments, [])
    assert.match(sent[0].text, /رقم الفاتورة الإلكترونية: UUID-AAA/)
    assert.match(sent[0].text, /الفاتورة INV-1:\n  https:/)
    assert.match(sent[0].text, /أمر البيع SO-4:\n  https:/)
  } finally {
    for (const k of ["transport", "env", "loadLogo", "portalFor", "credentialsSet", "sleep"]) delete (reminderDefaults as any)[k]
    reminderDefaults.toPdf = toPdf
  }
})

test("reminder documents: past the time budget the rest are linked and the reminder still goes (never stuck on busy)", async () => {
  const db = seed()
  db.tables.eta_documents = [{ doc_id: 11, invoice_id: 1, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-AAA", document: null }]
  const tools = accountantTools(db as any)
  const { proposal } = await tools.run("propose_payment_reminder", { customer: "bostanji" })
  const sent: any[] = []
  const printed: string[] = []
  let t = 0
  const portal = { printout: async (uuid: string) => (printed.push(uuid), new TextEncoder().encode("%PDF").buffer) } as unknown as EtaPortal
  Object.assign(reminderDefaults, {
    transport: { send: async (m: any) => (sent.push(m), { messageId: "m1" }) },
    env: { EMAIL_SMTP_USER: "erp@misrmotors.com", EMAIL_SMTP_PASS: "abcd efgh", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" },
    loadLogo: async () => null,
    portalFor: () => portal, credentialsSet: () => true, sleep: async () => {},
    clock: () => (t++ === 0 ? 0 : 61_000),
  })
  resetPrintoutGuard()
  try {
    const r = await confirm(proposal)
    assert.equal(r.status, 200, JSON.stringify(r.body))
    assert.deepEqual(sent[0].attachments, [])
    assert.deepEqual(printed, [], "no portal call once the time is up")
    assert.match(sent[0].text, /رقم الفاتورة الإلكترونية: UUID-AAA/)
    assert.match(sent[0].text, /الفاتورة INV-1:\n  https:/)
    assert.equal(db.tables.idempotency_log[0].status, "completed")
  } finally {
    for (const k of ["transport", "env", "loadLogo", "portalFor", "credentialsSet", "sleep", "clock"]) delete (reminderDefaults as any)[k]
  }
})
