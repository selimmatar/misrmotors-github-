// A polite payment reminder to a customer with invoices past their due date (owner, 2026-12-11), sent from the
// accountant's AI Assistant card after Confirm. Formal Arabic first, English below. Sent through the same Gmail
// sender as the other e-mails; one card sends at most once (idempotency_log, operation "payment_reminder_email").
import { excludeReplaced } from "@/lib/ar-live"
import { gmailTransport, isEmailAddress, type MailTransport } from "./smtp"
import { emailConfig, MAX_RECIPIENTS, type EmailEnvVars } from "../eta/invoice-email"

type Db = any
export const REMINDER_OPERATION = "payment_reminder_email"
export type LateInvoice = { invoiceId: number; number: string; due: string; left: number; late: boolean }
export interface ReminderDeps {
  transport?: MailTransport
  env?: EmailEnvVars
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

export function buildReminderEmail(customer: string, invoices: LateInvoice[]): { subject: string; text: string; html: string } {
  const total = money(invoices.reduce((s, i) => s + i.left, 0))
  // all late → the overdue wording; otherwise a friendly reminder of the due dates that never says "late"
  // (a late one in the list is marked in its row)
  const allLate = invoices.every((i) => i.late)
  const arIntro = allLate
    ? "نود أن نحيط سيادتكم علمًا بأن الفواتير التالية قد تجاوزت تاريخ استحقاقها، ونرجو التكرم بسداد المبالغ المستحقة في أقرب وقت ممكن."
    : "نود تذكير سيادتكم بالفواتير التالية وموعد استحقاق كل منها، ونرجو التكرم بالسداد في الموعد المحدد."
  const enIntro = allLate
    ? "The invoices below are past their due date. We kindly ask you to settle the amounts due at your earliest convenience."
    : "This is a friendly reminder of the invoices below and their due dates. We kindly ask you to settle each one by its due date."
  const subject = allLate ? `تذكير بمستحقات متأخرة | Payment reminder — ${customer}` : `تذكير بموعد السداد | Payment reminder — ${customer}`
  const mark = (i: LateInvoice) => (allLate || !i.late ? "" : " (overdue)")
  const lines = invoices.map((i) => `- ${i.number} | ${i.due}${mark(i)} | ${fmt(i.left)} EGP`).join("\n")
  const text = [
    `السادة/ ${customer} المحترمين،`,
    "تحية طيبة وبعد،",
    arIntro,
    lines,
    `إجمالي المستحق: ${fmt(total)} جنيه مصري`,
    "وفي حال تم السداد بالفعل، نرجو التكرم بإرسال ما يفيد ذلك، مع خالص الشكر.",
    "وتفضلوا بقبول فائق الاحترام،",
    "مصر للمحركات — قسم الحسابات",
    "",
    `Dear ${customer},`,
    enIntro,
    lines,
    `Total due: ${fmt(total)} EGP`,
    "If you have already paid, please send us the payment details. Thank you.",
    "Misr Motors — Accounts",
  ].join("\n")
  const rows = invoices.map((i) => `<tr><td style="padding:4px 8px;border:1px solid #ddd" dir="ltr">${esc(i.number)}</td><td style="padding:4px 8px;border:1px solid #ddd" dir="ltr">${esc(i.due)}${mark(i)}</td><td style="padding:4px 8px;border:1px solid #ddd;text-align:end" dir="ltr">${fmt(i.left)}</td></tr>`).join("")
  const table = (h: [string, string, string]) =>
    `<table style="border-collapse:collapse;margin:8px 0"><tr>${h.map((x) => `<th style="padding:4px 8px;border:1px solid #ddd;background:#f3f4f6">${x}</th>`).join("")}</tr>${rows}</table>`
  const html = `<div style="font-family:Arial,sans-serif;font-size:14px;line-height:1.6">
<div dir="rtl" lang="ar"><p>السادة/ ${esc(customer)} المحترمين،<br>تحية طيبة وبعد،</p>
<p>${arIntro}</p>
${table(["رقم الفاتورة", "تاريخ الاستحقاق", "المستحق (ج.م)"])}
<p><strong>إجمالي المستحق: <span dir="ltr">${fmt(total)}</span> جنيه مصري</strong></p>
<p>وفي حال تم السداد بالفعل، نرجو التكرم بإرسال ما يفيد ذلك، مع خالص الشكر.<br>وتفضلوا بقبول فائق الاحترام،<br>مصر للمحركات — قسم الحسابات</p></div>
<hr style="border:0;border-top:1px solid #ddd;margin:16px 0">
<div dir="ltr" lang="en"><p>Dear ${esc(customer)},</p><p>${enIntro}</p>
${table(["Invoice", "Due date", "Due (EGP)"])}
<p><strong>Total due: ${fmt(total)} EGP</strong></p><p>If you have already paid, please send us the payment details. Thank you.<br>Misr Motors — Accounts</p></div></div>`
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
  const content = buildReminderEmail(opts.customer, invoices)
  try {
    await (d.transport || gmailTransport({ user: cfg.user, pass: cfg.pass })).send({ from: { name: cfg.fromName, address: cfg.user }, to, bcc: cfg.bcc.filter((b) => !to.includes(b)), ...content })
  } catch (e: any) {
    const error = String(e?.message || e).split(cfg.pass).join("***").slice(0, 300)
    console.error(`[email] payment reminder ${opts.customerId}: ${error}`)
    await finish({ status: "failed", error_message: error })
    return { status: "failed", error }
  }
  await finish({ status: "completed", completed_at: new Date().toISOString() })
  return { status: "sent", to, total: money(invoices.reduce((s, i) => s + i.left, 0)), count: invoices.length }
}
