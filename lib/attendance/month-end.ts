// The month-end e-mail (owner 2026-12-23, addition 9): on the 24th, the day before the salary period ends, the CEO
// gets one e-mail with what to do before approving salaries: missing scans to fix, salaries waiting, missing bank
// details, staff with no salary in HR. Formal Arabic, no amounts, to the CEO users only (no archive copy: salary
// matters). Once a period (idempotency_log). The daily job runs once a day, so a send that failed (or was cut off) on
// the 24th is tried again on the 25th, the period's last day.
import { gmailTransport, isEmailAddress, type MailTransport } from "../email/smtp"
import { defaultLoadLogo, emailConfig, LOGO_CID, type EmailEnvVars } from "../eta/invoice-email"
import { attendanceReady } from "./board"
import { monthCloseReady } from "./months"
import { loadPayout } from "./payout"
import { arDigits } from "./rules-sheet"
import { cairoParts, periodOfDay } from "./time"

export const MONTH_END_OPERATION = "attendance_month_end_email"
export const MONTH_END_DAY = 24
/** The daily job (60 s) runs the e-invoice job first; the reminder starts only before this point (SMTP may take 20 s). */
export const MONTH_END_START_BY_MS = 30_000
const STALE_MS = 30 * 60_000 // a claim still "processing" after this was cut off

export interface MonthEndFacts {
  month: string
  from: string
  to: string
  missingScans: string[] // names
  tripsPending: string[] // names: field days whose trip time waits for the CEO (trial month)
  waiting: number // drafts not approved yet
  noBank: { name: string; account: boolean; nationalId: boolean }[]
  noSalary: string[]
}

export interface MonthEndDeps {
  env?: EmailEnvVars
  transport?: MailTransport
  loadLogo?: () => Promise<Buffer | null>
}

export type MonthEndOutcome =
  | { status: "sent"; to: string[] }
  | { status: "not_due" }
  | { status: "not_ready" }
  | { status: "already_sent" }
  | { status: "busy" }
  | { status: "no_recipient" }
  | { status: "not_configured"; error: string }
  | { status: "failed"; error: string }

/** The salary month to remind about when today (Cairo) is the 24th or the 25th (the retry); else null. */
export function monthEndDue(now: Date): string | null {
  const day = cairoParts(now).day
  const d = Number(day.slice(8, 10))
  return d === MONTH_END_DAY || d === MONTH_END_DAY + 1 ? periodOfDay(day) : null
}

export async function monthEndFacts(db: any, month: string, now: Date): Promise<MonthEndFacts | null> {
  const payout = await loadPayout(db, month, now)
  if (!payout) return null
  const { board, details } = payout
  const paid = board.rows.filter((r) => r.status !== "no_salary")
  return {
    month: board.month,
    from: board.from,
    to: board.to,
    missingScans: paid.filter((r) => r.status === "draft" && r.draft?.flags.includes("missing_scans")).map((r) => r.name),
    tripsPending: paid.filter((r) => r.status === "draft" && r.draft?.flags.includes("trips_pending")).map((r) => r.name),
    waiting: paid.filter((r) => r.status === "draft").length,
    noBank: paid
      .map((r) => ({ name: r.name, account: !!details.get(r.employeeId)?.account, nationalId: !!details.get(r.employeeId)?.nationalId }))
      .filter((p) => !p.account || !p.nationalId),
    noSalary: board.rows.filter((r) => r.status === "no_salary").map((r) => r.name),
  }
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const dmy = (iso: string) => arDigits(iso.split("-").reverse().join("/"))

export function buildMonthEndEmail(f: MonthEndFacts, baseUrl: string, logoCid?: string): { subject: string; text: string; html: string } {
  const period = `من ${dmy(f.from)} إلى ${dmy(f.to)}`
  const subject = `تذكير قبل نهاية فترة الرواتب ${period}`
  const items: { title: string; lines: string[]; note?: string }[] = []
  if (f.missingScans.length)
    items.push({ title: `بصمات ناقصة تحتاج إلى تصحيح (${arDigits(f.missingScans.length)})`, lines: f.missingScans, note: "لا تُعتمد رواتبهم ضمن «اعتماد الكل» حتى تُصحَّح، ثم تُعتمد كلٌّ على حدة." })
  if (f.tripsPending.length)
    items.push({
      title: `أيام عمل خارجي بانتظار اعتماد وقت الطريق (${arDigits(f.tripsPending.length)})`,
      lines: f.tripsPending,
      note: "لا تُعتمد رواتبهم ضمن «اعتماد الكل» حتى يُعتمد وقت الطريق أو يُرفض في تبويب «الشهر» بصفحة الحضور، ثم تُعتمد كلٌّ على حدة.",
    })
  if (f.noBank.length)
    items.push({
      title: `بيانات بنكية ناقصة (${arDigits(f.noBank.length)})`,
      lines: f.noBank.map((p) => `${p.name} — ${[!p.account && "لا يوجد رقم حساب بنكي", !p.nationalId && "لا يوجد رقم قومي"].filter(Boolean).join("، ")}`),
      note: "تُستكمل من الموارد البشرية، وإلا يُصرف لهم نقداً من كشف الصرف النقدي.",
    })
  if (f.noSalary.length) items.push({ title: `لا يوجد راتب مسجّل في الموارد البشرية (${arDigits(f.noSalary.length)})`, lines: f.noSalary, note: "لن يُصرف لهم شيء ما لم يُسجَّل الراتب." })
  const waiting = f.waiting
    ? `عدد الرواتب بانتظار الاعتماد: ${arDigits(f.waiting)}، ويمكن اعتمادها ابتداءً من يوم ${dmy(nextDay(f.to))}.`
    : "لا توجد رواتب بانتظار الاعتماد."
  const intro = `تنتهي فترة الرواتب الحالية (${period}) يوم ${dmy(f.to)}. ${waiting}`
  const open = `للمراجعة: ${baseUrl} ثم الموارد البشرية › الحضور.`
  const text = [
    "السيد المدير التنفيذي،",
    "تحية طيبة وبعد،",
    "",
    intro,
    "",
    ...(items.length ? items.flatMap((i) => [i.title + ":", ...i.lines.map((l) => `- ${l}`), ...(i.note ? [i.note] : []), ""]) : ["لا توجد ملاحظات أخرى قبل الاعتماد.", ""]),
    open,
    "",
    "وتفضلوا بقبول فائق الاحترام،",
    "نظام مصر موتورز",
  ].join("\n")
  const html = `<!DOCTYPE html>
<html lang="ar" dir="rtl"><head><meta charset="utf-8" /><title>${esc(subject)}</title></head>
<body dir="rtl" style="font-family: Tahoma, Arial, sans-serif; color: #111; line-height: 1.7; text-align: right;">
${logoCid ? `<p><img src="cid:${logoCid}" alt="مصر موتورز" style="height: 56px;" /></p>` : ""}
<p>السيد المدير التنفيذي،<br />تحية طيبة وبعد،</p>
<p>${esc(intro)}</p>
${
  items.length
    ? items.map((i) => `<h3 style="margin: 16px 0 4px;">${esc(i.title)}</h3><ul>${i.lines.map((l) => `<li>${esc(l)}</li>`).join("")}</ul>${i.note ? `<p style="color: #444;">${esc(i.note)}</p>` : ""}`).join("\n")
    : "<p>لا توجد ملاحظات أخرى قبل الاعتماد.</p>"
}
<p>للمراجعة: <a href="${esc(baseUrl)}">${esc(baseUrl)}</a> ثم الموارد البشرية › الحضور.</p>
<p>وتفضلوا بقبول فائق الاحترام،<br />نظام مصر موتورز</p>
</body></html>`
  return { subject, text, html }
}

const nextDay = (iso: string) => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)

/** The active CEO users' e-mail addresses. */
async function ceoAddresses(db: any): Promise<string[]> {
  const { data, error } = await db.from("users").select("email, role, roles, is_active").eq("is_active", true)
  if (error) throw new Error(`ceo users: ${error.message || error}`)
  const out = ((data ?? []) as any[])
    .filter((u) => (Array.isArray(u.roles) ? u.roles.includes("ceo") : false) || u.role === "ceo")
    .map((u) => String(u.email ?? "").trim())
    .filter(isEmailAddress)
  return [...new Set(out)]
}

/** Run by the daily job: sends the month-end e-mail on the 24th, once a period. */
export async function runMonthEnd(db: any, now: Date, deps: MonthEndDeps = {}): Promise<MonthEndOutcome> {
  const month = monthEndDue(now)
  if (!month) return { status: "not_due" }
  if (!(await attendanceReady(db)) || !(await monthCloseReady(db))) return { status: "not_ready" }
  const cfg = emailConfig(deps.env || process.env)
  if (!cfg.ok) return { status: "not_configured", error: `Not set: ${cfg.missing.join(", ")}` }
  const to = await ceoAddresses(db)
  if (!to.length) return { status: "no_recipient" }

  const key = month
  const claim = await db
    .from("idempotency_log")
    .insert({
      operation_type: MONTH_END_OPERATION,
      idempotency_key: key,
      entity_type: "attendance_month",
      entity_id: Number(month.replace("-", "")),
      status: "processing",
      created_at: now.toISOString(),
    })
  if (claim.error) {
    if (claim.error.code !== "23505") throw new Error(`claim month-end: ${claim.error.message || claim.error}`)
    const { data: row } = await db
      .from("idempotency_log")
      .select("status, created_at")
      .eq("operation_type", MONTH_END_OPERATION)
      .eq("idempotency_key", key)
      .maybeSingle()
    if (row?.status === "completed") return { status: "already_sent" }
    const stale = row?.status === "processing" && now.getTime() - Date.parse(row.created_at ?? "") > STALE_MS
    if (row?.status !== "failed" && !stale) return { status: "busy" }
    const retry = await db
      .from("idempotency_log")
      .update({ status: "processing", error_message: null, created_at: now.toISOString() })
      .eq("operation_type", MONTH_END_OPERATION)
      .eq("idempotency_key", key)
      .eq("status", row.status)
      .select("id")
    if (retry.error || !retry.data?.length) return { status: "busy" }
  }
  const finish = (patch: Record<string, unknown>) => db.from("idempotency_log").update(patch).eq("operation_type", MONTH_END_OPERATION).eq("idempotency_key", key)
  // the password as typed (Google shows it in groups of 4) and as sent
  const secrets = [String((deps.env || process.env).EMAIL_SMTP_PASS || "").trim(), cfg.pass].filter(Boolean)
  const hide = (s: string) => secrets.reduce((out, p) => out.split(p).join("***"), s).slice(0, 300)
  try {
    const facts = await monthEndFacts(db, month, now)
    if (!facts) throw new Error(`no salary period for ${month}`)
    const logo = await (deps.loadLogo ? deps.loadLogo() : defaultLoadLogo(cfg.baseUrl)).catch(() => null)
    const content = buildMonthEndEmail(facts, cfg.baseUrl, logo ? LOGO_CID : undefined)
    await (deps.transport || gmailTransport({ user: cfg.user, pass: cfg.pass })).send({
      from: { name: cfg.fromName, address: cfg.user },
      to,
      ...content,
      attachments: logo ? [{ filename: "misr-motors-logo.png", content: logo, contentType: "image/png", cid: LOGO_CID }] : [],
    })
  } catch (e: any) {
    const error = hide(String(e?.message || e))
    console.error(`[attendance] month-end e-mail ${month}: ${error}`)
    await finish({ status: "failed", error_message: error })
    return { status: "failed", error }
  }
  await finish({ status: "completed", completed_at: new Date().toISOString() })
  return { status: "sent", to }
}
