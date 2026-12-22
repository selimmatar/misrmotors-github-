// Annual and casual leave (spec 2026-12-22 §4 rule 6, Labour Law 14 of 2025). Pure. The leave year is the calendar
// year (builder's call); the CEO enters what each worker had left before the ERP as an opening balance.
import { weekday } from "./time"

export const LEAVE = {
  afterSixMonths: 15, // first year of service, from 6 months
  fromSecondYear: 21,
  long: 30, // 10 years of service, or age 50 and over
  casualPerYear: 7, // taken from the annual balance
  casualRun: 2, // at most 2 days in a row
} as const

const monthsBetween = (a: string, b: string) => {
  const [ay, am, ad] = a.split("-").map(Number)
  const [by, bm, bd] = b.split("-").map(Number)
  return (by - ay) * 12 + (bm - am) - (bd < ad ? 1 : 0)
}

/** Days of annual leave for `year`, from the hire date and the birth date (service and age at the year's end). */
export function annualEntitlement(year: number, hireDay: string | null, birthDay: string | null): number | null {
  if (!hireDay) return null
  const end = `${year}-12-31`
  const months = monthsBetween(hireDay, end)
  if (months < 6) return 0
  const age = birthDay ? Math.floor(monthsBetween(birthDay, end) / 12) : 0
  if (months >= 120 || age >= 50) return LEAVE.long
  return months >= 12 ? LEAVE.fromSecondYear : LEAVE.afterSixMonths
}

export interface LeaveBalance {
  year: number
  entitled: number | null // null: no hire date in HR
  opening: number
  annualUsed: number
  casualUsed: number
  left: number | null
}

export function leaveBalance(year: number, hireDay: string | null, birthDay: string | null, opening: number, notes: { day: string; kind: string }[]): LeaveBalance {
  const inYear = notes.filter((n) => n.day.startsWith(`${year}-`))
  const annualUsed = inYear.filter((n) => n.kind === "annual").length
  const casualUsed = inYear.filter((n) => n.kind === "casual").length
  const entitled = annualEntitlement(year, hireDay, birthDay)
  return {
    year,
    entitled,
    opening,
    annualUsed,
    casualUsed,
    left: entitled === null ? null : opening + entitled - annualUsed - casualUsed,
  }
}

const shift = (day: string, by: number) => new Date(Date.parse(`${day}T00:00:00Z`) + by * 86400000).toISOString().slice(0, 10)
/** The workday before / after (Fridays skipped). */
const step = (day: string, by: 1 | -1) => {
  let d = shift(day, by)
  while (weekday(d) === 5) d = shift(d, by)
  return d
}

/** Why a casual day cannot be added: 7 already this year, or it would make 3 in a row. null = fine. */
export function casualRefusal(day: string, casualDays: string[]): "casual_year" | "casual_run" | null {
  const set = new Set(casualDays)
  if (set.has(day)) return null
  if (casualDays.filter((d) => d.slice(0, 4) === day.slice(0, 4)).length >= LEAVE.casualPerYear) return "casual_year"
  let run = 1
  for (let d = step(day, -1); set.has(d); d = step(d, -1)) run += 1
  for (let d = step(day, 1); set.has(d); d = step(d, 1)) run += 1
  return run > LEAVE.casualRun ? "casual_run" : null
}
