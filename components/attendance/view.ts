// What the attendance tab shows, worked out from what /api/hr/attendance returns. Kept apart from the screen so the
// tests can feed it the real payloads (lib/__tests__/attendance-ceo.test.ts): a renamed field fails the type check.
import type { AdvanceView } from "../../lib/attendance/advances"
import type { Employee, NoteView, PeriodRow, PunchView, TodayRow, TripDay } from "../../lib/attendance/board"
import type { DayResult, PeriodDay, PeriodSummary, TripCount } from "../../lib/attendance/rules"
import type { TripRule } from "../../lib/attendance/trip"
import type { MonthRow } from "../../lib/attendance/months"
import type { LeaveBalance } from "../../lib/attendance/leave"
import type { LineKey } from "../../lib/attendance/pay"
import type { TeamBonus } from "../../lib/attendance/team-bonus"
import type { PerformancePayload } from "./performance-view"

export type TodayPayload = { day: string; rows: TodayRow[] }
/** trips: field days whose trip time waits for the CEO; canDecide: the caller is the CEO (approve / refuse) */
export type PeriodPayload = { from: string; to: string; rows: PeriodRow[]; trips: TripDay[]; canDecide: boolean }
export type EmployeePayload = {
  from: string
  to: string
  canDecide: boolean
  employee: Employee
  summary: PeriodSummary
  punches: PunchView[]
  notes: NoteView[]
  leave: LeaveBalance & { openingNote: string | null }
}
export type SalariesPayload = {
  month: string
  from: string
  to: string
  perfectBonus: number
  /** the bonus for everyone this month (CEO), or null */
  teamBonus: TeamBonus | null
  canApprove: boolean
  rows: MonthRow[]
  /** salary advances (null: its table is not in the database yet) and the months an advance can start from */
  advances: AdvanceView[] | null
  firstMonths: { month: string; from: string; to: string }[]
}
/** GET ?view=salaries while the part-2 table is not in the database yet. */
export type SalariesNotSetUp = { monthClose: false }
export type SetupPayload = {
  devices: { id: number; serial_no: string; name: string | null; status: string; last_seen_at: string | null }[]
  employees: Employee[]
  unmatched: { devicePin: string; deviceName: string | null; count: number }[]
  holidays: { day: string; name: string }[]
  countFrom: string | null
  perfectBonus: number
  /** the office pin and the trip formula; only the CEO can change them */
  trip: TripRule
  canEditTrip: boolean
}

/** One screen's data, tagged with the view it was asked for: a table only ever draws its own kind of rows. */
export type Loaded =
  | { view: "today"; data: TodayPayload }
  | { view: "period"; data: PeriodPayload }
  | { view: "employee"; data: EmployeePayload }
  | { view: "setup"; data: SetupPayload }
  | { view: "salaries"; data: SalariesPayload | SalariesNotSetUp }
  | { view: "performance"; data: PerformancePayload }

export interface TodayLine {
  employeeId: number
  name: string
  workGroup: Employee["workGroup"]
  status: string
  lateNow: number | null // arrived late and still at work: the minutes, so the CEO sees it before the day ends
  lateMin: number | null // arrived late (past the grace), at work or gone: the minutes
  label: [string, string] | null // the words on a "late" chip
  inPunch: PunchView | null
  outPunch: PunchView | null
  siteKm: number | null // a field worker pressed at a site this far from the office
  suspect: boolean // left far from where they arrived
}

/** "Late 35 min" / "Left 20 min early" / both, in place of one shared "Late / left early" (owner 2026-12-23).
 *  Only what counts: minutes inside the grace are not shown. Null when neither counts. */
export function lateLabel(d: { lateMinutes: number; lateBand: number; earlyMinutes: number; earlyBand: number }): [string, string] | null {
  const late = d.lateBand > 0 ? d.lateMinutes : 0
  const early = d.earlyBand > 0 ? d.earlyMinutes : 0
  if (!late && !early) return null
  const en = [late ? `Late ${late} min` : "", early ? `${late ? "left" : "Left"} ${early} min early` : ""].filter(Boolean).join(", ")
  const ar = [late ? `تأخير ${late} دقيقة` : "", early ? `انصراف قبل ${early} دقيقة` : ""].filter(Boolean).join("، ")
  return [en, ar]
}

const CAME_IN = new Set(["open", "on_time", "late", "missing_in", "missing_out"])
const ON_LEAVE = new Set(["leave", "sick", "excused"])

/** The count line on top of Today (owner 2026-12-23). */
export function todayCounts(lines: TodayLine[]) {
  return {
    cameIn: lines.filter((l) => CAME_IN.has(l.status)).length,
    late: lines.filter((l) => l.lateMin !== null).length,
    notIn: lines.filter((l) => l.status === "waiting").length,
    absent: lines.filter((l) => l.status === "absent").length,
    onLeave: lines.filter((l) => ON_LEAVE.has(l.status)).length,
  }
}

/** Problems first: absent, a missing scan, late or left early, not in yet; then everyone else in the usual order. */
export function problemsFirst(lines: TodayLine[]): TodayLine[] {
  const rank = (l: TodayLine) =>
    l.status === "absent" ? 0 : l.status === "missing_in" || l.status === "missing_out" ? 1 : l.status === "late" || l.lateMin !== null ? 2 : l.status === "waiting" ? 3 : 4
  return lines.map((l, i) => ({ l, i, r: rank(l) })).sort((a, b) => a.r - b.r || a.i - b.i).map((x) => x.l)
}

export function todayLine(r: TodayRow): TodayLine {
  const pick = (at: number | null, source: string | null) => (at === null ? null : r.punches.find((p) => p.minutes === at && p.source === source) ?? null)
  return {
    employeeId: r.employeeId,
    name: r.name,
    workGroup: r.workGroup,
    status: r.day.status,
    lateNow: r.day.status === "open" && r.day.lateBand > 0 ? r.day.lateMinutes : null,
    lateMin: r.day.lateBand > 0 ? r.day.lateMinutes : null,
    label: r.day.status === "late" ? lateLabel(r.day) : null,
    inPunch: pick(r.day.inAt, r.day.inSource),
    outPunch: pick(r.day.outAt, r.day.outSource),
    siteKm: Math.max(r.day.trip?.inKm ?? 0, r.day.trip?.outKm ?? 0) || null,
    suspect: r.day.trip?.suspect ?? false,
  }
}

export function periodLine(r: PeriodRow) {
  const s = r.summary
  return {
    employeeId: r.employeeId,
    name: r.name,
    present: s.present,
    late: s.late,
    absent: s.absent,
    leaveSick: s.leave + s.sick,
    missing: s.missing,
    makeUps: s.makeUps,
    warnings: s.warnings,
    deductDays: s.disciplinaryCapped + s.absenceDays,
    overCap: s.overCap,
    extraMinutes: s.extraMinutes,
    perfect: s.perfect,
  }
}

export interface MonthLine extends PeriodDay {
  scans: PunchView[]
  notes: NoteView[]
}

/** The trip decision is shown in the day's trip box (approve / refuse / undo), not among the notes. */
const TRIP_NOTES = new Set(["travel", "travel_no"])

export function monthLines(p: EmployeePayload): MonthLine[] {
  return p.summary.days.map((d) => ({
    ...d,
    scans: p.punches.filter((x) => x.day === d.day),
    notes: p.notes.filter((n) => n.day === d.day && !TRIP_NOTES.has(n.kind)),
  }))
}

const pad = (n: number) => String(n).padStart(2, "0")
const clock = (m: number) => `${pad(Math.floor(m / 60))}:${pad(m % 60)}`
const duration = (m: number) => `${Math.floor(m / 60)}:${pad(m % 60)}`
const COUNT: Record<string, [string, string]> = {
  on_time: ["On time", "في الموعد"],
  absent: ["Absent (after 12:00)", "غياب (بعد ١٢ ظهرًا)"],
  missing_in: ["No arrival scan", "لم يسجّل حضور"],
  missing_out: ["No leave scan", "لم يسجّل انصراف"],
  open: ["At work", "في العمل"],
}

/** "Late 70 min, extra 1:15" — one way of counting a trip day. */
export function countWords(c: TripCount): [string, string] {
  const words: [string, string] = c.status === "late" ? lateLabel(c) ?? ["Late", "تأخير"] : COUNT[c.status] ?? [c.status, c.status]
  let [en, ar] = words
  if (c.makeUp) [en, ar] = [`${en} — made up (stayed till 17:00)`, `${ar} — تعويض (بقي حتى 5)`]
  if (c.extraMinutes > 0) [en, ar] = [`${en}, extra ${duration(c.extraMinutes)}`, `${ar}، إضافي ${duration(c.extraMinutes)}`]
  return [en, ar]
}

export interface TripWords {
  arrive: [string, string] | null
  leave: [string, string] | null
  asIs: [string, string]
  withTrip: [string, string]
  /** outside Cairo: why the day counts as a full day */
  away: [string, string] | null
}

/** What a field day's trip box says: where each press was, what it counts as, and both ways of counting the day.
 *  Null when there is nothing to show (no trip, or both presses at the office). */
export function tripWords(d: Pick<DayResult, "inAt" | "inSource" | "outAt" | "outSource" | "trip">): TripWords | null {
  const t = d.trip
  if (!t || (t.inMinutes === 0 && t.outMinutes === 0 && !t.suspect && !t.outside)) return null
  const where = (km: number | null, source: string | null): [string, string] | null =>
    km === 0 || (km === null && source === "device") ? [" at the office", " في المكتب"] : km === null ? ["", ""] : null
  let arrive: [string, string] | null = null
  if (d.inAt !== null) {
    const at = where(t.inKm, d.inSource)
    arrive = at
      ? [`Arrived ${clock(d.inAt)}${at[0]}`, `حضر ${clock(d.inAt)}${at[1]}`]
      : t.outside
      ? [`Arrived ${clock(d.inAt)}, ${t.inKm} km from the office`, `حضر ${clock(d.inAt)} على بُعد ${t.inKm} كم من المكتب`]
      : [
          `Arrived ${clock(d.inAt)}, ${t.inKm} km from the office: counts as ${clock(d.inAt - t.inMinutes)} (trip ${t.inMinutes} min)`,
          `حضر ${clock(d.inAt)} على بُعد ${t.inKm} كم من المكتب: يُحسب ${clock(d.inAt - t.inMinutes)} (طريق ${t.inMinutes} دقيقة)`,
        ]
  }
  let leave: [string, string] | null = null
  if (d.outAt !== null) {
    const at = where(t.outKm, d.outSource)
    leave = at
      ? [`Left ${clock(d.outAt)}${at[0]}`, `انصرف ${clock(d.outAt)}${at[1]}`]
      : t.outside
      ? [`Left ${clock(d.outAt)}, ${t.outKm} km from the office`, `انصرف ${clock(d.outAt)} على بُعد ${t.outKm} كم من المكتب`]
      : [
          `Left ${clock(d.outAt)}, ${t.outKm} km from the office: counts till ${clock(d.outAt + t.outMinutes)} (trip back ${t.outMinutes} min)`,
          `انصرف ${clock(d.outAt)} على بُعد ${t.outKm} كم من المكتب: يُحسب حتى ${clock(d.outAt + t.outMinutes)} (طريق العودة ${t.outMinutes} دقيقة)`,
        ]
  }
  const away: [string, string] | null = t.outside
    ? ["Outside Cairo: counts as a full day, with no lateness and no trip overtime", "خارج القاهرة: يُحسب يوم حضور كامل، بلا تأخير وبلا وقت طريق إضافي"]
    : null
  return { arrive, leave, asIs: countWords(t.asIs), withTrip: countWords(t.withTrip), away }
}

export interface SalaryLine {
  employeeId: number
  name: string
  status: MonthRow["status"]
  net: number | null
  pay: number // basic + allowances (after part-month)
  attendance: number // absence + lateness (negative)
  extra: number
  bonus: number
  fixed: number // insurance + tax + other (negative)
  adjust: number
  advance: number // salary advance installments (negative)
  flags: string[]
  canApprove: boolean // a draft whose period is over
  hasBank: boolean
}

const sum = (row: MonthRow, keys: LineKey[]) =>
  Math.round((row.draft?.lines ?? []).filter((l) => keys.includes(l.key)).reduce((s, l) => s + Math.round(l.amount * 100), 0)) / 100

export function salaryLine(r: MonthRow): SalaryLine {
  const flags = r.draft?.flags ?? []
  return {
    employeeId: r.employeeId,
    name: r.name,
    status: r.status,
    net: r.draft?.net ?? null,
    pay: sum(r, ["basic", "allowances"]),
    attendance: sum(r, ["absence", "lateness"]),
    extra: sum(r, ["extra_workday", "extra_dayoff"]),
    bonus: sum(r, ["bonus", "team_bonus"]),
    fixed: sum(r, ["insurance", "tax", "other"]),
    adjust: sum(r, ["adjust"]),
    advance: sum(r, ["advance"]),
    flags,
    canApprove: r.status === "draft" && !flags.includes("not_ended"),
    hasBank: r.hasBank,
  }
}

/** The month's totals: what the bank will be asked to send, and what is still waiting. */
export function salaryTotals(rows: MonthRow[]) {
  const cents = (list: MonthRow[]) => Math.round(list.reduce((s, r) => s + Math.round((r.draft?.net ?? 0) * 100), 0)) / 100
  const approved = rows.filter((r) => r.status === "approved")
  const drafts = rows.filter((r) => r.status === "draft")
  return {
    approvedCount: approved.length,
    approvedNet: cents(approved),
    draftCount: drafts.length,
    draftNet: cents(drafts),
    noSalary: rows.filter((r) => r.status === "no_salary").length,
    noBank: approved.filter((r) => !r.hasBank).length,
  }
}

// Dates and times typed in the CEO screens read day/month/year and 24-hour, whatever the browser's own settings
// (owner 2026-12-23). The routes still get YYYY-MM-DD and HH:MM.
const WEEKDAY_EN = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"]
const WEEKDAY_AR = ["الأحد", "الإثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة", "السبت"]

/** The days of a salary period that can be fixed: up to today, newest first, as "Wed 23/12". */
export function dayChoices(from: string, to: string, today: string): { day: string; en: string; ar: string }[] {
  const out: { day: string; en: string; ar: string }[] = []
  const last = to < today ? to : today
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${last}T00:00:00Z`); t += 86_400_000) {
    const d = new Date(t)
    const dm = `${d.getUTCDate()}/${d.getUTCMonth() + 1}`
    out.push({ day: d.toISOString().slice(0, 10), en: `${WEEKDAY_EN[d.getUTCDay()]} ${dm}`, ar: `${WEEKDAY_AR[d.getUTCDay()]} ${dm}` })
  }
  return out.reverse()
}

/** "9:05", "09:05" or "9.05" → "09:05"; anything else (12-hour, no minutes, out of range) → null. */
export function clock24(text: string): string | null {
  const m = /^(\d{1,2})[:.](\d{2})$/.exec(text.trim())
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h <= 23 && min <= 59 ? `${String(h).padStart(2, "0")}:${m[2]}` : null
}

/** "26/12/2026" → "2026-12-26"; not a real date → null. */
export function dayFromDmy(text: string): string | null {
  const m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(text.trim())
  if (!m) return null
  const iso = `${m[3]}-${m[2].padStart(2, "0")}-${m[1].padStart(2, "0")}`
  const d = new Date(`${iso}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso ? iso : null
}

/** "2026-12-26" → "26/12/2026" (empty stays empty). */
export function dmyFromDay(day: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day)
  return m ? `${m[3]}/${m[2]}/${m[1]}` : ""
}
