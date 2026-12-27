// The attendance rules (owner, 2026-12-22; spec §4). Pure functions: a day from its punches and notes, and a salary
// period from its days. Nothing here reads the database; times are minutes after Cairo midnight.
import { weekday } from "./time"
import { near, overtimeSteps, SAME_PLACE_KM, type Place, type Point, type Trip } from "./trip"

export const RULES = {
  start: 9 * 60, // 09:00
  end: 16 * 60, // 16:00
  grace: 20, // late from 09:21 (owner, 2026-12-27; was 15)
  quarterUntil: 10 * 60, // arrival up to 10:00 → quarter day
  halfUntil: 12 * 60, // arrival up to 12:00 → half day; after → absent
  // leaving early (rule 4): 10 min grace (owner, 2026-12-27; was 15), up to 1 h early → quarter, up to 3 h → half, more → day
  earlyGraceFrom: 15 * 60 + 50, // leaving 15:50 or later → nothing
  earlyQuarterFrom: 15 * 60, // 15:00–15:49 → quarter day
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
  /** field workers' link presses: where it was pressed, and the trip between there and the office */
  place?: Place | null
  trip?: Trip | null
}
/** travel / travel_no: the CEO approved / refused the day's trip time (trial month, spec 2026-12-23) */
export type NoteKind = "annual" | "casual" | "sick" | "permission" | "mission" | "excused" | "extra" | "travel" | "travel_no"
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
  extraMinutes: number // approved extra time + job-card work outside hours (+ approved trip overtime)
  workedMinutes: number
  /** a field worker's trip time this day; null when none of the day's in/out presses has one */
  trip: DayTrip | null
}

export interface DayTrip {
  inKm: number | null // the arrival press's distance from the office (null: not a link press with a location)
  inMinutes: number
  outKm: number | null
  outMinutes: number
  extraMinutes: number // the overtime the trip adds
  changes: boolean // counting the trip changes the day (status, late / early steps, make-up, extra time)
  decision: "approved" | "refused" | null
  needsOk: boolean // it changes the day, the day is over and the CEO has not decided
  suspect: boolean // the "left" was pressed far from every place the day's "arrived" was
  outside: boolean // a press of the day was outside Cairo: with the OK the day is a full day, no lateness, no trip overtime
  asIs: TripCount // the day counted on the real press times
  withTrip: TripCount // the day counted with the trip on both ends: what the CEO's OK gives
}

export type TripCount = Pick<DayResult, "status" | "lateMinutes" | "lateBand" | "earlyMinutes" | "earlyBand" | "makeUp" | "extraMinutes">
const countOf = (r: DayResult): TripCount => ({
  status: r.status,
  lateMinutes: r.lateMinutes,
  lateBand: r.lateBand,
  earlyMinutes: r.earlyMinutes,
  earlyBand: r.earlyBand,
  makeUp: r.makeUp,
  extraMinutes: r.extraMinutes,
})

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
  /** the office pin, for the trip check (an arrival scanned on the device was at the office) */
  office?: Point | null
  /** a press farther than this (km from the office) is outside Cairo (Setup); not given = never outside */
  outsideKm?: number | null
}

const lateBandOf = (inAt: number) => (inAt <= RULES.start + RULES.grace ? 0 : inAt <= RULES.quarterUntil ? 0.25 : 0.5)
const earlyBandOf = (outAt: number) =>
  outAt >= RULES.earlyGraceFrom ? 0 : outAt >= RULES.earlyQuarterFrom ? 0.25 : outAt >= RULES.earlyHalfFrom ? 0.5 : 1

/** One day of one employee. A field worker's trip time counts only once the CEO approves it (trial month). */
export function computeDay(input: DayInput): DayResult {
  const { day, notes, holiday, today, nowMinutes } = input
  const workday = !RULES.offDays.includes(weekday(day) as 5) && !holiday
  const kinds = new Set(notes.map((n) => n.kind))
  const approvedExtra = notes.filter((n) => n.kind === "extra").reduce((s, n) => s + Math.max(0, Number(n.minutes) || 0), 0)
  const punches = [...input.punches].sort((a, b) => a.minutes - b.minutes)
  const jobs = punches.filter((p) => p.source === "job")
  const jobExtra = jobs.length
    ? workday
      ? Math.max(0, jobs[jobs.length - 1].minutes - RULES.end)
      : Math.max(0, jobs[jobs.length - 1].minutes - jobs[0].minutes)
    : 0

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
  const base: DayResult = {
    day,
    workday,
    holiday,
    status: "off",
    inAt: inP?.minutes ?? null,
    outAt: outP?.minutes ?? null,
    inSource: inP?.source ?? null,
    outSource: outP?.source ?? null,
    lateMinutes: 0,
    earlyMinutes: 0,
    lateBand: 0,
    earlyBand: 0,
    makeUp: false,
    permission: false,
    extraMinutes: approvedExtra + jobExtra,
    workedMinutes: inP && outP ? outP.minutes - inP.minutes : 0,
    trip: null,
  }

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
  const permission = kinds.has("permission") || kinds.has("mission") || kinds.has("excused")

  // the day's rules with the arrival moved earlier by `inTrip` and the leaving later by `outTrip` minutes
  const judge = (inTrip: number, outTrip: number): DayResult => {
    const r: DayResult = { ...base, permission }
    const inM = inP ? inP.minutes - inTrip : null
    const outM = outP ? outP.minutes + outTrip : null
    if (inM !== null && outM !== null) r.workedMinutes = outM - inM
    if (inM !== null) {
      r.lateMinutes = Math.max(0, inM - RULES.start)
      // after 12:00 counts as absence (owner) unless the day is excused
      if (inM > RULES.halfUntil && !permission) return { ...r, status: "absent" }
      r.lateBand = permission ? 0 : lateBandOf(inM)
    }
    if (outM !== null) {
      r.earlyMinutes = Math.max(0, RULES.end - outM)
      r.earlyBand = permission ? 0 : earlyBandOf(outM)
    }
    if (outM === null) return { ...r, status: isToday ? "open" : "missing_out" }
    if (inM === null) return { ...r, status: "missing_in" }
    r.makeUp = r.lateBand > 0 && inM <= RULES.makeUpLatestIn && outM >= RULES.makeUpOutAt
    // the trip back after the end of the day is overtime (from 17:00 on a make-up day); a job card that already
    // gives extra time that day is not paid twice: the larger counts
    if (outTrip > 0) r.extraMinutes = approvedExtra + Math.max(jobExtra, overtimeSteps(outM - (r.makeUp ? RULES.makeUpOutAt : RULES.end)))
    return { ...r, status: r.lateBand > 0 || r.earlyBand > 0 ? "late" : "on_time" }
  }

  const plain = judge(0, 0)
  // outside Cairo (owner 2026-12-23): any press of the day that far out makes it a full attended day — no lateness,
  // no early leaving, no missing "left", and no trip overtime (approved extra time and job cards still count)
  const limit = input.outsideKm
  const outside = typeof limit === "number" && punches.some((p) => (p.trip?.km ?? 0) > limit)
  if (!inP?.trip && !outP?.trip && !outside) return plain
  const moved: DayResult = outside
    ? { ...base, permission, status: "on_time", extraMinutes: approvedExtra + jobExtra }
    : judge(inP?.trip?.minutes ?? 0, outP?.trip?.minutes ?? 0)
  const changes =
    moved.status !== plain.status ||
    moved.lateBand !== plain.lateBand ||
    moved.earlyBand !== plain.earlyBand ||
    moved.makeUp !== plain.makeUp ||
    moved.extraMinutes !== plain.extraMinutes
  const decision = kinds.has("travel") ? "approved" : kinds.has("travel_no") ? "refused" : null
  // the places the day's "arrived" was: link presses, and the office when the arrival was scanned on the device
  const arrivals: Place[] = punches.filter((p) => p.source === "link" && p.direction === "in" && p.place).map((p) => p.place!)
  if (inP?.source === "device" && input.office) arrivals.push(input.office)
  const left = outP?.source === "link" ? outP.place : null
  const trip: DayTrip = {
    inKm: inP?.trip?.km ?? null,
    inMinutes: inP?.trip?.minutes ?? 0,
    outKm: outP?.trip?.km ?? null,
    outMinutes: outP?.trip?.minutes ?? 0,
    extraMinutes: moved.extraMinutes - plain.extraMinutes,
    changes,
    decision,
    needsOk: changes && !decision && plain.status !== "open",
    suspect: !!left && arrivals.length > 0 && !arrivals.some((a) => near(a, left, SAME_PLACE_KM)),
    outside,
    asIs: countOf(plain),
    withTrip: countOf(moved),
  }
  return { ...(decision === "approved" ? moved : plain), trip }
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
