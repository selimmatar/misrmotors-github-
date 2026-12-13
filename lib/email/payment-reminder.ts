// A polite payment reminder to a customer with invoices past their due date (owner, 2026-12-11), sent from the
// accountant's AI Assistant card after Confirm. Formal Arabic only, in the company e-mail template with the logo. Sent through the same Gmail
// sender as the other e-mails; one card sends at most once (idempotency_log, operation "payment_reminder_email").
import { excludeReplaced } from "@/lib/ar-live"
import { gmailTransport, isEmailAddress, type MailAttachment } from "./smtp"
import { DOC_LINK_DAYS, docLinkUrl } from "@/lib/doc-links"
import { portalPrintout } from "../eta/after-send"
import {
  defaultLoadLogo, emailConfig, emailFacts, invoicePrints, LOGO_CID, MAX_ATTACHMENT_BYTES, MAX_RECIPIENTS, safeFileName, validInvoiceDocument,
  type DocLink, type EmailDeps,
} from "../eta/invoice-email"

type Db = any
export const REMINDER_OPERATION = "payment_reminder_email"
export type LateInvoice = { invoiceId: number; number: string; due: string; left: number; late: boolean }
/** transport, env, logo, the portal printout, the print-to-PDF and the signed-permit download (tests inject fakes) */
export type ReminderDeps = EmailDeps
/** Defaults for the route (tests set fakes here; the app leaves it empty). */
export const reminderDefaults: ReminderDeps = {}

const num = (v: unknown) => Number(v) || 0
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const day = (v: unknown) => String(v ?? "").slice(0, 10)
const esc = (s: string) => s.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!)
export const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
const must = (result: any, what: string): any => {
  if (result.error) throw new Error(`${what}: ${result.error.message || result.error}`)
  return result.data
}

/** The customer's invoices still owed and past their due date (the same rule as the home's late-customer card).
 *  withNotDue: also the ones still owed but not due yet (a reminder the person asks for before the due date). */
export async function lateInvoices(db: Db, customerId: number, today = cairoToday(), withNotDue = false): Promise<LateInvoice[]> {
  const rows = must(await excludeReplaced(db.from("accounts_receivable").select("invoice_id, invoice_number, customer_id, amount, balance, due_date, status").eq("customer_id", customerId)), "late invoices") as any[]
  return rows
    .filter((r) => !["cancelled", "replaced", "paid"].includes(String(r.status)) && (withNotDue || (r.due_date && day(r.due_date) < today)))
    .map((r) => ({ invoiceId: Number(r.invoice_id), number: String(r.invoice_number ?? ""), due: day(r.due_date), left: money(num(r.balance ?? r.amount)), late: !!r.due_date && day(r.due_date) < today }))
    .filter((r) => r.left > 0.005)
    .sort((a, b) => a.due.localeCompare(b.due) || a.invoiceId - b.invoiceId)
}

/** Formal Arabic only (owner, 2026-12-13), in the same frame and header (logo) as the invoice and sales-order e-mails. */
export type ReminderDocs = {
  /** invoice id → its e-invoice number (the tax portal's UUID) */
  uuids: Record<number, string>
  /** what is attached, in words */
  attached: string[]
  /** what could not be attached: its print link */
  links: { label: string; url: string }[]
}
const NO_DOCS: ReminderDocs = { uuids: {}, attached: [], links: [] }

export function buildReminderEmail(customer: string, invoices: LateInvoice[], logoCid?: string, docs: ReminderDocs = NO_DOCS): { subject: string; text: string; html: string } {
  const total = money(invoices.reduce((s, i) => s + i.left, 0))
  // all late → the overdue wording; otherwise a friendly reminder of the due dates that never says "late"
  // (a late one in the list is marked in its row)
  const allLate = invoices.every((i) => i.late)
  const intro = allLate
    ? "نود أن نحيط سيادتكم علمًا بأن الفواتير التالية قد تجاوزت تاريخ استحقاقها، ونرجو التكرم بسداد المبالغ المستحقة في أقرب وقت ممكن."
    : "نود تذكير سيادتكم بالفواتير التالية وموعد استحقاق كل منها، ونرجو التكرم بالسداد في الموعد المحدد."
  const subject = `${allLate ? "تذكير بمستحقات متأخرة" : "تذكير بموعد السداد"} — ${customer} — مصر للمحركات`
  const mark = (i: LateInvoice) => (allLate || !i.late ? "" : " (متأخرة)")
  const closing = "وفي حال تم السداد بالفعل، نرجو التكرم بإرسال ما يفيد ذلك، مع خالص الشكر."
  const text = [
    `السادة/ ${customer} المحترمين،`,
    "تحية طيبة وبعد،",
    "",
    intro,
    "",
    ...invoices.map((i) => `- ${i.number} | ${i.due}${mark(i)} | ${fmt(i.left)} جنيه${docs.uuids[i.invoiceId] ? `\n  رقم الفاتورة الإلكترونية: ${docs.uuids[i.invoiceId]}` : ""}`),
    "",
    `إجمالي المستحق: ${fmt(total)} جنيه مصري`,
    ...(docs.attached.length ? ["", "المرفقات:", ...docs.attached.map((a) => `- ${a}`)] : []),
    ...(docs.links.length ? ["", `روابط (صالحة لمدة ${DOC_LINK_DAYS} يومًا للعرض والطباعة فقط):`, ...docs.links.map((l) => `- ${l.label}:\n  ${l.url}`)] : []),
    "",
    closing,
    "وتفضلوا بقبول فائق الاحترام،",
    "مصر للمحركات — قسم الحسابات",
  ].join("\n")
  const cell = "padding:8px 12px;border-top:1px solid #e5e7eb"
  const head = "padding:8px 12px;background:#f3f4f6;color:#0f3d6e;font-weight:bold;font-size:14px"
  const rows = invoices
    .map((i) => `<tr><td style="${cell}"><span dir="ltr" style="white-space:nowrap">${esc(i.number)}</span>${docs.uuids[i.invoiceId] ? `<div style="font-size:12px;color:#6b7280">رقم الفاتورة الإلكترونية:<br><span dir="ltr" style="word-break:break-all">${esc(docs.uuids[i.invoiceId])}</span></div>` : ""}</td><td style="${cell}"><span dir="ltr" style="white-space:nowrap">${esc(i.due)}</span>${mark(i) ? `<span style="color:#b91c1c;font-weight:bold">${esc(mark(i))}</span>` : ""}</td><td dir="ltr" style="${cell};text-align:left;font-weight:bold">${fmt(i.left)}</td></tr>`)
    .join("\n")
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Tahoma,Arial,sans-serif;color:#111827;direction:rtl">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 8px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;text-align:right;font-size:15px;line-height:1.7">
<tr><td style="padding:16px 24px;border-bottom:4px solid #0f3d6e;border-radius:8px 8px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:20px;font-weight:bold;color:#0f3d6e;vertical-align:middle">مصر للمحركات<br><span style="font-weight:normal;font-size:14px;color:#6b7280">قسم الحسابات</span></td>
${logoCid ? `<td width="72" style="text-align:left;vertical-align:middle"><img src="cid:${esc(logoCid)}" width="72" height="72" alt="مصر للمحركات" style="display:block;border:0;width:72px;height:72px"></td>` : ""}
</tr></table></td></tr>
<tr><td style="padding:20px 24px 0">السادة/ ${esc(customer)} المحترمين،<br>تحية طيبة وبعد،</td></tr>
<tr><td style="padding:12px 24px 0">${esc(intro)}</td></tr>
<tr><td style="padding:16px 24px 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:6px;border-collapse:separate">
<tr><td style="${head}">رقم الفاتورة</td><td style="${head}">تاريخ الاستحقاق</td><td style="${head};text-align:left">المستحق (ج.م)</td></tr>
${rows}
<tr><td colspan="2" style="${cell};font-weight:bold;background:#f9fafb">إجمالي المستحق</td><td dir="ltr" style="${cell};text-align:left;font-weight:bold;background:#f9fafb;color:#0f3d6e">${fmt(total)}</td></tr>
</table></td></tr>
${docs.attached.length ? `<tr><td style="padding:16px 24px 0"><strong style="color:#0f3d6e">المرفقات</strong><ul style="margin:4px 0 0;padding-right:20px">${docs.attached.map((a) => `<li>${esc(a)}</li>`).join("")}</ul></td></tr>` : ""}
${docs.links.length ? `<tr><td style="padding:16px 24px 0"><strong style="color:#0f3d6e">روابط</strong><ul style="margin:4px 0 0;padding-right:20px">${docs.links.map((l) => `<li><a href="${esc(l.url)}" style="color:#0f3d6e">${esc(l.label)}</a></li>`).join("")}</ul><div style="font-size:13px;color:#6b7280">الروابط صالحة لمدة ${DOC_LINK_DAYS} يومًا للعرض والطباعة فقط.</div></td></tr>` : ""}
<tr><td style="padding:16px 24px 0">${esc(closing)}</td></tr>
<tr><td style="padding:16px 24px 24px">وتفضلوا بقبول فائق الاحترام،<br><strong>مصر للمحركات</strong> — قسم الحسابات</td></tr>
</table></td></tr></table>
</body></html>`
  return { subject, text, html }
}

/** Documents go with the first few invoices only (the tax portal gives one PDF every few seconds); the rest are linked. */
export const DOC_INVOICES = 3
/** Time for the documents (the route has 120 s; the e-mail itself still has to go out after them). Past it the rest are linked. */
export const DOC_BUDGET_MS = 60_000

/** Like the invoice e-mail: each invoice's e-invoice PDF from the tax portal, the company's invoice print, its sales
 *  orders and the signed delivery-permit copies (a sales order or permit shared by two invoices goes once), while they
 *  fit in the e-mail. Never throws: a document that fails is linked or left out, and the reminder still goes. */
export async function reminderDocuments(db: Db, invoices: LateInvoice[], d: ReminderDeps, link: DocLink, room: number, hide: (s: string) => string): Promise<ReminderDocs & { attachments: MailAttachment[] }> {
  const clock = d.clock || (() => Date.now())
  const deadline = clock() + DOC_BUDGET_MS
  const out: ReminderDocs & { attachments: MailAttachment[] } = { uuids: {}, attached: [], links: [], attachments: [] }
  const seenOrders = new Set<number>()
  const seenPermits = new Set<number>()
  for (const [n, inv] of invoices.entries()) {
    try {
      const doc = await validInvoiceDocument(db, inv.invoiceId, "real")
      if (doc) out.uuids[inv.invoiceId] = String(doc.eta_uuid)
      if (n >= DOC_INVOICES || clock() >= deadline) {
        out.links.push({ label: `الفاتورة ${inv.number}`, url: link("invoice", inv.invoiceId) })
        continue
      }
      if (doc) {
        const pdf = await portalPrintout(db, { docId: doc.doc_id }, d)
        const bytes = pdf.ok ? Buffer.from(pdf.pdf) : null
        if (bytes?.length && bytes.length <= room) {
          room -= bytes.length
          out.attachments.push({ filename: `e-invoice-${safeFileName(inv.number)}.pdf`, content: bytes, contentType: "application/pdf" })
          out.attached.push(`الفاتورة الإلكترونية ${inv.number} من منظومة مصلحة الضرائب (PDF)`)
        } else if (!pdf.ok) console.error(`[email] payment reminder: the e-invoice PDF of ${inv.invoiceId} could not be downloaded: ${hide(String(pdf.message))}`)
      }
      if (clock() >= deadline) {
        out.links.push({ label: `الفاتورة ${inv.number}`, url: link("invoice", inv.invoiceId) })
        continue
      }
      const facts = await emailFacts(db, inv.invoiceId, doc || {})
      const orders = facts.orders.filter((o) => !seenOrders.has(Number(o.so_id)))
      const permits = facts.permits.filter((p) => !seenPermits.has(Number(p.permit_id)))
      orders.forEach((o) => seenOrders.add(Number(o.so_id)))
      permits.forEach((p) => seenPermits.add(Number(p.permit_id)))
      const prints = await invoicePrints(db, inv.invoiceId, { orders, permits }, d, link, room, hide)
      room = prints.room
      if (prints.invoicePdf) {
        out.attachments.push({ filename: `misr-motors-invoice-${safeFileName(inv.number)}.pdf`, content: prints.invoicePdf, contentType: "application/pdf" })
        out.attached.push(`الفاتورة ${inv.number} (PDF)`)
      } else out.links.push({ label: `الفاتورة ${inv.number}`, url: link("invoice", inv.invoiceId) })
      for (const o of prints.orderPdfs)
        if (o.pdf) {
          out.attachments.push({ filename: `sales-order-${safeFileName(o.number)}.pdf`, content: o.pdf, contentType: "application/pdf" })
          out.attached.push(`أمر البيع ${o.number} (PDF)`)
        } else out.links.push({ label: `أمر البيع ${o.number}`, url: link("sales-order", o.id) })
      for (const c of prints.copies) {
        const p = permits.find((x) => Number(x.permit_id) === c.permitId)
        const number = String(p?.permit_no || `#${c.permitId}`)
        if (c.state === "attached") {
          out.attachments.push(...c.attachments)
          out.attached.push(`إذن التسليم ${number} موقعًا`)
        } else if (c.state === "linked" || c.state === "failed")
          c.urls.forEach((url, i) => out.links.push({ label: `إذن التسليم ${number} موقعًا${c.urls.length > 1 ? ` (${i + 1})` : ""}`, url }))
      }
    } catch (e: any) {
      console.error(`[email] payment reminder: the documents of invoice ${inv.invoiceId} could not be prepared: ${hide(String(e?.message || e))}`)
      out.links.push({ label: `الفاتورة ${inv.number}`, url: link("invoice", inv.invoiceId) })
    }
  }
  return out
}

export type ReminderOutcome =
  | { status: "sent"; to: string[]; total: number; count: number }
  | { status: "already_sent" }
  | { status: "busy" }
  | { status: "nothing_late" }
  | { status: "bad_address" }
  | { status: "not_configured"; error: string }
  | { status: "failed"; error: string }

/** Sends the reminder once per card key: re-reads the late invoices now (never the card's old numbers).
 *  `only`: those invoice ids only (a reminder about one late invoice); one no longer late is left out. */
export async function sendPaymentReminder(db: Db, opts: { customerId: number; customer: string; to: string[]; key: string; only?: number[]; upcoming?: boolean }, deps: ReminderDeps = {}): Promise<ReminderOutcome> {
  const d = { ...reminderDefaults, ...deps }
  const to = [...new Set(opts.to.map((s) => String(s).trim()).filter(Boolean))]
  if (!to.length || to.length > MAX_RECIPIENTS || !to.every(isEmailAddress)) return { status: "bad_address" }
  const cfg = emailConfig(d.env || process.env)
  if (!cfg.ok) return { status: "not_configured", error: `Not set: ${cfg.missing.join(", ")}` }

  // one card, one e-mail: claim the key first (UNIQUE(operation_type, idempotency_key)); a failed try may be retried
  const claim = await db.from("idempotency_log").insert({ operation_type: REMINDER_OPERATION, idempotency_key: opts.key, entity_type: "customer", entity_id: opts.customerId, status: "processing" })
  if (claim.error) {
    if (claim.error.code !== "23505") throw new Error(`claim reminder: ${claim.error.message || claim.error}`)
    const { data: row } = await db.from("idempotency_log").select("status").eq("operation_type", REMINDER_OPERATION).eq("idempotency_key", opts.key).maybeSingle()
    if (row?.status === "completed") return { status: "already_sent" }
    if (row?.status !== "failed") return { status: "busy" }
    const retry = must(await db.from("idempotency_log").update({ status: "processing", error_message: null }).eq("operation_type", REMINDER_OPERATION).eq("idempotency_key", opts.key).eq("status", "failed").select("id"), "retry reminder") as any[]
    if (!retry?.length) return { status: "busy" }
  }
  const finish = (patch: Record<string, unknown>) => db.from("idempotency_log").update(patch).eq("operation_type", REMINDER_OPERATION).eq("idempotency_key", opts.key)
  const late = await lateInvoices(db, opts.customerId, cairoToday(), !!opts.upcoming)
  const invoices = opts.only ? late.filter((i) => opts.only!.includes(i.invoiceId)) : late
  if (!invoices.length) {
    await finish({ status: "failed", error_message: "nothing late" })
    return { status: "nothing_late" }
  }
  const logo = await (d.loadLogo ? d.loadLogo() : defaultLoadLogo(cfg.baseUrl)).catch(() => null)
  const hide = (s: string) => (cfg.pass ? s.split(cfg.pass).join("***") : s).slice(0, 500)
  const at = new Date()
  const link: DocLink = (kind, id) => docLinkUrl(cfg.baseUrl, kind, id, cfg.secret, at)
  const docs = await reminderDocuments(db, invoices, d, link, MAX_ATTACHMENT_BYTES - (logo?.length || 0), hide)
  const content = buildReminderEmail(opts.customer, invoices, logo ? LOGO_CID : undefined, docs)
  try {
    await (d.transport || gmailTransport({ user: cfg.user, pass: cfg.pass })).send({
      from: { name: cfg.fromName, address: cfg.user },
      to,
      bcc: cfg.bcc.filter((b) => !to.includes(b)),
      ...content,
      attachments: [...(logo ? [{ filename: "misr-motors-logo.png", content: logo, contentType: "image/png", cid: LOGO_CID }] : []), ...docs.attachments],
    })
  } catch (e: any) {
    const error = String(e?.message || e).split(cfg.pass).join("***").slice(0, 300)
    console.error(`[email] payment reminder ${opts.customerId}: ${error}`)
    await finish({ status: "failed", error_message: error })
    return { status: "failed", error }
  }
  await finish({ status: "completed", completed_at: new Date().toISOString() })
  return { status: "sent", to, total: money(invoices.reduce((s, i) => s + i.left, 0)), count: invoices.length }
}
