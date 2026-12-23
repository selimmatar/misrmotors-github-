// The attendance rules (owner, 2026-12-22; spec §4). Pure functions: a day from its punches and notes, and a salary
// period from its days. Nothing here reads the database; times are minutes after Cairo midnight.
import { weekday } from "./time"

export const RULES = {
  start: 9 * 60, // 09:00
  end: 16 * 60, // 16:00
  grace: 15, // late from 09:16
  quarterUntil: 10 * 60, // arrival up to 10:00 → quarter day
  halfUntil: 12 * 60, // arrival up to 12:00 → half day; after → absent
  // leaving early mirrors the late steps (rule 4): 15 min grace, up to 1 h early → quarter, up to 3 h → half, more → day
  earlyGraceFrom: 15 * 60 + 45, // leaving 15:45 or later → nothing
  earlyQuarterFrom: 15 * 60, // 15:00–15:44 → quarter day
  earlyHalfFrom: 13 * 60, // 13:00–14:59 → half day; before 13:00 → full day
  makeUpLatestIn: 10 * 60, // arrived by 10:00 …
  makeUpOutAt: 17 * 60, // … and left at 17:00 or later → no deduction
  makeUpsPerMonth: 5,
  warningsPerMonth: 3, // the first 3 offence days of a month: written warning only
  missingFreePerMonth: 2, // missing in/out: from the 3rd in a month treated as lateness
  monthlyCapDays: 5, // the law: deductions never above 5 days' basic pay in a month
  sameScanMinutes: 10, // scans this close together are one scan
  offDays: [5], // Friday
} as const

export type PunchSource = "device" | "link" | "manual" | "job"
export interface DayPunch {
  minutes: number
  direction: "in" | "out" | null
  source: PunchSource
}
export type NoteKind = "annual" | "casual" | "sick" | "permission" | "mission" | "excused" | "extra"
export interface DayNote {
  kind: NoteKind
  minutes?: number | null
}

export type DayStatus =
  | "on_time"
  | "late"
  | "absent"
  | "leave"
  | "sick"
  | "excused"
  | "missing_out"
  | "missing_in"
  | "off"
  | "holiday"
  | "future"
  | "waiting" // today, nothing yet and not past 12:00
  | "open" // today, arrived, not left yet
  | "not_counted" // before attendance started for this person (count-from date, hire date) or after they left

export interface DayResult {
  day: string
  workday: boolean
  holiday: string | null
  status: DayStatus
  inAt: number | null
  outAt: number | null
  inSource: PunchSource | null
  outSource: PunchSource | null
  lateMinutes: number
  earlyMinutes: number
  lateBand: number // 0, 0.25, 0.5
  earlyBand: number // 0, 0.25, 0.5, 1
  makeUp: boolean // qualifies for the "stay till 17:00" exception
  permission: boolean
  extraMinutes: number // approved extra time + job-card work outside hours
  workedMinutes: number
}

export interface DayInput {
  day: string
  punches: DayPunch[]
  notes: DayNote[]
  holiday: string | null
  /** today's Cairo day and the minutes now; days after it are "future" */
  today: string
  nowMinutes: number
  /** false before the count-from / hire date or after the leaving date: shown, never an absence */
  counted?: boolean
}

const lateBandOf = (inAt: number) => (inAt <= RULES.start + RULES.grace ? 0 : inAt <= RULES.quarterUntil ? 0.25 : 0.5)
const earlyBandOf = (outAt: number) =>
  outAt >= RULES.earlyGraceFrom ? 0 : outAt >= RULES.earlyQuarterFrom ? 0.25 : outAt >= RULES.earlyHalfFrom ? 0.5 : 1

/** One day of one employee. */
export function computeDay(input: DayInput): DayResult {
  const { day, notes, holiday, today, nowMinutes } = input
  const workday = !RULES.offDays.includes(weekday(day) as 5) && !holiday
  const base: DayResult = {
    day,
    workday,
    holiday,
    status: "off",
    inAt: null,
    outAt: null,
    inSource: null,
    outSource: null,
    lateMinutes: 0,
    earlyMinutes: 0,
    lateBand: 0,
    earlyBand: 0,
    makeUp: false,
    permission: false,
    extraMinutes: 0,
    workedMinutes: 0,
  }
  const kinds = new Set(notes.map((n) => n.kind))
  const approvedExtra = notes.filter((n) => n.kind === "extra").reduce((s, n) => s + Math.max(0, Number(n.minutes) || 0), 0)
  const punches = [...input.punches].sort((a, b) => a.minutes - b.minutes)
  const jobs = punches.filter((p) => p.source === "job")
  const jobExtra = jobs.length
    ? workday
      ? Math.max(0, jobs[jobs.length - 1].minutes - RULES.end)
      : Math.max(0, jobs[jobs.length - 1].minutes - jobs[0].minutes)
    : 0
  base.extraMinutes = approvedExtra + jobExtra

  // in = the earliest scan that is not a "left"; out = the latest that is not an "arrived". Two scans minutes apart
  // (or one scan) are only one side of the day: the pressed link button decides, else it is the arrival (owner
  // 2026-12-23: the day's first device scan is always "in", whatever the time; the later ones are "out").
  const ins = punches.filter((p) => p.direction !== "out")
  const outs = punches.filter((p) => p.direction !== "in")
  let inP: DayPunch | null = ins[0] ?? null
  let outP: DayPunch | null = outs[outs.length - 1] ?? null
  if (inP && outP && outP.minutes - inP.minutes < RULES.sameScanMinutes) {
    const isOut = inP.direction !== "in" && outP.direction === "out"
    if (isOut) inP = null
    else outP = null
  }
  base.inAt = inP?.minutes ?? null
  base.outAt = outP?.minutes ?? null
  base.inSource = inP?.source ?? null
  base.outSource = outP?.source ?? null
  if (inP && outP) base.workedMinutes = outP.minutes - inP.minutes

  if (input.counted === false) return { ...base, status: "not_counted" }
  if (day > today) return { ...base, status: "future" }
  if (holiday) return { ...base, status: "holiday" }
  if (!workday) return { ...base, status: "off" }

  if (kinds.has("sick")) return { ...base, status: "sick" }
  if (kinds.has("annual") || kinds.has("casual")) return { ...base, status: "leave" }
  const isToday = day === today
  if (!inP && !outP) {
    if (kinds.has("mission") || kinds.has("excused")) return { ...base, status: "excused" }
    if (isToday && nowMinutes <= RULES.halfUntil) return { ...base, status: "waiting" }
    return { ...base, status: "absent" }
  }
  base.permission = kinds.has("permission") || kinds.has("mission") || kinds.has("excused")

  if (inP) {
    base.lateMinutes = Math.max(0, inP.minutes - RULES.start)
    // after 12:00 counts as absence (owner) unless the day is excused
    if (inP.minutes > RULES.halfUntil && !base.permission) return { ...base, status: "absent" }
    base.lateBand = base.permission ? 0 : lateBandOf(inP.minutes)
  }
  if (outP) {
    base.earlyMinutes = Math.max(0, RULES.end - outP.minutes)
    base.earlyBand = base.permission ? 0 : earlyBandOf(outP.minutes)
  }
  if (!outP) {
    if (isToday) return { ...base, status: "open" }
    return { ...base, status: "missing_out" }
  }
  if (!inP) return { ...base, status: "missing_in" }
  base.makeUp = base.lateBand > 0 && inP.minutes <= RULES.makeUpLatestIn && outP.minutes >= RULES.makeUpOutAt
  return { ...base, status: base.lateBand > 0 || base.earlyBand > 0 ? "late" : "on_time" }
}

export type DayOutcome = "none" | "make_up" | "warning" | "deduct" | "absence" | "missing_free"
export interface PeriodDay extends DayResult {
  outcome: DayOutcome
  deductDays: number // what this day would cost (before the monthly cap)
}
export interface PeriodSummary {
  days: PeriodDay[]
  present: number
  late: number
  absent: number
  leave: number
  sick: number
  missing: number
  makeUps: number
  warnings: number
  disciplinaryDays: number // late / early / missing deductions after warnings and make-ups
  disciplinaryCapped: number // the same, never above the legal 5 days
  absenceDays: number // unexcused absences, one day's pay each
  overCap: boolean // something was cut by the 5-day cap, or absences are above it: the CEO decides
  extraMinutes: number
  perfect: boolean // no late (make-ups included), no absence, no missing scan: perfect-attendance bonus
}

/** A salary period: walks the days in order and applies make-ups, warnings, the missing-punch rule and the cap. */
export function summarisePeriod(days: DayResult[]): PeriodSummary {
  let makeUps = 0
  let warnings = 0
  let missing = 0
  let disciplinary = 0
  let absenceDays = 0
  const out: PeriodDay[] = []
  const offence = (d: DayResult, band: number): PeriodDay => {
    if (warnings < RULES.warningsPerMonth) {
      warnings += 1
      return { ...d, outcome: "warning", deductDays: 0 }
    }
    disciplinary += band
    return { ...d, outcome: "deduct", deductDays: band }
  }
  for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    if (d.status === "absent") {
      absenceDays += 1
      out.push({ ...d, outcome: "absence", deductDays: 1 })
    } else if (d.status === "missing_in" || d.status === "missing_out") {
      missing += 1
      if (missing <= RULES.missingFreePerMonth) out.push({ ...d, outcome: "missing_free", deductDays: 0 })
      else out.push(offence(d, Math.max(0.25, d.lateBand, d.earlyBand)))
    } else if (d.status === "late") {
      if (d.makeUp && makeUps < RULES.makeUpsPerMonth) {
        makeUps += 1
        out.push({ ...d, outcome: "make_up", deductDays: 0 })
      } else out.push(offence(d, Math.min(1, d.lateBand + d.earlyBand)))
    } else out.push({ ...d, outcome: "none", deductDays: 0 })
  }
  const count = (s: string[]) => out.filter((d) => s.includes(d.status)).length
  const disciplinaryCapped = Math.min(disciplinary, RULES.monthlyCapDays)
  return {
    days: out,
    present: count(["on_time", "late", "open", "missing_in", "missing_out"]),
    late: count(["late"]),
    absent: absenceDays,
    leave: count(["leave"]),
    sick: count(["sick"]),
    missing,
    makeUps,
    warnings,
    disciplinaryDays: disciplinary,
    disciplinaryCapped,
    absenceDays,
    overCap: disciplinary > RULES.monthlyCapDays || absenceDays > RULES.monthlyCapDays,
    extraMinutes: out.reduce((s, d) => s + d.extraMinutes, 0),
    // a made-up late day still loses it (owner, 2026-12-23); a period with no counted workday earns nothing
    perfect:
      absenceDays === 0 &&
      missing === 0 &&
      !out.some((d) => d.status === "late") &&
      out.some((d) => d.workday && !["not_counted", "future", "waiting"].includes(d.status)),
  }
}
