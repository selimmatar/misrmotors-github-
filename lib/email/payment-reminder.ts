// A polite payment reminder to a customer with invoices past their due date (owner, 2026-12-11), sent from the
// accountant's AI Assistant card after Confirm. Formal Arabic only, in the company e-mail template with the logo. Sent through the same Gmail
// sender as the other e-mails; one card sends at most once (idempotency_log, operation "payment_reminder_email").
import { excludeReplaced } from "@/lib/ar-live"
import { gmailTransport, isEmailAddress, type MailTransport } from "./smtp"
import { defaultLoadLogo, emailConfig, LOGO_CID, MAX_RECIPIENTS, type EmailEnvVars } from "../eta/invoice-email"

type Db = any
export const REMINDER_OPERATION = "payment_reminder_email"
export type LateInvoice = { invoiceId: number; number: string; due: string; left: number; late: boolean }
export interface ReminderDeps {
  transport?: MailTransport
  env?: EmailEnvVars
  /** the company logo at the top of the e-mail (tests inject one); null: sent without it */
  loadLogo?: () => Promise<Buffer | null>
}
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
export function buildReminderEmail(customer: string, invoices: LateInvoice[], logoCid?: string): { subject: string; text: string; html: string } {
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
    ...invoices.map((i) => `- ${i.number} | ${i.due}${mark(i)} | ${fmt(i.left)} جنيه`),
    "",
    `إجمالي المستحق: ${fmt(total)} جنيه مصري`,
    "",
    closing,
    "وتفضلوا بقبول فائق الاحترام،",
    "مصر للمحركات — قسم الحسابات",
  ].join("\n")
  const cell = "padding:8px 12px;border-top:1px solid #e5e7eb"
  const head = "padding:8px 12px;background:#f3f4f6;color:#0f3d6e;font-weight:bold;font-size:14px"
  const rows = invoices
    .map((i) => `<tr><td dir="ltr" style="${cell};text-align:right;white-space:nowrap">${esc(i.number)}</td><td style="${cell}"><span dir="ltr" style="white-space:nowrap">${esc(i.due)}</span>${mark(i) ? `<span style="color:#b91c1c;font-weight:bold">${esc(mark(i))}</span>` : ""}</td><td dir="ltr" style="${cell};text-align:left;font-weight:bold">${fmt(i.left)}</td></tr>`)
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
<tr><td style="padding:16px 24px 0">${esc(closing)}</td></tr>
<tr><td style="padding:16px 24px 24px">وتفضلوا بقبول فائق الاحترام،<br><strong>مصر للمحركات</strong> — قسم الحسابات</td></tr>
</table></td></tr></table>
</body></html>`
  return { subject, text, html }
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
  const content = buildReminderEmail(opts.customer, invoices, logo ? LOGO_CID : undefined)
  try {
    await (d.transport || gmailTransport({ user: cfg.user, pass: cfg.pass })).send({
      from: { name: cfg.fromName, address: cfg.user },
      to,
      bcc: cfg.bcc.filter((b) => !to.includes(b)),
      ...content,
      ...(logo ? { attachments: [{ filename: "misr-motors-logo.png", content: logo, contentType: "image/png", cid: LOGO_CID }] } : {}),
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
