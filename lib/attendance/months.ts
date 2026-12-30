// The monthly salary close (spec 2026-12-22 §5.5): every worker's draft for a salary period, the CEO's adjustment,
// approval that freezes the month, and reopening with a reason. Salaries come from HR (employee_compensation).
import { employeeDays, loadEmployees, loadRange, periodOf, type Employee } from "./board"
import { summarisePeriod } from "./rules"
import { cairoParts, daysBetween, PERIOD_END_KEY, periodEnd, salaryPeriod } from "./time"
import { draftPay, employedDaysIn, payRecordOf, type Draft, type PayRecord } from "./pay"
import { leaveBalance } from "./leave"
import { loadAdvanceDue } from "./advances"
import { checkTeamBonus, parseTeamBonus, teamBonusFor, TEAM_BONUS_KEY } from "./team-bonus"

export type MonthStatus = "no_salary" | "draft" | "approved"
export interface MonthRow {
  employeeId: number
  name: string
  number: string | null
  status: MonthStatus
  draft: Draft | null // live for a draft, frozen for an approved month, null without a salary in HR
  adjust: { amount: number; reason: string | null }
  hasBank: boolean
  approvedAt: string | null
  reopenedAt: string | null
}

const must = <T>({ data, error }: { data: T; error: any }): T => {
  if (error) throw new Error(error.message)
  return data
}
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)

export interface PayPerson extends PayRecord {
  bankName: string | null
  account: string | null
}

/** The active pay record of each employee (HR › Compensation). */
export async function loadPayRecords(db: any, ids: number[]): Promise<Map<number, PayPerson>> {
  if (!ids.length) return new Map()
  const rows: any[] = must(
    await db
      .from("employee_compensation")
      .select(
        "employee_id, effective_date, base_salary, housing_allowance, transportation_allowance, meal_allowance, other_allowances, social_insurance, income_tax, other_deductions, bank_name, bank_account_number",
      )
      .eq("is_active", true)
      .in("employee_id", ids),
  ) ?? []
  const out = new Map<number, PayPerson>()
  // more than one active row should not happen; the latest effective date wins
  for (const r of [...rows].sort((a, b) => String(a.effective_date ?? "").localeCompare(String(b.effective_date ?? "")))) {
    if (!(num(r.base_salary) > 0)) continue
    out.set(Number(r.employee_id), {
      ...payRecordOf(r),
      bankName: r.bank_name ? String(r.bank_name) : null,
      account: r.bank_account_number ? String(r.bank_account_number).trim() || null : null,
    })
  }
  return out
}

export async function loadSetting(db: any, key: string): Promise<string | null> {
  const { data, error } = await db.from("attendance_settings").select("value").eq("key", key).maybeSingle()
  return error || data?.value === undefined || data?.value === null ? null : String(data.value)
}

/** Every worker's month (or only `only`). Approved months are read back frozen; drafts are worked out now. */
export async function monthRows(db: any, month: string, now: Date, only?: number[]) {
  const period = await periodOf(db, month)
  if (!period) return null
  let employees: Employee[] = await loadEmployees(db, period.from)
  // someone hired after the period does not belong to it
  employees = employees.filter((e) => !e.startDay || e.startDay <= period.to)
  if (only) employees = employees.filter((e) => only.includes(e.employeeId))
  const ids = employees.map((e) => e.employeeId)
  const [data, pay, storedRows, bonusText, advances, teamText] = await Promise.all([
    loadRange(db, period.from, period.to, only),
    loadPayRecords(db, ids),
    ids.length ? db.from("attendance_months").select("*").eq("month", month).in("employee_id", ids) : { data: [], error: null },
    loadSetting(db, "perfect_bonus"),
    loadAdvanceDue(db, ids, month),
    loadSetting(db, `${TEAM_BONUS_KEY}${month}`),
  ])
  const teamBonus = parseTeamBonus(teamText)
  const stored = new Map<number, any>((must(storedRows) as any[] ?? []).map((r) => [Number(r.employee_id), r]))
  const perfectBonus = Math.max(0, num(bonusText))
  const periodDays = daysBetween(period.from, period.to).length
  const rows: MonthRow[] = employees.map((e) => {
    const s = stored.get(e.employeeId)
    const p = pay.get(e.employeeId)
    const adjust = { amount: num(s?.adjust_amount), reason: s?.adjust_reason ?? null }
    const base = {
      employeeId: e.employeeId,
      name: e.name,
      number: e.number,
      adjust,
      hasBank: !!p?.account,
      approvedAt: s?.approved_at ?? null,
      reopenedAt: s?.reopened_at ?? null,
    }
    if (s?.status === "approved" && s.lines) return { ...base, status: "approved", draft: s.lines as Draft }
    if (!p) return { ...base, status: "no_salary", draft: null }
    const summary = summarisePeriod(employeeDays(data, e, period.from, period.to, now))
    const draft = draftPay({
      summary,
      pay: p,
      perfectBonus,
      adjust,
      teamBonus: teamBonusFor(teamBonus, e.employeeId),
      employedDays: employedDaysIn(period.from, period.to, e.startDay, e.endDay),
      periodDays,
      advances: advances.get(e.employeeId),
    })
    return { ...base, status: "draft", draft }
  })
  return { month, ...period, perfectBonus, teamBonus, rows }
}

type Result = { ok: true; [k: string]: unknown } | { ok: false; status: number; error: string }
const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number)
  const i = y * 12 + (m - 1) + by
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
}
const fail = (status: number, error: string): Result => ({ ok: false, status, error })
const MONTH = /^\d{4}-\d{2}$/
export const CEO_ONLY_ACTIONS = new Set(["month_approve", "month_approve_all", "month_reopen", "set_perfect_bonus", "set_period_end", "set_team_bonus"])

async function approveRow(db: any, row: MonthRow, month: string, to: string, actor: number | null, now: Date): Promise<Result> {
  const stamp = now.toISOString()
  if (row.status === "approved") return { ok: true, already: true }
  if (row.status === "no_salary" || !row.draft) return fail(400, "no_salary")
  // by the calendar too: days that are not counted yet would otherwise look finished
  if (row.draft.flags.includes("not_ended") || cairoParts(now).day <= to) return fail(409, "not_ended")
  const { error } = await db.from("attendance_months").upsert(
    {
      employee_id: row.employeeId,
      month,
      status: "approved",
      adjust_amount: row.adjust.amount,
      adjust_reason: row.adjust.reason,
      lines: row.draft,
      net: row.draft.net,
      approved_by: actor,
      approved_at: stamp,
      updated_by: actor,
      updated_at: stamp,
    },
    { onConflict: "employee_id,month" },
  )
  return error ? fail(500, error.message) : { ok: true }
}

/** The month-close actions; null when `body.action` is not one of them. */
/** Whether the part-2 table is in the database (its SQL is applied separately from stage 1). */
export async function monthCloseReady(db: any): Promise<boolean> {
  try {
    const { error } = await db.from("attendance_months").select("id").limit(1)
    return !error
  } catch {
    return false
  }
}

export async function runMonthAction(db: any, body: any, actor: number | null, now: Date, ceo: boolean): Promise<Result | null> {
  const action = String(body?.action ?? "")
  if (CEO_ONLY_ACTIONS.has(action) && !ceo) return fail(403, "ceo_only")
  const stamp = now.toISOString()
  const month = String(body?.month ?? "")
  const employeeId = Number(body?.employee_id)
  const oneEmployee = Number.isInteger(employeeId) && employeeId > 0

  if (action === "set_perfect_bonus") {
    const amount = Number(body.amount)
    if (!Number.isFinite(amount) || amount < 0 || amount > 1_000_000) return fail(400, "amount")
    const { error } = await db
      .from("attendance_settings")
      .upsert({ key: "perfect_bonus", value: String(Math.round(amount * 100) / 100), updated_by: actor, updated_at: stamp }, { onConflict: "key" })
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "set_period_end") {
    // the day a salary month closes (owner 2026-12-29): any day of that month; its last day = the usual close. The
    // next month starts the day after, so neither month may be approved yet.
    const day = String(body?.day ?? "")
    if (!MONTH.test(month) || !salaryPeriod(month)) return fail(400, "month")
    if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || !day.startsWith(`${month}-`) || periodEnd(month, { [month]: day }) !== day) return fail(400, "day")
    const { data: locked, error: lockError } = await db.from("attendance_months").select("month").in("month", [month, shiftMonth(month, 1)]).eq("status", "approved").limit(1)
    if (lockError) return fail(500, lockError.message)
    if (locked?.length) return fail(409, "approved")
    const key = `${PERIOD_END_KEY}${month}`
    const { error } =
      day === periodEnd(month)
        ? await db.from("attendance_settings").delete().eq("key", key)
        : await db.from("attendance_settings").upsert({ key, value: day, updated_by: actor, updated_at: stamp }, { onConflict: "key" })
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "set_team_bonus") {
    // one bonus for everyone in a month (owner 2026-12-30), with the people left out; 0 removes it. Approved months
    // keep their frozen lines: the answer says how many, so the CEO can reopen them if they should get it too.
    if (!MONTH.test(month) || !salaryPeriod(month)) return fail(400, "month")
    const checked = checkTeamBonus(body)
    if (!checked.ok) return fail(400, checked.error)
    const key = `${TEAM_BONUS_KEY}${month}`
    const { error } = checked.bonus
      ? await db.from("attendance_settings").upsert({ key, value: JSON.stringify(checked.bonus), updated_by: actor, updated_at: stamp }, { onConflict: "key" })
      : await db.from("attendance_settings").delete().eq("key", key)
    if (error) return fail(500, error.message)
    const { data: approved, error: countError } = await db.from("attendance_months").select("employee_id").eq("month", month).eq("status", "approved")
    if (countError) return fail(500, countError.message)
    return { ok: true, approved: (approved ?? []).length }
  }

  if (!["month_adjust", "month_approve", "month_approve_all", "month_reopen"].includes(action)) return null
  if (!MONTH.test(month) || !salaryPeriod(month)) return fail(400, "month")

  if (action === "month_approve_all") {
    const board = await monthRows(db, month, now)
    let approved = 0
    const skipped: { employeeId: number; reason: string }[] = []
    for (const row of board!.rows) {
      if (row.status === "approved") continue
      // missing scans still to fix, trips still to decide: approved one by one once they are done (owner 2026-12-23)
      const wait = (["missing_scans", "trips_pending"] as const).find((f) => row.draft?.flags.includes(f))
      if (wait) {
        skipped.push({ employeeId: row.employeeId, reason: wait })
        continue
      }
      const r = await approveRow(db, row, month, board!.to, actor, now)
      if (r.ok) approved += 1
      else skipped.push({ employeeId: row.employeeId, reason: r.error })
    }
    return { ok: true, approved, skipped }
  }

  if (!oneEmployee) return fail(400, "employee")
  const board = await monthRows(db, month, now, [employeeId])
  const row = board!.rows[0]
  if (!row) return fail(404, "employee")

  if (action === "month_adjust") {
    if (row.status === "approved") return fail(409, "approved")
    const amount = Number(body.amount ?? 0)
    if (!Number.isFinite(amount) || Math.abs(amount) > 1_000_000) return fail(400, "amount")
    const reason = String(body.reason ?? "").trim().slice(0, 300)
    if (amount !== 0 && !reason) return fail(400, "reason")
    const { error } = await db.from("attendance_months").upsert(
      {
        employee_id: employeeId,
        month,
        status: "draft",
        adjust_amount: Math.round(amount * 100) / 100,
        adjust_reason: amount === 0 ? null : reason,
        updated_by: actor,
        updated_at: stamp,
      },
      { onConflict: "employee_id,month" },
    )
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "month_approve") return approveRow(db, row, month, board!.to, actor, now)

  // month_reopen: back to a live draft, with who, when and why; the frozen lines stay until approved again
  if (row.status !== "approved") return fail(409, "not_approved")
  const reason = String(body.reason ?? "").trim().slice(0, 300)
  if (!reason) return fail(400, "reason")
  const { data, error } = await db
    .from("attendance_months")
    .update({ status: "draft", reopened_by: actor, reopened_at: stamp, reopen_reason: reason, updated_by: actor, updated_at: stamp })
    .eq("employee_id", employeeId)
    .eq("month", month)
    .select("id")
  if (error) return fail(500, error.message)
  return data?.length ? { ok: true } : fail(404, "month")
}

/** One worker's leave this calendar year: what the law gives, what was carried in, what was taken. */
export async function employeeLeave(db: any, employee: Pick<Employee, "employeeId" | "startDay" | "birthDay">, year: number) {
  const [opening, notes] = await Promise.all([
    db.from("attendance_leave_opening").select("days, note").eq("employee_id", employee.employeeId).eq("year", year).maybeSingle(),
    db
      .from("attendance_day_notes")
      .select("day, kind, cancelled_at")
      .eq("employee_id", employee.employeeId)
      .in("kind", ["annual", "casual"])
      .gte("day", `${year}-01-01`)
      .lte("day", `${year}-12-31`),
  ])
  const used = ((must(notes) as any[]) ?? []).filter((n) => !n.cancelled_at).map((n) => ({ day: String(n.day), kind: String(n.kind) }))
  return {
    ...leaveBalance(year, employee.startDay, employee.birthDay, opening.error ? 0 : num(opening.data?.days), used),
    openingNote: opening.data?.note ?? null,
  }
}
