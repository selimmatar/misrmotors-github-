// What the attendance tab shows, worked out from what /api/hr/attendance returns. Kept apart from the screen so the
// tests can feed it the real payloads (lib/__tests__/attendance-ceo.test.ts): a renamed field fails the type check.
import type { Employee, NoteView, PeriodRow, PunchView, TodayRow } from "../../lib/attendance/board"
import type { PeriodDay, PeriodSummary } from "../../lib/attendance/rules"
import type { MonthRow } from "../../lib/attendance/months"
import type { LeaveBalance } from "../../lib/attendance/leave"
import type { LineKey } from "../../lib/attendance/pay"

export type TodayPayload = { day: string; rows: TodayRow[] }
export type PeriodPayload = { from: string; to: string; rows: PeriodRow[] }
export type EmployeePayload = {
  from: string
  to: string
  employee: Employee
  summary: PeriodSummary
  punches: PunchView[]
  notes: NoteView[]
  leave: LeaveBalance & { openingNote: string | null }
}
export type SalariesPayload = { month: string; from: string; to: string; perfectBonus: number; canApprove: boolean; rows: MonthRow[] }
/** GET ?view=salaries while the part-2 table is not in the database yet. */
export type SalariesNotSetUp = { monthClose: false }
export type SetupPayload = {
  devices: { id: number; serial_no: string; name: string | null; status: string; last_seen_at: string | null }[]
  employees: Employee[]
  unmatched: { devicePin: string; deviceName: string | null; count: number }[]
  holidays: { day: string; name: string }[]
  countFrom: string | null
  perfectBonus: number
}

/** One screen's data, tagged with the view it was asked for: a table only ever draws its own kind of rows. */
export type Loaded =
  | { view: "today"; data: TodayPayload }
  | { view: "period"; data: PeriodPayload }
  | { view: "employee"; data: EmployeePayload }
  | { view: "setup"; data: SetupPayload }
  | { view: "salaries"; data: SalariesPayload | SalariesNotSetUp }

export interface TodayLine {
  employeeId: number
  name: string
  workGroup: Employee["workGroup"]
  status: string
  lateNow: number | null // arrived late and still at work: the minutes, so the CEO sees it before the day ends
  inPunch: PunchView | null
  outPunch: PunchView | null
}

export function todayLine(r: TodayRow): TodayLine {
  const pick = (at: number | null, source: string | null) => (at === null ? null : r.punches.find((p) => p.minutes === at && p.source === source) ?? null)
  return {
    employeeId: r.employeeId,
    name: r.name,
    workGroup: r.workGroup,
    status: r.day.status,
    lateNow: r.day.status === "open" && r.day.lateBand > 0 ? r.day.lateMinutes : null,
    inPunch: pick(r.day.inAt, r.day.inSource),
    outPunch: pick(r.day.outAt, r.day.outSource),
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

export function monthLines(p: EmployeePayload): MonthLine[] {
  return p.summary.days.map((d) => ({ ...d, scans: p.punches.filter((x) => x.day === d.day), notes: p.notes.filter((n) => n.day === d.day) }))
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
    bonus: sum(r, ["bonus"]),
    fixed: sum(r, ["insurance", "tax", "other"]),
    adjust: sum(r, ["adjust"]),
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
