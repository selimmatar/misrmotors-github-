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
  | "insurance"
  | "tax"
  | "other"
  | "adjust"

export interface PayLine {
  key: LineKey
  amount: number // + paid, − taken
  days?: number
  minutes?: number
  note?: string | null
}

export type PayFlag =
  | "over_cap" // deductions above the legal 5 days: the CEO decides
  | "part_period" // hired or left during the period: basic and allowances for the days employed
  | "not_ended" // the period still has days to come
  | "missing_scans" // missing scans not fixed yet (the first 2 cost nothing, later ones count as late): fix them first
  | "sick_days" // sick days with a report, paid in full on this draft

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
  /** calendar days of the period the person was employed (hire → leaving), and the period's length */
  employedDays: number
  periodDays: number
}

const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const safe = (n: unknown) => (Number.isFinite(Number(n)) ? Number(n) : 0)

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
    { key: "insurance", amount: -r2(Math.max(0, safe(pay.insurance))) },
    { key: "tax", amount: -r2(Math.max(0, safe(pay.tax))) },
    { key: "other", amount: -r2(Math.max(0, safe(pay.otherDeductions))) },
    { key: "adjust", amount: r2(safe(input.adjust.amount)), note: input.adjust.reason },
  ]
  const lines = raw.map((l) => ({ ...l, amount: l.amount === 0 ? 0 : l.amount })) // no "-0"

  const net = r2(lines.reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100)
  const sickDays = summary.days.filter((d) => d.status === "sick").length
  const flags: PayFlag[] = []
  if (summary.overCap) flags.push("over_cap")
  if (part) flags.push("part_period")
  if (summary.days.some((d) => ["future", "open", "waiting"].includes(d.status))) flags.push("not_ended")
  if (summary.days.some((d) => d.status === "missing_in" || d.status === "missing_out")) flags.push("missing_scans")
  if (sickDays > 0) flags.push("sick_days")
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
