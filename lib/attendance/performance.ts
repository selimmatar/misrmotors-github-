// The monthly performance score (owner, 2026-12-27, spec docs/superpowers/specs/2026-12-27-hr-performance-design.md)
// and the money rows of the worker's printed paper. Pure: from the same day results and salary draft the salaries use.
import type { DayResult, DayStatus } from "./rules"
import type { Draft, LineKey } from "./pay"

export const PERF = {
  attendance: 50, // days attended out of the working days (approved leave, sick days and excused days do not count against)
  onTime: 30, // one point lost per 10 minutes late or left early
  overtime: 20, // two points per overtime hour, full at 10 hours
  minutesPerPoint: 10,
  pointsPerHour: 2,
} as const

export type Grade = "excellent" | "very_good" | "good" | "attention"
export const GRADE_EN: Record<Grade, string> = { excellent: "Excellent", very_good: "Very good", good: "Good", attention: "Needs attention" }
export const GRADE_AR: Record<Grade, string> = { excellent: "ممتاز", very_good: "جيد جدًا", good: "جيد", attention: "يحتاج إلى تحسين" }

export const gradeOf = (score: number): Grade => (score >= 90 ? "excellent" : score >= 75 ? "very_good" : score >= 60 ? "good" : "attention")

export interface MonthScore {
  counted: number // finished working days that count
  workdays: number // the period's working days (Fridays and holidays left out)
  attended: number
  excused: number // leave + sick + excused
  absent: number
  missing: number // days with a missing scan (they came)
  lateDays: number
  lateMinutes: number
  earlyMinutes: number
  extraMinutes: number
  parts: { attendance: number; onTime: number; overtime: number }
  score: number
  grade: Grade
  /** the period has not ended, or fewer days were counted than its working days (counting started late, hired, left) */
  partial: boolean
}

const COUNTED: DayStatus[] = ["on_time", "late", "absent", "leave", "sick", "excused", "missing_in", "missing_out"]
const ATTENDED: DayStatus[] = ["on_time", "late", "missing_in", "missing_out"]
const EXCUSED: DayStatus[] = ["leave", "sick", "excused"]

/** The late minutes that count: only past the 20-minute grace (a late step), never on a permission day or an absence. */
export const countedLate = (d: DayResult) => (d.status !== "absent" && d.lateBand > 0 ? d.lateMinutes : 0)
/** The early-leaving minutes that count, the same way. */
export const countedEarly = (d: DayResult) => (d.status !== "absent" && d.earlyBand > 0 ? d.earlyMinutes : 0)

/**
 * One salary period's score; null when no working day counts yet (never 0 or 100 for "no data").
 * `extraMinutes` is the period's overtime as the salary counts it (summarisePeriod), Fridays and holidays included.
 */
export function monthScore(days: DayResult[], extraMinutes: number, periodEnded: boolean): MonthScore | null {
  const counted = days.filter((d) => COUNTED.includes(d.status))
  if (counted.length === 0) return null
  const has = (list: DayStatus[]) => counted.filter((d) => list.includes(d.status)).length
  const attended = has(ATTENDED)
  const excused = has(EXCUSED)
  // the minutes the salary rules count: inside the grace, on a permission day or on an absence they are not lateness
  const lateMinutes = counted.reduce((s, d) => s + countedLate(d), 0)
  const earlyMinutes = counted.reduce((s, d) => s + countedEarly(d), 0)
  const expected = counted.length - excused
  const parts = {
    attendance: Math.round(PERF.attendance * (expected > 0 ? Math.min(1, attended / expected) : 1)),
    onTime: Math.round(Math.max(0, PERF.onTime - (lateMinutes + earlyMinutes) / PERF.minutesPerPoint)),
    overtime: Math.round(Math.min(PERF.overtime, (Math.max(0, extraMinutes) / 60) * PERF.pointsPerHour)),
  }
  const score = parts.attendance + parts.onTime + parts.overtime
  const workdays = days.filter((d) => d.workday).length
  return {
    counted: counted.length,
    workdays,
    attended,
    excused,
    absent: has(["absent"]),
    missing: has(["missing_in", "missing_out"]),
    lateDays: counted.filter((d) => countedLate(d) > 0).length,
    lateMinutes,
    earlyMinutes,
    extraMinutes,
    parts,
    score,
    grade: gradeOf(score),
    partial: !periodEnded || counted.length < workdays,
  }
}

export interface PaperRow {
  key: string
  ar: string
  en: string
  amount: number
  bold?: boolean
}

/** The paper's money rows: the salary draft's own lines, grouped; the rows before the net add up to it exactly. */
const GROUPS: { key: string; ar: string; en: string; lines: LineKey[]; always?: boolean }[] = [
  { key: "basic", ar: "الراتب الأساسي", en: "Basic salary", lines: ["basic"], always: true },
  { key: "allowances", ar: "البدلات", en: "Allowances", lines: ["allowances"] },
  { key: "overtime", ar: "العمل الإضافي", en: "Overtime", lines: ["extra_workday", "extra_dayoff"] },
  { key: "bonus", ar: "المكافأة", en: "Bonus", lines: ["bonus", "team_bonus"] },
  { key: "attendance", ar: "خصم الغياب والتأخير", en: "Absence and lateness", lines: ["absence", "lateness"] },
  { key: "insurance_tax", ar: "التأمينات والضرائب", en: "Insurance and tax", lines: ["insurance", "tax"] },
  { key: "other", ar: "أخرى", en: "Other", lines: ["other"] },
  { key: "adjust", ar: "تسوية", en: "Adjustment", lines: ["adjust"] },
  { key: "advance", ar: "قسط السلفة", en: "Advance installment", lines: ["advance"] },
]

const cents = (n: number) => Math.round(n * 100)

export function paperMoney(draft: Draft): PaperRow[] {
  const rows: PaperRow[] = []
  const known = new Set(GROUPS.flatMap((g) => g.lines))
  for (const g of GROUPS) {
    // a line of a kind the paper does not know (an older frozen month, a new kind) goes with "other", so the rows
    // still add up to the net
    const amount = draft.lines.filter((l) => g.lines.includes(l.key) || (g.key === "other" && !known.has(l.key))).reduce((s, l) => s + cents(l.amount), 0) / 100
    if (amount !== 0 || g.always) rows.push({ key: g.key, ar: g.ar, en: g.en, amount })
  }
  rows.push({ key: "net", ar: "صافي المبلغ", en: "Net pay", amount: draft.net, bold: true })
  return rows
}
