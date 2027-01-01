// "Send everything" for a sales order (owner request 2026-12-30, answers 2026-12-31): one e-mail with the order, all
// its invoices, their e-invoices and the signed delivery permits; the accountant e-mail suggested; an invoice with no
// e-invoice yet goes as our copy with a note; credit notes (and invoices they cancel) never go; signed permits only.
// Fake SMTP, fake PDF maker, fake portal only.
import { useDb } from "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FakeDb } from "./fake-db"
import { resetPrintoutGuard } from "../eta/after-send"
import type { EtaPortal } from "../eta/portal"
import type { MailMessage, MailTransport } from "../email/smtp"
import { verifyDocLink } from "../doc-links"
import { allows, ruleFor } from "../auth/permissions"
import { docEmailView } from "../email/document-email"
import { orderPackDefaults, orderPackPlan, orderPackView, packParts, sendOrderPack, PACK_KIND, type PackDeps, type PackInvoice } from "../email/order-pack"
import * as route from "../../app/api/document-email/everything/route"
import { runTool } from "../ai/ceo-tools"
import * as ceoConfirm from "../../app/api/ai/ceo-chat/confirm/route"

const REPO = process.env.REPO_ROOT || process.cwd()
const SECRET = "s".repeat(40)
const ENV = {
  EMAIL_SMTP_USER: "misrmotors.invoices@gmail.com",
  EMAIL_SMTP_PASS: "abcd efgh ijkl mnop",
  DOC_LINK_SECRET: SECRET,
  APP_BASE_URL: "https://erp.example.com",
}
const NOW = new Date("2026-12-31T10:00:00Z")
const PORTAL_PDF = new TextEncoder().encode("%PDF portal").buffer as ArrayBuffer

function orderDb() {
  const db = new FakeDb({
    users: [{ user_id: 7 }],
    company_settings: [{ setting_key: "eta_environment", setting_value: "real" }],
    customers: [{ customer_id: 5, customer_name: "Acme Trading", email: "info@acme.com", salesperson_email: "buyer@acme.com", accountant_email: "Accounts@Acme.com" }],
    sales_orders: [
      { so_id: 9, so_number: "SO-9", customer_id: 5, total: 2280, order_date: "2026-11-25", customer_po: "PO-77", status: "approved" },
      { so_id: 10, so_number: "SO-10", customer_id: 5, total: 50, order_date: "2026-11-25", status: "approved" },
    ],
    sales_order_items: [{ so_item_id: 1, so_id: 9, product_id: 1, quantity: 4, unit_price: 500, total: 2000 }],
    delivery_permits: [
      { permit_id: 21, permit_no: "DP-21", sales_order_id: 9, status: "DELIVERED" },
      { permit_id: 22, permit_no: "DP-22", sales_order_id: 9, status: "DELIVERED" },
      { permit_id: 23, permit_no: "DP-23", sales_order_id: 9, status: "REJECTED" },
    ],
    delivery_permit_items: [],
    invoice_delivery_permits: [{ invoice_id: 31, permit_id: 21 }, { invoice_id: 32, permit_id: 22 }],
    accounts_receivable: [
      { invoice_id: 31, invoice_number: "INV-31", so_id: 9, amount: 1140, created_at: "2026-11-26T10:00:00Z", status: "pending" },
      { invoice_id: 32, invoice_number: "INV-32", so_id: 9, amount: 570, created_at: "2026-11-27T10:00:00Z", status: "pending" },
      { invoice_id: 33, invoice_number: "INV-33", so_id: 9, amount: 570, created_at: "2026-11-28T10:00:00Z", status: "pending" },
      { invoice_id: 34, invoice_number: "INV-34", so_id: 9, amount: 100, created_at: "2026-11-29T10:00:00Z", status: "replaced" },
      { invoice_id: 35, invoice_number: "INV-OTHER", so_id: 10, amount: 50, created_at: "2026-11-29T10:00:00Z", status: "pending" },
    ],
    eta_documents: [
      { doc_id: 1, invoice_id: 31, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-31", document: "{}" },
      { doc_id: 2, invoice_id: 33, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-33", document: "{}" },
      { doc_id: 3, invoice_id: 33, document_type: "C", environment: "real", version: 1, status: "valid", eta_uuid: "UUID-33C", document: "{}" },
      { doc_id: 4, invoice_id: 32, document_type: "I", environment: "test", version: 1, status: "valid", eta_uuid: "UUID-TEST", document: "{}" },
    ],
    delivery_permit_files: [
      { file_id: 1, permit_id: 21, file_type: "SIGNED_PERMIT", file_url: "https://files.example.com/dp21.pdf", file_name: "dp21.pdf" },
      { file_id: 2, permit_id: 23, file_type: "SIGNED_PERMIT", file_url: "https://files.example.com/dp23.pdf", file_name: "dp23.pdf" },
    ],
    document_email_log: [],
  })
  db.jitter = false
  return db
}

function fakeMail(fail = false) {
  const sent: MailMessage[] = []
  const transport: MailTransport = {
    async send(m) {
      if (fail) throw new Error("535 bad login abcdefghijklmnop")
      sent.push(m)
      return { messageId: "<m@test>" }
    },
  }
  return { sent, transport }
}

function packDeps(mail: { transport: MailTransport }, extra: PackDeps & { onPrintout?: () => void; portalFails?: boolean } = {}) {
  resetPrintoutGuard()
  const urls: string[] = []
  const printouts: string[] = []
  const no = async () => { throw new Error("no") }
  const portal: EtaPortal = {
    submit: no, getDetails: async () => ({}), cancel: no, searchReceived: no, searchSentWindow: no, searchSent: async () => ({ result: [] }), documentType: no, myCodes: no,
    getSubmission: no,
    async printout(uuid) {
      printouts.push(uuid)
      extra.onPrintout?.()
      if (extra.portalFails) throw Object.assign(new Error("portal down"), { code: "ServiceUnavailable" })
      return PORTAL_PDF
    },
  }
  let fakeClock = NOW.getTime()
  const d: PackDeps = {
    env: ENV,
    transport: mail.transport,
    now: () => NOW,
    portalFor: () => portal,
    credentialsSet: () => true,
    clock: () => fakeClock,
    sleep: async (ms: number) => { fakeClock += ms },
    loadLogo: async () => Buffer.from("PNG"),
    fetchFile: async (url) => ({ bytes: Buffer.from(`%PDF-1.4 signed ${url}`), type: "application/pdf" }),
    toPdf: async (url) => {
      urls.push(url)
      return Buffer.from("%PDF-1.7 print")
    },
    elapsed: () => 0,
    ...extra,
  }
  return { d, urls, printouts }
}

const files = (m: MailMessage) => (m.attachments || []).filter((a) => !a.cid)
const linkOf = (url: string) => verifyDocLink(url.replace("https://erp.example.com/api/doc-link/", ""), SECRET, NOW)

function rq(method: string, path: string, body?: unknown, role = "accountant"): any {
  const url = `http://test.local${path}`
  const r = new Request(url, { method, headers: { "content-type": "application/json", "x-mm-roles": role, "x-mm-user-id": "7" }, body: body === undefined ? undefined : JSON.stringify(body) })
  return Object.assign(r, { nextUrl: new URL(url) })
}

test("OP1. what goes: accountant e-mail suggested; issued / not issued / cancelled invoices; signed permits only; reading makes no PDF", async () => {
  const db = orderDb()
  const plan = (await orderPackPlan(db, 9, "real"))!
  assert.deepEqual(plan.suggested, ["buyer@acme.com", "info@acme.com", "accounts@acme.com"])
  assert.deepEqual(
    plan.invoices.map((i) => [i.number, i.eInvoice]),
    [["INV-31", "issued"], ["INV-32", "not_issued"], ["INV-33", "reversed"]],
    "oldest first; a replaced invoice and another order's invoice are not part of it; a test-portal e-invoice does not count",
  )
  assert.deepEqual(plan.permits.map((p) => [p.number, p.signedUrls.length]), [["DP-21", 1], ["DP-22", 0]], "a rejected permit is left out")
  const view = (await orderPackView(db, 9, { environment: "real" }, { env: ENV }))!
  assert.equal(view.number, "SO-9")
  assert.deepEqual(view.permits, [{ number: "DP-21", signed: true }, { number: "DP-22", signed: false }])
  assert.equal(view.invoices.find((i) => i.number === "INV-33")!.eInvoice, "reversed")
  assert.equal(view.configured, true)
  assert.equal(view.dbReady, true)
  // the plain sales-order send keeps its own suggestions (no accountant e-mail there)
  assert.deepEqual((await docEmailView(db, "sales-order", 9, { env: ENV }))!.suggested, ["buyer@acme.com", "info@acme.com"])
  assert.equal(await orderPackPlan(db, 404), null)
})

test("OP1b. reversed as 'Correct and reissue' reads it: rejected or cancelled on the portal too; a test-portal credit note changes nothing", async () => {
  const db = orderDb()
  db.tables.accounts_receivable.push(
    { invoice_id: 36, invoice_number: "INV-36", so_id: 9, amount: 10, created_at: "2026-11-30T10:00:00Z", status: "pending" },
    { invoice_id: 37, invoice_number: "INV-37", so_id: 9, amount: 10, created_at: "2026-11-30T11:00:00Z", status: "pending" },
  )
  db.tables.eta_documents.push(
    { doc_id: 6, invoice_id: 36, document_type: "I", environment: "real", version: 1, status: "rejected", eta_uuid: "UUID-36", document: "{}" },
    { doc_id: 7, invoice_id: 37, document_type: "I", environment: "real", version: 1, status: "cancelled", eta_uuid: "UUID-37", document: "{}" },
    { doc_id: 8, invoice_id: 31, document_type: "C", environment: "test", version: 1, status: "valid", eta_uuid: "UUID-31T", document: "{}" },
  )
  const plan = (await orderPackPlan(db, 9, "real"))!
  assert.deepEqual(
    plan.invoices.map((i) => [i.number, i.eInvoice]),
    [["INV-31", "issued"], ["INV-32", "not_issued"], ["INV-33", "reversed"], ["INV-36", "reversed"], ["INV-37", "reversed"]],
  )
  const mail = fakeMail()
  assert.equal((await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(mail).d)).status, "sent")
  for (const no of ["INV-36", "INV-37"]) assert.ok(!mail.sent[0].text.includes(no), `${no} is not sent or promised`)
})

test("OP2. Send: one e-mail with the e-invoice, the order, every invoice print and the signed permit; the cancelled invoice never goes", async () => {
  const db = orderDb()
  const mail = fakeMail()
  const { d, urls, printouts } = packDeps(mail)
  const r = await sendOrderPack(db, 9, { to: "Buyer@acme.com", userId: 7, environment: "real" }, d)
  assert.equal(r.status, "sent")
  assert.equal(mail.sent.length, 1)
  const m = mail.sent[0]
  assert.deepEqual(m.to, ["buyer@acme.com"])
  assert.equal(m.subject, "مستندات أمر البيع رقم SO-9 — أمر الشراء PO-77 — مصر للمحركات")
  assert.deepEqual(files(m).map((f) => f.filename), [
    "e-invoice-INV-31.pdf",
    "sales-order-SO-9.pdf",
    "misr-motors-invoice-INV-31.pdf",
    "misr-motors-invoice-INV-32.pdf",
    "signed-DP-21.pdf",
  ])
  assert.equal(files(m)[0].content.toString(), "%PDF portal")
  assert.deepEqual(printouts, ["UUID-31"], "only the issued, not cancelled, e-invoice is downloaded")
  assert.deepEqual(urls.map(linkOf), [{ ok: true, kind: "sales-order", id: 9 }, { ok: true, kind: "invoice", id: 31 }, { ok: true, kind: "invoice", id: 32 }])
  for (const body of [m.text, m.html]) {
    assert.ok(!body.includes("INV-33"), "a cancelled invoice is not mentioned")
    assert.ok(!body.includes("DP-22"), "a permit with no signed copy is not mentioned")
    assert.ok(body.includes("INV-32") && body.includes("لم تصدر بعد"), "the invoice with no e-invoice yet says so")
    assert.ok(body.includes("UUID-31"))
  }
  assert.match(m.text, /سنرسل الفاتورة الإلكترونية فور اعتمادها/)
  assert.deepEqual((r as any).linked, [])
  const log = db.tables.document_email_log
  assert.equal(log.length, 1)
  assert.deepEqual([log[0].doc_kind, log[0].doc_id, log[0].status, log[0].sent_to, log[0].created_by], [PACK_KIND, 9, "sent", "buyer@acme.com", 7])
  // the plain order send and this one keep separate histories
  assert.equal((await docEmailView(db, "sales-order", 9, { env: ENV }))!.history.length, 0)
  assert.equal((await orderPackView(db, 9, {}, { env: ENV }))!.history.length, 1)
})

test("OP3. an e-invoice that cannot be downloaded stops the send and names the invoice; no address / not set up send nothing", async () => {
  const db = orderDb()
  const mail = fakeMail()
  const r = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(mail, { portalFails: true }).d)
  assert.equal(r.status, "failed")
  assert.match((r as any).error, /e-invoice of invoice INV-31 could not be downloaded/)
  assert.equal((await sendOrderPack(db, 9, { to: " nope " }, packDeps(mail).d)).status, "no_email")
  assert.equal((await sendOrderPack(db, 9, { to: "a@b.com" }, packDeps(mail, { env: {} }).d)).status, "not_configured")
  const smtp = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(fakeMail(true)).d)
  assert.equal(smtp.status, "failed")
  assert.ok(!(smtp as any).error.includes("abcdefgh"), "the password is never stored")
  assert.equal(mail.sent.length, 0)
  assert.deepEqual(db.tables.document_email_log.map((x) => x.status), ["failed", "no_email", "not_configured", "failed"])
  assert.equal((await sendOrderPack(db, 404, { to: "a@b.com" }, packDeps(mail).d)).status, "not_found")
})

test("OP4. short on time or room: our prints and signed copies go as links; e-invoices past the limit stop the send", async () => {
  const db = orderDb()
  const mail = fakeMail()
  let late = false
  const { d } = packDeps(mail, { onPrintout: () => { late = true }, elapsed: () => (late ? 90_000 : 0) })
  const r = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, d)
  assert.equal(r.status, "sent")
  const m = mail.sent[0]
  assert.deepEqual(files(m).map((f) => f.filename), ["e-invoice-INV-31.pdf"])
  assert.deepEqual((r as any).linked, ["Sales order SO-9", "Invoice INV-31", "Invoice INV-32 (e-invoice not issued yet)", "Signed delivery permit DP-21"])
  assert.ok(m.html.includes("https://files.example.com/dp21.pdf"))
  assert.ok(m.text.includes("https://erp.example.com/api/doc-link/"))
  // a print too big for the e-mail is linked too
  const big = fakeMail()
  const r2 = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(big, { toPdf: async () => Buffer.alloc(19 * 1024 * 1024) }).d)
  assert.equal(r2.status, "sent")
  assert.deepEqual(files(big.sent[0]).map((f) => f.filename), ["e-invoice-INV-31.pdf", "signed-DP-21.pdf"])
  // e-invoices cannot be linked: past their limit the send stops with a clear reason
  const stop = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(fakeMail(), { elapsed: () => 75_000 }).d)
  assert.equal(stop.status, "failed")
  assert.match((stop as any).error, /Too many e-invoices/)
})

test("OP5. before the database update (the log does not take this kind yet, or has no table): nothing is sent", async () => {
  const db = orderDb()
  const from = db.from.bind(db)
  ;(db as any).from = (table: string) => {
    const q = from(table)
    if (table !== "document_email_log") return q
    const insert = q.insert.bind(q)
    q.insert = () => {
      insert({})
      const answer = { data: null, error: { code: "23514", message: 'new row violates check constraint "document_email_log_doc_kind_check"' } }
      const chain: any = { select: () => chain, then: (ok: any, no: any) => Promise.resolve(answer).then(ok, no) }
      return chain
    }
    return q
  }
  const mail = fakeMail()
  assert.equal((await sendOrderPack(db, 9, { to: "a@b.com", environment: "real" }, packDeps(mail).d)).status, "db_update_needed")
  assert.equal(mail.sent.length, 0)
})

test("OP6. the route: accountant, CEO and admin send everything (it carries invoices); sales reps keep sending the order alone", async () => {
  const rule = ruleFor("/api/document-email/everything")!
  assert.equal(rule.prefix, "/api/document-email/everything")
  for (const role of ["accountant", "ceo", "admin"]) {
    assert.equal(allows(rule, "POST", [role] as any), true, role)
    assert.equal(allows(rule, "GET", [role] as any), true, role)
  }
  for (const role of ["sales-rep", "po-rep", "warehouse-rep"]) assert.equal(allows(rule, "POST", [role] as any), false, role)
  assert.equal(allows(ruleFor("/api/document-email")!, "POST", ["sales-rep"] as any), true, "the plain send is unchanged")
  const db = orderDb()
  useDb(db)
  const mail = fakeMail()
  Object.assign(orderPackDefaults, packDeps(mail).d)
  try {
    const view = await route.GET(rq("GET", "/api/document-email/everything?id=9"))
    assert.equal(view.status, 200)
    const v = await view.json()
    assert.deepEqual(v.suggested, ["buyer@acme.com", "info@acme.com", "accounts@acme.com"])
    assert.equal(v.invoices.length, 3)
    assert.equal((await route.GET(rq("GET", "/api/document-email/everything?id=404"))).status, 404)
    assert.equal((await route.GET(rq("GET", "/api/document-email/everything"))).status, 400)
    const sent = await route.POST(rq("POST", "/api/document-email/everything", { id: 9, to: "buyer@acme.com" }))
    assert.equal(sent.status, 200)
    const body = await sent.json()
    assert.equal(body.status, "sent")
    assert.equal(body.attached.length, 5)
    assert.equal(body.email.history.length, 1)
    const empty = await route.POST(rq("POST", "/api/document-email/everything", { id: 9, to: "" }))
    assert.equal(empty.status, 409)
    assert.ok((await empty.json()).errorAr)
  } finally {
    for (const k of Object.keys(orderPackDefaults)) delete (orderPackDefaults as any)[k]
  }
})

test("OP7. an order with no invoices and no signed copies: just the order; a cut-off send reads as not sent", async () => {
  const db = orderDb()
  const mail = fakeMail()
  const r = await sendOrderPack(db, 10, { to: "a@b.com", environment: "real" }, packDeps(mail).d)
  assert.equal(r.status, "sent")
  // SO-10 has INV-OTHER (by so_id), not issued: our copy goes
  assert.deepEqual(files(mail.sent[0]).map((f) => f.filename), ["sales-order-SO-10.pdf", "misr-motors-invoice-INV-OTHER.pdf"])
  db.tables.sales_orders.push({ so_id: 11, so_number: "SO-11", customer_id: 5, total: 10, status: "approved" })
  const bare = fakeMail()
  assert.equal((await sendOrderPack(db, 11, { to: "a@b.com" }, packDeps(bare).d)).status, "sent")
  assert.deepEqual(files(bare.sent[0]).map((f) => f.filename), ["sales-order-SO-11.pdf"])
  assert.ok(!bare.sent[0].html.includes("الفواتير&nbsp;"), "no invoices section")
  db.tables.document_email_log.push({ log_id: 99, doc_kind: PACK_KIND, doc_id: 11, status: "sending", attempt: 2, created_at: "2026-12-31T09:00:00Z" })
  const view = (await orderPackView(db, 11, {}, { env: ENV, now: () => NOW }))!
  const cut = view.history.find((h) => h.at === "2026-12-31T09:00:00Z")!
  assert.equal(cut.status, "failed")
  assert.match(String(cut.error), /Cut off/)
})

test("OP8. the database update only widens the allowed kinds; the window reads until Send and lists what is left out", () => {
  const sql = readFileSync(join(REPO, "scripts/sql/2026-12-31-document-email-everything.sql"), "utf8")
  const code = sql.replace(/--.*$/gm, "")
  assert.match(code, /'quotation',\s*'sales-order',\s*'sales-order-all'/)
  assert.ok(!/\b(delete|truncate|update|insert)\b/i.test(code))
  assert.ok(!/drop\s+(table|column)/i.test(code))
  assert.deepEqual(code.match(/drop constraint if exists (\w+)/gi), ["drop constraint if exists document_email_log_doc_kind_check"])
  const dialog = readFileSync(join(REPO, "components/email/send-to-customer-dialog.tsx"), "utf8")
  assert.ok(!dialog.split("const send = ")[0].includes(`method: "POST"`), "the window only reads until Send is pressed")
  assert.match(dialog, /\/api\/document-email\/everything/)
  assert.match(dialog, /send\.all-inv-reversed/)
  assert.match(dialog, /send\.all-dp-unsigned/)
})

/** an order with `issued` invoices that have an e-invoice, then `plain` without */
function bigDb(issued: number, plain = 0) {
  const db = orderDb()
  db.tables.accounts_receivable = db.tables.accounts_receivable.filter((r) => r.so_id !== 9)
  db.tables.eta_documents = []
  db.tables.invoice_delivery_permits = [{ invoice_id: 102, permit_id: 21 }]
  for (let n = 1; n <= issued + plain; n++) {
    const id = 100 + n
    db.tables.accounts_receivable.push({ invoice_id: id, invoice_number: `INV-${id}`, so_id: 9, amount: 100, created_at: `2026-12-${String(n).padStart(2, "0")}T10:00:00Z`, status: "pending" })
    if (n <= issued) db.tables.eta_documents.push({ doc_id: id, invoice_id: id, document_type: "I", environment: "real", version: 1, status: "valid", eta_uuid: `UUID-${id}`, document: "{}" })
  }
  return db
}

test("OP9. a big order goes in several e-mails: 6 e-invoices or 8 invoices each; a signed permit goes with the invoice that bills it", () => {
  const inv = (n: number, issued: boolean, permitIds: number[] = []): PackInvoice => ({ invoiceId: n, number: `I-${n}`, date: "", amount: 1, eInvoice: issued ? "issued" : "not_issued", permitIds })
  const invoices = [...Array.from({ length: 14 }, (_, i) => inv(i + 1, true, i === 7 ? [50] : [])), inv(15, false), inv(16, false), { ...inv(17, true), eInvoice: "reversed" as const }]
  const permits = [{ permitId: 50, number: "DP-50", signedUrls: ["https://x/50"] }, { permitId: 51, number: "DP-51", signedUrls: ["https://x/51"] }, { permitId: 52, number: "DP-52", signedUrls: [] }]
  const parts = packParts({ invoices, permits })
  assert.deepEqual(parts.map((p) => p.invoices.map((i) => i.invoiceId)), [[1, 2, 3, 4, 5, 6], [7, 8, 9, 10, 11, 12], [13, 14, 15, 16]], "the cancelled one goes in none")
  assert.deepEqual(parts.map((p) => p.permits.map((x) => x.number)), [[], ["DP-50"], ["DP-51"]], "a permit billed by no invoice goes last; unsigned in none")
  assert.deepEqual(packParts({ invoices: Array.from({ length: 10 }, (_, i) => inv(i + 1, false)), permits: [] }).map((p) => p.invoices.length), [8, 2])
  assert.equal(packParts({ invoices: [], permits: [] }).length, 1, "an order with no invoices is one e-mail (the order)")
})

test("OP10. sending a big order: e-mail 1 has the order, each e-mail names its place ('1 of 2'); a part that is not there is refused", async () => {
  const db = bigDb(7)
  const view = (await orderPackView(db, 9, { environment: "real" }, { env: ENV }))!
  assert.equal(view.parts, 2)
  const mail = fakeMail()
  const one = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real", part: 1 }, packDeps(mail).d)
  assert.equal(one.status, "sent")
  assert.deepEqual([(one as any).part, (one as any).parts], [1, 2])
  const f1 = files(mail.sent[0]).map((f) => f.filename)
  assert.equal(f1.filter((n) => n.startsWith("e-invoice-")).length, 6)
  assert.ok(f1.includes("sales-order-SO-9.pdf"))
  assert.ok(f1.includes("signed-DP-21.pdf"), "with invoice INV-102, which bills it")
  assert.equal(mail.sent[0].subject, "مستندات أمر البيع رقم SO-9 (1 من 2) — أمر الشراء PO-77 — مصر للمحركات")
  assert.match(mail.sent[0].text, /هذه الرسالة 1 من 2/)
  assert.match(mail.sent[0].text, /this is e-mail 1 of 2/)
  const two = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real", part: 2 }, packDeps(mail).d)
  assert.equal(two.status, "sent")
  assert.deepEqual(files(mail.sent[1]).map((f) => f.filename), ["e-invoice-INV-107.pdf", "misr-motors-invoice-INV-107.pdf"], "no second copy of the order")
  assert.ok(!mail.sent[1].text.includes("INV-101"), "e-mail 2 lists only its own invoices")
  const three = await sendOrderPack(db, 9, { to: "a@b.com", environment: "real", part: 3 }, packDeps(mail).d)
  assert.equal(three.status, "failed")
  assert.match((three as any).error, /no e-mail 3/)
  assert.deepEqual(db.tables.document_email_log.map((r) => [r.doc_kind, r.status, r.attempt]), [[PACK_KIND, "sent", 1], [PACK_KIND, "sent", 2]])
  // the route: the part asked for, and the role checked inside too (the chat cards call it from the inside)
  useDb(db)
  Object.assign(orderPackDefaults, packDeps(mail).d)
  try {
    const r = await route.POST(rq("POST", "/api/document-email/everything", { id: 9, to: "a@b.com", part: 2 }))
    assert.equal(r.status, 200)
    assert.deepEqual(await r.json().then((b) => [b.part, b.parts]), [2, 2])
    assert.equal((await route.POST(rq("POST", "/api/document-email/everything", { id: 9, to: "a@b.com" }, "sales-rep"))).status, 403)
  } finally {
    for (const k of Object.keys(orderPackDefaults)) delete (orderPackDefaults as any)[k]
  }
})

test("OP11. the chat asks 'the order alone or everything?' first; an 'everything' card sends every e-mail of a big order", async () => {
  const db = bigDb(7)
  const ceo = { seesProfit: true }
  const ask: any = (await runTool(db as any, "propose_email", { document: "sales-order", number: "SO-9" }, ceo)).result
  assert.match(ask.error, /Ask the user first/)
  const alone: any = (await runTool(db as any, "propose_email", { document: "sales-order", number: "SO-9", what: "order" }, ceo)).proposal
  assert.equal(alone.everything, undefined)
  assert.deepEqual(alone.to, ["buyer@acme.com", "info@acme.com"])
  const card: any = (await runTool(db as any, "propose_email", { document: "sales-order", number: "SO-9", what: "everything" }, ceo)).proposal
  assert.deepEqual([card.kind, card.docKind, card.id, card.everything, card.parts], ["email", "sales-order", 9, true, 2])
  assert.deepEqual(card.to, ["buyer@acme.com", "info@acme.com", "accounts@acme.com"])
  // a quotation needs no question
  assert.doesNotMatch(String(((await runTool(db as any, "propose_email", { document: "quotation", number: "Q-NONE" }, ceo)).result as any)?.error), /Ask the user first/)
  useDb(db)
  const mail = fakeMail()
  Object.assign(orderPackDefaults, packDeps(mail).d)
  const post = (body: unknown) => ceoConfirm.POST(rq("POST", "/api/ai/ceo-chat/confirm", body, "ceo"))
  try {
    const first = await post({ proposal: card })
    const b1 = await first.json()
    assert.equal(first.status, 200, JSON.stringify(b1))
    assert.deepEqual([b1.ok, b1.nextPart], [true, 2])
    const last = await post({ proposal: card, part: 2 })
    const b2 = await last.json()
    assert.equal(b2.ok, true)
    assert.equal(b2.nextPart, undefined)
    assert.match(b2.message, /Everything for SO-9 e-mailed .*\(2 e-mails\)/)
    assert.equal(mail.sent.length, 2)
    // a card whose order changed number is refused before anything is sent
    assert.equal((await post({ proposal: { ...card, number: "SO-OLD" } })).status, 409)
    assert.equal(mail.sent.length, 2)
  } finally {
    for (const k of Object.keys(orderPackDefaults)) delete (orderPackDefaults as any)[k]
  }
  // both chat cards keep going while the answer names a next e-mail, and continue from a failed one
  const ceoCard = readFileSync(join(REPO, "components/ceo-chat/proposal-card.tsx"), "utf8")
  assert.match(ceoCard, /body\.nextPart/)
  assert.match(ceoCard, /resumePart/)
  const accCard = readFileSync(join(REPO, "components/accountant-home/proposals.tsx"), "utf8")
  assert.match(accCard, /body\.nextPart/)
  assert.match(accCard, /failedPart/)
})
