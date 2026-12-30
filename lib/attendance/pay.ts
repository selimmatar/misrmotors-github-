// The monthly salary draft (spec 2026-12-22 §4 rules 8–11, §5.5). Pure: from one worker's salary period and their
// pay record in HR (employee_compensation), every line with its reason, and the net. Nothing here reads the database.
import type { PeriodSummary } from "./rules"

export const PAY = {
  daysPerMonth: 30, // day rate = basic ÷ 30
  hoursPerDay: 7, // hourly = day rate ÷ 7
  extraWorkday: 1.35,
  extraDayOff: 2, // Friday or an official holiday
} as const

/** The active row of employee_compensation (HR › employee › Compensation). */
export interface PayRecord {
  basic: number
  allowances: number // housing + transport + meal + other
  insurance: number // the worker's social insurance share
  tax: number
  otherDeductions: number
}

export type LineKey =
  | "basic"
  | "allowances"
  | "absence"
  | "lateness"
  | "extra_workday"
  | "extra_dayoff"
  | "bonus"
  | "team_bonus" // the bonus for everyone (Salaries tab): a fixed amount or a share of the wage
  | "insurance"
  | "tax"
  | "other"
  | "adjust"
  | "advance" // salary advance installments (attendance_advances), taken last

export interface PayLine {
  key: LineKey
  amount: number // + paid, − taken
  days?: number
  minutes?: number
  note?: string | null
  /** advance line: what each advance took (its id → amount) */
  parts?: { id: number; amount: number }[]
}

export type PayFlag =
  | "over_cap" // deductions above the legal 5 days: the CEO decides
  | "part_period" // hired or left during the period: basic and allowances for the days employed
  | "not_ended" // the period still has days to come
  | "missing_scans" // missing scans not fixed yet (the first 2 cost nothing, later ones count as late): fix them first
  | "trips_pending" // field days whose trip time the CEO has not approved or refused yet (trial month): decide first
  | "sick_days" // sick days with a report, paid in full on this draft
  | "advance_capped" // the salary is too short for the whole advance installment: less is taken, the rest stays owed
  | "advance_over_law" // installments above 10% of the wage (basic + allowances): the labour-law limit; a warning only

export interface Draft {
  dayRate: number
  hourRate: number
  lines: PayLine[]
  net: number
  flags: PayFlag[]
  sickDays: number
  employedDays: number
  periodDays: number
}

export interface DraftInput {
  summary: PeriodSummary
  pay: PayRecord
  perfectBonus: number
  adjust: { amount: number; reason: string | null }
  /** the bonus for everyone this month, when this worker is not left out */
  teamBonus?: { kind: "amount" | "share"; value: number; reason: string } | null
  /** calendar days of the period the person was employed (hire → leaving), and the period's length */
  employedDays: number
  periodDays: number
  /** salary advance installments due this month, oldest advance first */
  advances?: { id: number; due: number }[]
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const safe = (n: unknown) => (Number.isFinite(Number(n)) ? Number(n) : 0)

/** A fixed amount as it is; a share is that percent of this month's wage (basic + allowances, after part-month). */
function teamBonusLine(t: NonNullable<DraftInput["teamBonus"]>, wage: number): PayLine {
  const value = Math.max(0, safe(t.value))
  const amount = t.kind === "share" ? r2((wage * value) / 100) : r2(value)
  return { key: "team_bonus", amount, note: amount ? t.reason : null }
}

/** The draft. Every line is rounded to piasters first, so the lines always add up to the net exactly. */
export function draftPay(input: DraftInput): Draft {
  const { summary, pay } = input
  const basicFull = Math.max(0, safe(pay.basic))
  const dayRate = basicFull / PAY.daysPerMonth
  const hourRate = dayRate / PAY.hoursPerDay
  const part = input.employedDays < input.periodDays
  const share = part ? Math.min(1, Math.max(0, input.employedDays) / PAY.daysPerMonth) : 1

  const extraWorkday = summary.days.filter((d) => d.workday).reduce((s, d) => s + d.extraMinutes, 0)
  const extraDayOff = summary.days.filter((d) => !d.workday).reduce((s, d) => s + d.extraMinutes, 0)
  const lateDays = summary.disciplinaryCapped
  const raw: PayLine[] = [
    { key: "basic", amount: r2(basicFull * share), ...(part ? { days: input.employedDays } : {}) },
    { key: "allowances", amount: r2(Math.max(0, safe(pay.allowances)) * share) },
    { key: "absence", amount: -r2(summary.absenceDays * dayRate), days: summary.absenceDays },
    { key: "lateness", amount: -r2(lateDays * dayRate), days: lateDays },
    { key: "extra_workday", amount: r2((extraWorkday / 60) * hourRate * PAY.extraWorkday), minutes: extraWorkday },
    { key: "extra_dayoff", amount: r2((extraDayOff / 60) * hourRate * PAY.extraDayOff), minutes: extraDayOff },
    { key: "bonus", amount: summary.perfect ? r2(Math.max(0, safe(input.perfectBonus))) : 0 },
    // only when there is one this month, so a month without it reads exactly as before
    ...(input.teamBonus ? [teamBonusLine(input.teamBonus, r2(basicFull * share) + r2(Math.max(0, safe(pay.allowances)) * share))] : []),
    { key: "insurance", amount: -r2(Math.max(0, safe(pay.insurance))) },
    { key: "tax", amount: -r2(Math.max(0, safe(pay.tax))) },
    { key: "other", amount: -r2(Math.max(0, safe(pay.otherDeductions))) },
    { key: "adjust", amount: r2(safe(input.adjust.amount)), note: input.adjust.reason },
  ]
  const lines: PayLine[] = raw.map((l) => ({ ...l, amount: l.amount === 0 ? 0 : l.amount })) // no "-0"

  // advance installments come last and never take the net below 0; what is not taken stays owed
  const dues = (input.advances ?? []).filter((a) => a.due > 0)
  let capped = false
  let overLaw = false
  if (dues.length) {
    let room = Math.max(0, lines.reduce((s, l) => s + Math.round(l.amount * 100), 0))
    const parts = dues.map((a) => {
      const want = Math.round(a.due * 100)
      const take = Math.min(want, room)
      room -= take
      if (take < want) capped = true
      return { id: a.id, amount: take / 100 }
    })
    const total = parts.reduce((s, p) => s + Math.round(p.amount * 100), 0) / 100
    lines.push({ key: "advance", amount: total ? -total : 0, parts })
    const wage = lines.filter((l) => l.key === "basic" || l.key === "allowances").reduce((s, l) => s + Math.round(l.amount * 100), 0)
    overLaw = Math.round(total * 100) * 10 > wage // owner's choice: warn only, never cut
  }

  const net = r2(lines.reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100)
  const sickDays = summary.days.filter((d) => d.status === "sick").length
  const flags: PayFlag[] = []
  if (summary.overCap) flags.push("over_cap")
  if (part) flags.push("part_period")
  if (summary.days.some((d) => ["future", "open", "waiting"].includes(d.status))) flags.push("not_ended")
  if (summary.days.some((d) => d.status === "missing_in" || d.status === "missing_out")) flags.push("missing_scans")
  if (summary.days.some((d) => d.trip?.needsOk)) flags.push("trips_pending")
  if (sickDays > 0) flags.push("sick_days")
  if (capped) flags.push("advance_capped")
  if (overLaw) flags.push("advance_over_law")
  return { dayRate: r2(dayRate), hourRate: r2(hourRate), lines, net, flags, sickDays, employedDays: input.employedDays, periodDays: input.periodDays }
}

/** Calendar days of [from, to] inside [start, end] (hire date → leaving date; either may be missing). */
export function employedDaysIn(from: string, to: string, start: string | null, end: string | null): number {
  const a = start && start > from ? start : from
  const b = end && end < to ? end : to
  if (a > b) return 0
  return Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000) + 1
}

/** The pay record from an employee_compensation row (numbers may come back as strings). */
export function payRecordOf(row: any): PayRecord {
  return {
    basic: safe(row?.base_salary),
    allowances: safe(row?.housing_allowance) + safe(row?.transportation_allowance) + safe(row?.meal_allowance) + safe(row?.other_allowances),
    insurance: safe(row?.social_insurance),
    tax: safe(row?.income_tax),
    otherDeductions: safe(row?.other_deductions),
  }
}
