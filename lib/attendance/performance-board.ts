// What the CEO's Performance tab and the workers' printed papers read (spec 2026-12-27): six salary months of every
// worker's score, the chosen month's days, and that month's money from the salaries (never recomputed here).
import { employeeDays, loadCountFrom, loadEmployees, loadPeriodEnds, loadRange, type Employee } from "./board"
import { summarisePeriod, type DayStatus } from "./rules"
import { cairoParts, salaryPeriod } from "./time"
import { monthRows } from "./months"
import { advanceOwedAfter } from "./advances"
import { countedEarly, countedLate, monthScore, paperMoney, type MonthScore, type PaperRow } from "./performance"

export const PERF_MONTHS = 6

export interface PerfDay {
  day: string
  status: DayStatus
  workday: boolean
  inAt: number | null
  lateMinutes: number // the minutes that count (past the grace, not on a permission day): 0 on an on-time day
  earlyMinutes: number
  extraMinutes: number
}

export interface PersonPerformance {
  employeeId: number
  name: string
  department: string | null
  workGroup: Employee["workGroup"]
  history: { month: string; score: MonthScore | null }[] // oldest first; the last one is the chosen month
  days: PerfDay[] // the chosen month
  money: { rows: PaperRow[]; net: number; approved: boolean } | null // null: no salary in HR for this month
  advanceLeft: number // what is still owed on their active salary advances
}

export interface PerformanceBoard {
  month: string
  from: string
  to: string
  months: string[]
  countFrom: string | null
  ended: boolean
  people: PersonPerformance[]
}

/** The salary month `by` months from `month` ("2026-12", -1 → "2026-11"). */
export const shiftMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number)
  const i = y * 12 + (m - 1) + by
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
}

async function departmentNames(db: any, ids: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  if (!ids.length) return out
  try {
    const [emps, deps] = await Promise.all([
      db.from("hr_employees").select("employee_id, department_id").in("employee_id", ids),
      db.from("departments").select("department_id, department_name"),
    ])
    if (emps.error || deps.error) return out
    const names = new Map<number, string>((deps.data ?? []).map((d: any) => [Number(d.department_id), String(d.department_name ?? "")]))
    for (const e of emps.data ?? []) {
      const name = names.get(Number(e.department_id))
      if (name) out.set(Number(e.employee_id), name)
    }
  } catch {
    // no departments: the name is left out
  }
  return out
}

/** Six salary months up to `month` for every worker (or only `only`, for one worker's paper); null for a month that
 *  is not YYYY-MM. */
export async function performanceBoard(db: any, month: string, now: Date, only?: number): Promise<PerformanceBoard | null> {
  const ends = await loadPeriodEnds(db)
  const period = salaryPeriod(month, ends)
  if (!/^\d{4}-\d{2}$/.test(month) || !period) return null
  const months = Array.from({ length: PERF_MONTHS }, (_, i) => shiftMonth(month, i - (PERF_MONTHS - 1)))
  const oldest = salaryPeriod(months[0], ends)!
  const countFrom = await loadCountFrom(db)
  // only the people employed during the chosen period (hired by its end, not left before its start); their six
  // months of history still come with them
  const employees = (await loadEmployees(db, oldest.from)).filter(
    (e) => (only === undefined || e.employeeId === only) && (!e.startDay || e.startDay <= period.to) && (!e.endDay || e.endDay >= period.from),
  )
  const today = cairoParts(now).day
  const ids = employees.map((e) => e.employeeId)
  const filter = only === undefined ? undefined : ids

  // the six months, the chosen month's salary drafts and the department names are read at the same time
  const [ranges, pay, departments] = await Promise.all([
    Promise.all(
      months.map((m) => {
        const p = salaryPeriod(m, ends)!
        // a month that ended before attendance started has nothing to read
        const readable = !!countFrom && p.to >= countFrom && p.from <= today
        return readable && ids.length ? loadRange(db, p.from, p.to, filter) : Promise.resolve(null)
      }),
    ),
    ids.length ? monthRows(db, month, now, ids) : Promise.resolve(null),
    departmentNames(db, ids),
  ])

  const scores = new Map<number, (MonthScore | null)[]>(employees.map((e) => [e.employeeId, []]))
  const chosenDays = new Map<number, PerfDay[]>()
  for (const [k, m] of months.entries()) {
    const p = salaryPeriod(m, ends)!
    const data = ranges[k]
    for (const e of employees) {
      if (!data) {
        scores.get(e.employeeId)!.push(null)
        continue
      }
      const days = employeeDays(data, e, p.from, p.to, now)
      const summary = summarisePeriod(days)
      scores.get(e.employeeId)!.push(monthScore(days, summary.extraMinutes, today > p.to))
      if (m === month) {
        chosenDays.set(
          e.employeeId,
          days.map((d) => ({ day: d.day, status: d.status, workday: d.workday, inAt: d.inAt, lateMinutes: countedLate(d), earlyMinutes: countedEarly(d), extraMinutes: d.extraMinutes })),
        )
      }
    }
  }

  const money = new Map<number, PersonPerformance["money"]>()
  const installments = new Map<number, number>() // advance id → what this month's salary takes (approved or draft)
  for (const r of pay?.rows ?? []) {
    if (r.status === "no_salary" || !r.draft) continue
    money.set(r.employeeId, { rows: paperMoney(r.draft), net: r.draft.net, approved: r.status === "approved" })
    for (const part of r.draft.lines.find((l) => l.key === "advance")?.parts ?? []) installments.set(part.id, (installments.get(part.id) ?? 0) + part.amount)
  }
  // what is still owed once this month's installment is paid, as of this month (not today's balance)
  const owed = (await advanceOwedAfter(db, month, installments).catch(() => null)) ?? new Map<number, number>()

  return {
    month,
    ...period,
    months,
    countFrom,
    ended: today > period.to,
    people: employees.map((e) => ({
      employeeId: e.employeeId,
      name: e.name,
      department: departments.get(e.employeeId) ?? null,
      workGroup: e.workGroup,
      history: months.map((m, i) => ({ month: m, score: scores.get(e.employeeId)![i] })),
      days: chosenDays.get(e.employeeId) ?? [],
      money: money.get(e.employeeId) ?? null,
      advanceLeft: owed.get(e.employeeId) ?? 0,
    })),
  }
}
