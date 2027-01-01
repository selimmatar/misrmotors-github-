// "Send everything" for a sales order (owner request 2026-12-30, answers 2026-12-31): ONE e-mail to the customer with
// the sales order, every invoice of the order (an order can have several), each invoice's e-invoice from the tax
// portal, and the SIGNED copies of its delivery permits. MANUAL ONLY: sent when a person presses Send in the order's
// Send window (POST /api/document-email/everything). Owner answers 2026-12-31:
//   1. the customer's accountant e-mail is suggested too (besides the purchasing contact and the main e-mail);
//   2. an invoice whose e-invoice is not issued yet goes as our own invoice print, with a note saying so;
//   3. credit notes are never sent: an invoice cancelled by a credit note is left out (and shown as left out);
//   4. every send is one row of document_email_log with doc_kind "sales-order-all";
//   5. delivery permits: only the signed copy; a permit with no signed copy uploaded is not sent.
// Same sender, logo and settings as the other customer e-mails. Gmail takes 25 MB: attachments stay under 18 MB and
// the rest goes as signed view links (our prints) or file links (signed copies). The e-invoice PDFs come first and
// must all be attached: if one cannot be downloaded from the portal, nothing is sent and the reason names the invoice.
// A big order (owner 2027-01-01: "no" to a size limit) goes as SEVERAL e-mails, "1 of 3", "2 of 3"...: at most
// PACK_EINVOICES_PER_PART e-invoices (the portal gives one every 5 s) and PACK_INVOICES_PER_PART invoices each, so every
// e-mail is made within its time and size and everything stays attached. The Send window (or the chat card) sends the
// parts one after the other, one request each.
import { escapeHtml } from "../html-escape"
import { isMissingRelation } from "../po-bill"
import { docLinkUrl, DOC_LINK_DAYS } from "../doc-links"
import { loadSoInvoicingState } from "../invoicing"
import { gmailTransport, type MailAttachment, type MailMessage } from "./smtp"
import {
  defaultLoadLogo,
  emailConfig,
  emailList,
  LOGO_CID,
  MAX_ATTACHMENT_BYTES,
  MAX_RECIPIENTS,
  safeFileName,
  SENDING_STALE_MS,
  validInvoiceDocument,
  type EmailDeps,
} from "../eta/invoice-email"
import { portalPrintout } from "../eta/after-send"
import { defaultFetchFile, fitAttachments, signedPermitCopies } from "../eta/signed-permits"
import { pdfSession } from "../pdf/html-to-pdf"
import type { EtaEnv } from "../eta/portal"
import { DOC_EMAIL_LOG, docFacts, type DocFacts, type DocEmailOutcome } from "./document-email"

type Db = any
export const PACK_KIND = "sales-order-all"
/** After this long, no new PDF or signed copy is started: the rest is linked (the route may run 120 s). */
export const PACK_ATTACH_UNTIL_MS = 60_000
/** The e-invoices must all be attached: past this, the send stops with a clear reason instead of being cut off. */
export const PACK_EINVOICE_UNTIL_MS = 70_000
/** One e-mail of a big order carries at most this many e-invoices / invoices (about 30 s of portal downloads). */
export const PACK_EINVOICES_PER_PART = 6
export const PACK_INVOICES_PER_PART = 8

export interface PackDeps extends EmailDeps {
  /** milliseconds since the send started (tests drive it) */
  elapsed?: () => number
}
export const orderPackDefaults: PackDeps = {}

const text = (v: unknown) => (v == null ? "" : String(v).trim())
const money = (n: number) => (Number(n) || 0).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const must = (result: any, what: string): any => {
  if (result.error) throw new Error(`${what}: ${result.error.message || result.error}`)
  return result.data
}
function cairoDate(iso: string): string {
  const ms = Date.parse(iso)
  if (!iso || Number.isNaN(ms)) return ""
  return new Date(ms).toLocaleDateString("en-GB", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: "Africa/Cairo" })
}

// ---- what the order has ----

export type EInvoiceState = "issued" | "not_issued" | "reversed"
export interface PackInvoice {
  invoiceId: number
  number: string
  date: string
  amount: number
  eInvoice: EInvoiceState
  uuid?: string
  /** the valid e-invoice document (issued only) */
  doc?: any
  /** the delivery permits it bills (its signed copies go in the same e-mail) */
  permitIds: number[]
}
export interface PackPermit {
  permitId: number
  number: string
  /** the signed copy's uploaded file addresses; empty: no signed copy, not sent */
  signedUrls: string[]
}
export interface PackPlan {
  facts: DocFacts
  /** the purchasing contact(s), the main e-mail and the accountant e-mail */
  suggested: string[]
  invoices: PackInvoice[]
  permits: PackPermit[]
}

/** Everything the order would send, read from the database only (no PDF, no portal call). Null: no such order. */
export async function orderPackPlan(db: Db, soId: number, environment?: EtaEnv): Promise<PackPlan | null> {
  const facts = await docFacts(db, "sales-order", soId)
  if (!facts) return null
  const order = must(await db.from("sales_orders").select("so_id, customer_id").eq("so_id", soId).maybeSingle(), "load sales order")
  let accountant: unknown = ""
  if (order?.customer_id) {
    const r = await db.from("customers").select("*").eq("customer_id", order.customer_id).maybeSingle()
    if (!r.error) accountant = r.data?.accountant_email
  }
  const suggested = emailList([...facts.suggested, ...emailList(accountant)].join(","))

  const state = await loadSoInvoicingState(db, soId)
  const rows = [...(state?.invoices || [])].sort((a, b) => String(a.created_at || "").localeCompare(String(b.created_at || "")) || a.invoice_id - b.invoice_id)
  const invoices: PackInvoice[] = []
  for (const r of rows) {
    const id = Number(r.invoice_id)
    const portal = environment || "real"
    const docs = (must(await db.from("eta_documents").select("doc_id, document_type, environment, status").eq("invoice_id", id), "load e-invoice documents") as any[]).filter(
      (d) => (d.environment === "test" ? "test" : "real") === portal,
    )
    const base = { invoiceId: id, number: text(r.invoice_number) || `#${id}`, date: cairoDate(text(r.created_at)), amount: Number(r.amount) || 0, permitIds: (r.permit_ids || []).map(Number) }
    // reversed on the portal, as "Correct and reissue" reads it (lib/eta/reissue.ts): a valid credit note, a document the
    // customer rejected, or a cancelled one (even one the portal has not confirmed yet: it must not go out meanwhile).
    // The customer does not get it (credit notes are never sent), and it is not promised as "e-invoice coming".
    const invoiceDocs = docs.filter((d) => d.document_type !== "C")
    if (docs.some((d) => d.document_type === "C" && d.status === "valid") || invoiceDocs.some((d) => d.status === "rejected" || d.status === "cancelled")) {
      invoices.push({ ...base, eInvoice: "reversed" })
      continue
    }
    const doc = await validInvoiceDocument(db, id, environment)
    invoices.push(doc ? { ...base, eInvoice: "issued", uuid: text(doc.eta_uuid), doc } : { ...base, eInvoice: "not_issued" })
  }

  const permitRows = (state?.permits || []).filter((p) => String(p.status || "").toUpperCase() !== "REJECTED")
  const ids = permitRows.map((p) => Number(p.permit_id))
  let files: any[] = []
  if (ids.length) {
    const r = await db.from("delivery_permit_files").select("file_id, permit_id, file_type, file_url").in("permit_id", ids)
    if (r.error && !isMissingRelation(r.error)) throw new Error(`load signed copies: ${r.error.message || r.error}`)
    files = ((r.error ? [] : r.data) || []).filter((f: any) => String(f.file_type || "").toUpperCase() === "SIGNED_PERMIT" && /^https:\/\//i.test(String(f.file_url || "")))
  }
  const permits = [...permitRows]
    .sort((a, b) => Number(a.permit_id) - Number(b.permit_id))
    .map((p) => ({
      permitId: Number(p.permit_id),
      number: text(p.permit_no) || `#${p.permit_id}`,
      signedUrls: files.filter((f) => Number(f.permit_id) === Number(p.permit_id)).sort((a, b) => Number(a.file_id) - Number(b.file_id)).map((f) => String(f.file_url)),
    }))
  return { facts, suggested, invoices, permits }
}

// ---- one e-mail or several ----

export interface PackPart {
  invoices: PackInvoice[]
  permits: PackPermit[]
}

/**
 * The e-mails an order goes in: the invoices in order, a new e-mail when one has PACK_EINVOICES_PER_PART e-invoices or
 * PACK_INVOICES_PER_PART invoices; a signed permit goes with the first invoice that bills it, else in the last e-mail.
 * The first e-mail also carries the sales order. Cancelled invoices and permits without a signed copy go in none.
 */
export function packParts(plan: Pick<PackPlan, "invoices" | "permits">): PackPart[] {
  const parts: PackPart[] = [{ invoices: [], permits: [] }]
  for (const inv of plan.invoices.filter((i) => i.eInvoice !== "reversed")) {
    let last = parts[parts.length - 1]
    const issued = last.invoices.filter((i) => i.eInvoice === "issued").length
    if (last.invoices.length >= PACK_INVOICES_PER_PART || (inv.eInvoice === "issued" && issued >= PACK_EINVOICES_PER_PART)) {
      last = { invoices: [], permits: [] }
      parts.push(last)
    }
    last.invoices.push(inv)
  }
  for (const p of plan.permits.filter((x) => x.signedUrls.length)) {
    const home = parts.find((part) => part.invoices.some((i) => i.permitIds.includes(p.permitId))) || parts[parts.length - 1]
    home.permits.push(p)
  }
  return parts
}

// ---- the message ----

export interface PackContent {
  logoCid?: string
  facts: DocFacts
  invoices: PackInvoice[]
  /** what is attached, in order (Arabic / English) */
  attached: { ar: string; en: string }[]
  /** what is too big or took too long to attach: a view link instead */
  links: { ar: string; en: string; url: string }[]
  /** a big order goes in several e-mails: this is e-mail `part` of `parts` */
  part?: number
  parts?: number
}

export function orderPackSubject(number: string, customerPo = "", part = 1, parts = 1): string {
  const po = customerPo ? ` — أمر الشراء ${customerPo}` : ""
  const of = parts > 1 ? ` (${part} من ${parts})` : ""
  return `مستندات أمر البيع رقم ${number}${of}${po} — مصر للمحركات`
}

/** Formal Arabic with English beside it: greeting, one paragraph, the order's details, its invoices, attachments, links. */
export function buildOrderPackEmail(c: PackContent): { subject: string; text: string; html: string } {
  const f = c.facts
  const part = c.part || 1
  const parts = c.parts || 1
  const subject = orderPackSubject(f.number, f.customerPo, part, parts)
  const sent = c.invoices.filter((i) => i.eInvoice !== "reversed")
  const notIssued = sent.some((i) => i.eInvoice === "not_issued")
  const arPo = f.customerPo ? `بالإشارة إلى أمر الشراء الخاص بكم رقم ${f.customerPo}، ` : ""
  const enPo = f.customerPo ? `With reference to your PO No. ${f.customerPo}, p` : "P"
  const arIntro =
    parts > 1
      ? `${arPo}نتشرف بأن نرسل لسيادتكم المستندات الخاصة بأمر البيع رقم ${f.number}، وتُرسل على عدة رسائل لكبر حجمها، وهذه الرسالة ${part} من ${parts}، والمستندات المرفقة بها مبينة أدناه.`
      : `${arPo}نتشرف بأن نرسل لسيادتكم المستندات الخاصة بأمر البيع رقم ${f.number} مجمعة في رسالة واحدة، وهي مبينة أدناه.`
  const enIntro =
    parts > 1
      ? `${enPo}lease find attached the documents of sales order No. ${f.number}. Because of their size they are sent in several e-mails; this is e-mail ${part} of ${parts}, and its attachments are listed below.`
      : `${enPo}lease find attached the documents of sales order No. ${f.number} in one e-mail, listed below.`
  const arNote = "الفواتير المبين أمامها «لم تصدر بعد» مرفقة بنسختها من نظامنا، وسنرسل الفاتورة الإلكترونية فور اعتمادها على منظومة الفاتورة الإلكترونية بمصلحة الضرائب المصرية."
  const enNote = "Invoices marked “not issued yet” are attached as our own copy; we will send the e-invoice once it is validated on the Egyptian Tax Authority portal."
  const arValid = `الروابط صالحة لمدة ${DOC_LINK_DAYS} يومًا للعرض والطباعة فقط.`
  const enValid = `Links are valid for ${DOC_LINK_DAYS} days, to view and print only.`
  const details: { ar: string; en: string; value: string }[] = [
    { ar: "رقم أمر البيع", en: "Sales order No.", value: f.number },
    ...(f.date ? [{ ar: "التاريخ", en: "Date", value: f.date }] : []),
    ...(f.customerRequest ? [{ ar: "رقم طلبكم", en: "Your request No.", value: f.customerRequest }] : []),
    ...(f.customerPo ? [{ ar: "رقم أمر الشراء الخاص بكم", en: "Your PO No.", value: f.customerPo }] : []),
    { ar: "إجمالي أمر البيع شاملًا الضريبة", en: "Order total incl. VAT", value: `EGP ${money(f.total)}` },
  ]
  const eState = (i: PackInvoice) => (i.eInvoice === "issued" ? { ar: `صادرة (${i.uuid})`, en: `Issued (${i.uuid})` } : { ar: "لم تصدر بعد", en: "Not issued yet" })

  const plain = [
    `السادة/ ${f.customerName}`,
    "تحية طيبة وبعد،",
    "",
    arIntro,
    enIntro,
    "",
    "البيانات / Details",
    ...details.map((d) => `  ${d.ar} / ${d.en}: ${d.value}`),
    ...(sent.length
      ? ["", "الفواتير / Invoices", ...sent.map((i) => `  - ${i.number}${i.date ? ` — ${i.date}` : ""} — EGP ${money(i.amount)} — الفاتورة الإلكترونية / E-invoice: ${eState(i).ar} / ${eState(i).en}`)]
      : []),
    ...(notIssued ? ["", arNote, enNote] : []),
    "",
    "المرفقات / Attachments",
    ...c.attached.map((l) => `  - ${l.ar} / ${l.en}`),
    ...(c.links.length ? ["", "روابط / Links", ...c.links.map((l) => `  - ${l.ar} / ${l.en}:\n    ${l.url}`), `  (${arValid} / ${enValid})`] : []),
    "",
    "وتفضلوا بقبول فائق الاحترام،",
    "مصر للمحركات | Misr Motors",
  ].join("\n")

  const e = escapeHtml
  const muted = "color:#6b7280;font-size:13px"
  const enSpan = (s: string) => `<span dir="ltr" style="${muted}">${e(s)}</span>`
  const heading = (ar: string, en: string) =>
    `<tr><td style="padding:20px 24px 6px;font-weight:bold;font-size:15px;color:#0f3d6e">${e(ar)}&nbsp;&nbsp;${enSpan(en)}</td></tr>`
  const cell = (i: number) => `padding:8px 12px;${i ? "border-top:1px solid #e5e7eb;" : ""}`
  const html = `<!DOCTYPE html><html lang="ar" dir="rtl"><head><meta charset="UTF-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${e(subject)}</title></head>
<body style="margin:0;padding:0;background:#f3f4f6;font-family:Tahoma,Arial,sans-serif;color:#111827;direction:rtl">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f4f6;padding:24px 8px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:600px;background:#ffffff;border:1px solid #e5e7eb;border-radius:8px;text-align:right;font-size:15px;line-height:1.7">
<tr><td style="padding:16px 24px;border-bottom:4px solid #0f3d6e;border-radius:8px 8px 0 0"><table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr>
<td style="font-size:20px;font-weight:bold;color:#0f3d6e;vertical-align:middle">مصر للمحركات<br><span dir="ltr" style="font-weight:normal;font-size:14px;color:#6b7280">Misr Motors</span></td>
${c.logoCid ? `<td width="72" style="text-align:left;vertical-align:middle"><img src="cid:${e(c.logoCid)}" width="72" height="72" alt="Misr Motors" style="display:block;border:0;width:72px;height:72px"></td>` : ""}
</tr></table></td></tr>
<tr><td style="padding:20px 24px 0">السادة/ ${e(f.customerName)}<br>تحية طيبة وبعد،</td></tr>
<tr><td style="padding:12px 24px 0">${e(arIntro)}<div dir="ltr" style="${muted};text-align:left;margin-top:6px">${e(enIntro)}</div></td></tr>
${heading("البيانات", "Details")}
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:6px;border-collapse:separate">
${details.map((d, i) => `<tr><td style="${cell(i)}width:45%;${muted}">${e(d.ar)}<br>${enSpan(d.en)}</td><td dir="ltr" style="${cell(i)}text-align:left;font-weight:bold;word-break:break-all">${e(d.value)}</td></tr>`).join("\n")}
</table></td></tr>
${sent.length ? `${heading("الفواتير", "Invoices")}
<tr><td style="padding:0 24px"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="border:1px solid #e5e7eb;border-radius:6px;border-collapse:separate">
${sent
  .map(
    (inv, i) =>
      `<tr><td style="${cell(i)}"><strong dir="ltr">${e(inv.number)}</strong>${inv.date ? `<br><span style="${muted}">${e(inv.date)}</span>` : ""}</td><td dir="ltr" style="${cell(i)}text-align:left;font-weight:bold">EGP ${e(money(inv.amount))}</td><td style="${cell(i)}${muted}">${e(eState(inv).ar)}<br>${enSpan(eState(inv).en)}</td></tr>`,
  )
  .join("\n")}
</table>${notIssued ? `<div style="${muted};margin-top:6px">${e(arNote)}<br>${enSpan(enNote)}</div>` : ""}</td></tr>` : ""}
${heading("المرفقات", "Attachments")}
<tr><td style="padding:0 24px"><ul style="margin:0;padding-right:20px">${c.attached.map((l) => `<li style="margin-bottom:6px">${e(l.ar)}<br>${enSpan(l.en)}</li>`).join("")}</ul></td></tr>
${c.links.length ? `${heading("روابط", "Links")}
<tr><td style="padding:0 24px"><ul style="margin:0;padding-right:20px">${c.links
    .map((l) => `<li style="margin-bottom:6px"><a href="${e(l.url)}" style="color:#0f3d6e">${e(l.ar)}</a><br>${enSpan(l.en)}</li>`)
    .join("")}</ul><div style="${muted};margin-top:6px">${e(arValid)}<br>${enSpan(enValid)}</div></td></tr>` : ""}
<tr><td style="padding:20px 24px 24px">وتفضلوا بقبول فائق الاحترام،<br><strong>مصر للمحركات</strong> ${enSpan("Misr Motors")}</td></tr>
</table></td></tr></table>
</body></html>`
  return { subject, text: plain, html }
}

// ---- sending ----

async function logReady(db: Db): Promise<boolean> {
  const r = await db.from(DOC_EMAIL_LOG).select("log_id").limit(1)
  if (!r.error) return true
  if (isMissingRelation(r.error)) return false
  throw new Error(`read e-mail log: ${r.error.message || r.error}`)
}

/** The log does not take "sales-order-all" yet (its database update is missing). */
class PackKindNotAllowed extends Error {}
const isCheckViolation = (error: any) => String(error?.code || "") === "23514" || /doc_kind_check/.test(String(error?.message || ""))
async function insertLog(db: Db, row: Record<string, any>, claim = false): Promise<number | null> {
  const q = db.from(DOC_EMAIL_LOG).insert(row)
  const r = claim ? await q.select("log_id") : await q
  if (r.error && isCheckViolation(r.error)) throw new PackKindNotAllowed()
  if (r.error) throw new Error(`log e-mail: ${r.error.message || r.error}`)
  return claim ? Number((Array.isArray(r.data) ? r.data[0] : r.data)?.log_id) : null
}

export type PackOutcome =
  | (Extract<DocEmailOutcome, { status: "sent" }> & { attached: string[]; linked: string[]; part: number; parts: number })
  | Exclude<DocEmailOutcome, { status: "sent" }>

/** Sends the order's documents to `to` (the addresses the person confirmed). Manual only: called by the Send button. */
export async function sendOrderPack(
  db: Db,
  soId: number,
  opts: { to: unknown; userId?: number | null; environment?: EtaEnv; part?: number },
  deps: PackDeps = {},
): Promise<PackOutcome> {
  const d: PackDeps = { ...orderPackDefaults, ...deps }
  const now = d.now || (() => new Date())
  const startedAt = Date.now()
  const elapsed = d.elapsed || (() => Date.now() - startedAt)
  const plan = await orderPackPlan(db, soId, opts.environment)
  if (!plan) return { status: "not_found" }
  if (!(await logReady(db))) return { status: "db_update_needed" }
  const allParts = packParts(plan)
  const partNo = Number.isSafeInteger(opts.part) && opts.part! >= 1 ? opts.part! : 1
  if (partNo > allParts.length) return { status: "failed", error: `This order now goes in ${allParts.length} e-mail(s); there is no e-mail ${partNo}. Open the window again.` }
  const mine = allParts[partNo - 1]
  const to = emailList(Array.isArray(opts.to) ? opts.to.join(",") : opts.to)
  const earlier = must(await db.from(DOC_EMAIL_LOG).select("log_id").eq("doc_kind", PACK_KIND).eq("doc_id", soId), "read e-mail log") as any[]
  const base = { doc_kind: PACK_KIND, doc_id: soId, attempt: earlier.length + 1, created_by: opts.userId ?? null, created_at: now().toISOString() }
  const cfg = emailConfig(d.env || process.env)
  let logId: number
  try {
    if (!cfg.ok) {
      const error = `Not set: ${cfg.missing.join(", ")}`
      await insertLog(db, { ...base, status: "not_configured", error })
      return { status: "not_configured", error }
    }
    if (!to.length) {
      await insertLog(db, { ...base, status: "no_email", error: "No e-mail address." })
      return { status: "no_email" }
    }
    logId = (await insertLog(db, { ...base, status: "sending", sent_to: to.join(", ") }, true))!
  } catch (e) {
    if (e instanceof PackKindNotAllowed) return { status: "db_update_needed" }
    throw e
  }
  const finish = async (patch: Record<string, any>) => must(await db.from(DOC_EMAIL_LOG).update(patch).eq("log_id", logId), "save e-mail result")
  const hide = (s: string) => (cfg.pass ? s.split(cfg.pass).join("***") : s).slice(0, 500)
  const fail = async (error: string) => {
    const safe = hide(error)
    console.error(`[email] sales order ${soId} documents: ${safe}`)
    await finish({ status: "failed", error: safe }).catch(() => undefined)
    return { status: "failed" as const, error: safe, to, logId }
  }
  const session = d.toPdf ? null : pdfSession()
  const toPdf = d.toPdf || session!.toPdf
  try {
    const at = now()
    const link = (kind: "invoice" | "sales-order", id: number) => docLinkUrl(cfg.baseUrl, kind, id, cfg.secret, at)
    const logo = await (d.loadLogo ? d.loadLogo() : defaultLoadLogo(cfg.baseUrl)).catch(() => null)
    let room = MAX_ATTACHMENT_BYTES - (logo?.length || 0)
    const files: MailAttachment[] = []
    const attached: { ar: string; en: string }[] = []
    const links: { ar: string; en: string; url: string }[] = []
    const sent = mine.invoices

    // 1. the e-invoices from the portal: all of them, or nothing is sent
    for (const inv of sent.filter((i) => i.eInvoice === "issued")) {
      if (elapsed() > PACK_EINVOICE_UNTIL_MS) return await fail(`Too many e-invoices to prepare in one e-mail (stopped at ${inv.number}). Send the invoices from their own windows.`)
      const pdf = await portalPrintout(db, { docId: Number(inv.doc.doc_id) }, d)
      if (!pdf.ok) return await fail(`The e-invoice of invoice ${inv.number} could not be downloaded from the portal: ${pdf.message}`)
      const bytes = Buffer.from(pdf.pdf)
      if (bytes.length > room) return await fail(`The e-invoices are too big for one e-mail (at invoice ${inv.number}). Send the invoices from their own windows.`)
      room -= bytes.length
      files.push({ filename: `e-invoice-${safeFileName(inv.number)}.pdf`, content: bytes, contentType: "application/pdf" })
      attached.push({ ar: `الفاتورة الإلكترونية ${inv.number} (PDF) من بوابة مصلحة الضرائب`, en: `E-invoice ${inv.number} (PDF) from the ETA portal` })
    }

    // 2. our own prints: the sales order, then each invoice (a link when it fails, is too big, or time is short)
    const print = async (kind: "invoice" | "sales-order", id: number, number: string, filename: string, label: { ar: string; en: string }) => {
      let bytes: Buffer | null = null
      if (elapsed() <= PACK_ATTACH_UNTIL_MS) {
        try {
          bytes = await toPdf(link(kind, id))
        } catch (e: any) {
          console.error(`[email] sales order ${soId}: the ${kind} ${number} PDF could not be made: ${hide(String(e?.message || e))}`)
        }
      }
      if (bytes?.length && bytes.length <= room) {
        room -= bytes.length
        files.push({ filename, content: bytes, contentType: "application/pdf" })
        attached.push({ ar: `${label.ar} (PDF)`, en: `${label.en} (PDF)` })
      } else links.push({ ...label, url: link(kind, id) })
    }
    if (partNo === 1) await print("sales-order", soId, plan.facts.number, `sales-order-${safeFileName(plan.facts.number)}.pdf`, { ar: `أمر البيع ${plan.facts.number}`, en: `Sales order ${plan.facts.number}` })
    for (const inv of sent) {
      const label = inv.eInvoice === "issued" ? { ar: `الفاتورة ${inv.number}`, en: `Invoice ${inv.number}` } : { ar: `الفاتورة ${inv.number} (لم تصدر إلكترونيًا بعد)`, en: `Invoice ${inv.number} (e-invoice not issued yet)` }
      await print("invoice", inv.invoiceId, inv.number, `misr-motors-invoice-${safeFileName(inv.number)}.pdf`, label)
    }

    // 3. the signed delivery permits only (one at a time, so a slow download cannot use up the time)
    for (const p of mine.permits) {
      const label = (n: string) => ({ ar: `إذن التسليم ${p.number} موقعًا${n}`, en: `Signed delivery permit ${p.number}${n}` })
      const asLinks = () => p.signedUrls.forEach((url, i) => links.push({ ...label(p.signedUrls.length > 1 ? ` (${i + 1})` : ""), url }))
      if (elapsed() > PACK_ATTACH_UNTIL_MS) {
        asLinks()
        continue
      }
      const [copy] = fitAttachments(await signedPermitCopies(db, [{ permit_id: p.permitId, permit_no: p.number }], d.fetchFile || defaultFetchFile), room)
      if (copy?.state === "attached") {
        room -= copy.attachments.reduce((t, a) => t + (a.content?.length || 0), 0)
        files.push(...copy.attachments)
        attached.push(label(""))
      } else asLinks()
    }

    const content = buildOrderPackEmail({ ...(logo ? { logoCid: LOGO_CID } : {}), facts: plan.facts, invoices: sent, attached, links, part: partNo, parts: allParts.length })
    const message: MailMessage = {
      from: { name: cfg.fromName, address: cfg.user },
      to,
      bcc: cfg.bcc.filter((b) => !to.includes(b)),
      ...content,
      attachments: [...(logo ? [{ filename: "misr-motors-logo.png", content: logo, contentType: "image/png", cid: LOGO_CID }] : []), ...files],
    }
    try {
      await (d.transport || gmailTransport({ user: cfg.user, pass: cfg.pass })).send(message)
    } catch (e: any) {
      return await fail(`The e-mail could not be sent: ${e?.message || e}`)
    }
    await finish({ status: "sent", error: null, sent_at: now().toISOString() })
    return { status: "sent", to, logId, attached: attached.map((a) => a.en), linked: links.map((l) => l.en), part: partNo, parts: allParts.length }
  } catch (e: any) {
    return await fail(String(e?.message || e))
  } finally {
    await session?.close()
  }
}

// ---- what the Send window shows ----

export interface OrderPackView {
  dbReady: boolean
  configured: boolean
  number: string
  customerName: string
  suggested: string[]
  maxRecipients: number
  invoices: { number: string; date: string; amount: number; eInvoice: EInvoiceState }[]
  permits: { number: string; signed: boolean }[]
  /** how many e-mails it goes in (1 for most orders) */
  parts: number
  history: { status: string; sentTo: string; at: string; error: string | null }[]
}

/** The Send window for "everything": who it goes to, what goes (and what is left out), earlier sends. Reads only. */
export async function orderPackView(db: Db, soId: number, opts: { environment?: EtaEnv } = {}, deps: PackDeps = {}): Promise<OrderPackView | null> {
  const d: PackDeps = { ...orderPackDefaults, ...deps }
  const plan = await orderPackPlan(db, soId, opts.environment)
  if (!plan) return null
  const ready = await logReady(db)
  const now = (d.now || (() => new Date()))().getTime()
  const rows = ready ? (must(await db.from(DOC_EMAIL_LOG).select("*").eq("doc_kind", PACK_KIND).eq("doc_id", soId), "read e-mail log") as any[]) : []
  return {
    dbReady: ready,
    configured: emailConfig(d.env || process.env).ok,
    number: plan.facts.number,
    customerName: plan.facts.customerName,
    suggested: plan.suggested,
    maxRecipients: MAX_RECIPIENTS,
    invoices: plan.invoices.map((i) => ({ number: i.number, date: i.date, amount: i.amount, eInvoice: i.eInvoice })),
    permits: plan.permits.map((p) => ({ number: p.number, signed: p.signedUrls.length > 0 })),
    parts: packParts(plan).length,
    history: rows
      .sort((a, b) => String(b.created_at).localeCompare(String(a.created_at)) || Number(b.log_id) - Number(a.log_id))
      .map((r) => {
        // a send cut off before it finished (the server stopped it) reads as not sent
        const stale = r.status === "sending" && now - (Date.parse(text(r.created_at)) || 0) > SENDING_STALE_MS
        return { status: stale ? "failed" : String(r.status), sentTo: text(r.sent_to), at: text(r.sent_at || r.created_at), error: stale ? "Cut off while sending; it may not have gone out." : r.error ?? null }
      }),
  }
}
