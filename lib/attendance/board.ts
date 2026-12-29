// What the CEO's attendance pages read (spec 2026-12-22 §5.3–5.4): the days of every employee, built on read from the
// device scans, the link presses, CEO fixes and confirmed job cards. Nothing is stored per day.
import { computeDay, summarisePeriod, type DayNote, type DayPunch, type DayResult, type PeriodSummary } from "./rules"
import { tripOf, tripRule, type TripRule } from "./trip"
import { cairoParts, daysBetween, minutesOf, PERIOD_END_KEY, periodEndsOf, salaryPeriod, type PeriodEnds } from "./time"
import { cairoDayRange } from "./link"
import { isMissingTable } from "./adms"

export interface Employee {
  employeeId: number
  name: string
  number: string | null
  workGroup: "office" | "field"
  devicePin: string | null
  linkActive: boolean
  /** hire date and leaving date from HR: days outside them are not counted */
  startDay: string | null
  endDay: string | null
  birthDay: string | null
}

export interface PunchView {
  id: number
  day: string
  time: string
  minutes: number
  source: "device" | "link" | "manual" | "job"
  direction: "in" | "out" | null
  lat: number | null
  lng: number | null
  accuracy: number | null
  hasPhoto: boolean
  reason: string | null
}

export interface NoteView {
  id: number
  day: string
  kind: DayNote["kind"]
  minutes: number | null
  note: string | null
}

/** Are the attendance tables there (scripts/sql/2026-12-22-attendance.sql applied)? */
export async function attendanceReady(db: any): Promise<boolean> {
  try {
    const { error } = await db.from("attendance_profiles").select("employee_id").limit(1)
    return !error
  } catch {
    return false
  }
}

const must = <T>({ data, error }: { data: T; error: any }): T => {
  if (error) throw new Error(error.message)
  return data
}

/** Active employees with their attendance details (all of them: someone without a device number still shows).
 *  With `since`, someone who left on or after that day is kept too (they are paid for the days they worked). */
export async function loadEmployees(db: any, since?: string): Promise<Employee[]> {
  const emps: any[] = must(
    await db
      .from("hr_employees")
      .select("employee_id, full_name, employee_number, employment_status, hire_date, termination_date, date_of_birth")
      .order("full_name", { ascending: true }),
  ) ?? []
  const profiles: any[] = must(await db.from("attendance_profiles").select("employee_id, device_pin, work_group, link_active")) ?? []
  const byId = new Map(profiles.map((p) => [Number(p.employee_id), p]))
  return emps
    .filter((e) => e.employment_status !== "terminated" || (!!since && !!e.termination_date && String(e.termination_date) >= since))
    .map((e) => {
      const p = byId.get(Number(e.employee_id))
      return {
        employeeId: Number(e.employee_id),
        name: String(e.full_name ?? ""),
        number: e.employee_number ?? null,
        workGroup: p?.work_group === "field" ? "field" : "office",
        devicePin: p?.device_pin ?? null,
        linkActive: !!p?.link_active,
        startDay: e.hire_date ? String(e.hire_date).slice(0, 10) : null,
        endDay: e.termination_date ? String(e.termination_date).slice(0, 10) : null,
        birthDay: e.date_of_birth ? String(e.date_of_birth).slice(0, 10) : null,
      }
    })
}

export interface RangeData {
  punches: Map<number, PunchView[]>
  notes: Map<number, NoteView[]>
  holidays: Map<string, string>
  /** the day attendance started (set when the first device is approved or the first link made); null = not yet */
  countFrom: string | null
  /** the office pin and the trip formula (Setup), for field workers' trip time */
  trip: TripRule
}

/** The office pin and trip formula saved in Setup (attendance_settings office_location / trip_formula), else the
 *  owner's pin, 15 min + 3 min per km, and outside Cairo from 40 km. */
export async function loadTripRule(db: any): Promise<TripRule> {
  const { data, error } = await db.from("attendance_settings").select("key, value").in("key", ["office_location", "trip_formula"])
  const saved = new Map<string, string>((error ? [] : (data ?? [])).map((r: any) => [String(r.key), String(r.value ?? "")]))
  return tripRule(saved.get("office_location"), saved.get("trip_formula"))
}

/** The count-from day (attendance_settings key count_from), or null when it is not set. */
export async function loadCountFrom(db: any): Promise<string | null> {
  const { data, error } = await db.from("attendance_settings").select("value").eq("key", "count_from").maybeSingle()
  if (error) return null
  const v = String(data?.value ?? "")
  return /^\d{4}-\d{2}-\d{2}$/.test(v) ? v : null
}

/**
 * The days the CEO closed salary months on (attendance_settings "period_end:YYYY-MM"); none = each month closes on its
 * last day. A failed read throws: guessing the usual dates could count or approve the wrong days.
 */
export async function loadPeriodEnds(db: any): Promise<PeriodEnds> {
  const { data, error } = await db.from("attendance_settings").select("key, value")
  if (error) throw new Error(`load salary month closing days: ${error.message || error}`)
  return periodEndsOf(((data ?? []) as any[]).filter((r) => String(r?.key ?? "").startsWith(PERIOD_END_KEY)))
}

/** A salary month's dates with the closing days the CEO set. */
export async function periodOf(db: any, month: string) {
  return salaryPeriod(month, await loadPeriodEnds(db))
}

const push = <T>(map: Map<number, T[]>, key: number, value: T) => {
  const list = map.get(key)
  if (list) list.push(value)
  else map.set(key, [value])
}

const SCAN_PAGE = 1000

/** Scans, notes, holidays and confirmed job-card times of [from, to] (Cairo days), per employee. */
export async function loadRange(db: any, from: string, to: string, employeeIds?: number[]): Promise<RangeData> {
  const start = cairoDayRange(from).from
  const end = cairoDayRange(to).to
  // A read is capped at 1000 rows: a busy month has more scans, so they are read page by page (in a stable order).
  const rows: any[] = []
  const seen = new Set<number>() // a scan added while reading can shift a page: it is never kept twice
  for (let offset = 0; ; offset += SCAN_PAGE) {
    let q = db
      .from("attendance_punches")
      .select("id, employee_id, source, punched_at, direction, lat, lng, accuracy_m, photo_path, reason, cancelled_at")
      .gte("punched_at", start)
      .lte("punched_at", end)
      .not("employee_id", "is", null)
    if (employeeIds) q = q.in("employee_id", employeeIds)
    const page: any[] = must(await q.order("punched_at", { ascending: true }).order("id", { ascending: true }).range(offset, offset + SCAN_PAGE - 1)) ?? []
    for (const r of page) if (!seen.has(Number(r.id))) (seen.add(Number(r.id)), rows.push(r))
    if (page.length < SCAN_PAGE) break
  }
  const punches = new Map<number, PunchView[]>()
  for (const r of rows) {
    if (r.cancelled_at) continue
    const at = cairoParts(new Date(r.punched_at))
    push(punches, Number(r.employee_id), {
      id: Number(r.id),
      day: at.day,
      time: `${String(Math.floor(at.minutes / 60)).padStart(2, "0")}:${String(at.minutes % 60).padStart(2, "0")}`,
      minutes: at.minutes,
      source: r.source,
      direction: r.direction ?? null,
      lat: r.lat === null || r.lat === undefined ? null : Number(r.lat),
      lng: r.lng === null || r.lng === undefined ? null : Number(r.lng),
      accuracy: r.accuracy_m === null || r.accuracy_m === undefined ? null : Number(r.accuracy_m),
      hasPhoto: !!r.photo_path,
      reason: r.reason ?? null,
    })
  }

  let nq = db.from("attendance_day_notes").select("id, employee_id, day, kind, minutes, note, cancelled_at").gte("day", from).lte("day", to)
  if (employeeIds) nq = nq.in("employee_id", employeeIds)
  const noteRows: any[] = must(await nq) ?? []
  const notes = new Map<number, NoteView[]>()
  for (const n of noteRows) {
    if (n.cancelled_at) continue
    push(notes, Number(n.employee_id), { id: Number(n.id), day: n.day, kind: n.kind, minutes: n.minutes ?? null, note: n.note ?? null })
  }

  const holidayRows: any[] = must(await db.from("attendance_holidays").select("day, name").gte("day", from).lte("day", to)) ?? []
  const holidays = new Map(holidayRows.map((h) => [String(h.day), String(h.name)]))

  // Confirmed job cards are the second proof for field work (rule 12): arrival and finish times on the visit day.
  try {
    const { data: visits, error } = await db
      .from("job_order_visits")
      .select("id, visit_date, arrived_at, finished_at, confirmed_by")
      .gte("visit_date", from)
      .lte("visit_date", to)
      .not("confirmed_by", "is", null)
    if (!error && visits?.length) {
      const ids = visits.map((v: any) => v.id)
      const { data: crew } = await db.from("job_order_visit_workers").select("visit_id, employee_id").in("visit_id", ids)
      const byVisit = new Map<number, number[]>()
      for (const c of crew ?? []) push(byVisit, Number(c.visit_id), Number(c.employee_id))
      for (const v of visits) {
        for (const emp of byVisit.get(Number(v.id)) ?? []) {
          if (employeeIds && !employeeIds.includes(emp)) continue
          for (const [time, direction] of [
            [v.arrived_at, "in"],
            [v.finished_at, "out"],
          ] as const) {
            const minutes = minutesOf(time)
            if (minutes === null) continue
            push(punches, emp, {
              id: -Number(v.id),
              day: String(v.visit_date),
              time: String(time).slice(0, 5),
              minutes,
              source: "job",
              direction,
              lat: null,
              lng: null,
              accuracy: null,
              hasPhoto: false,
              reason: null,
            })
          }
        }
      }
    }
  } catch {
    // job orders not applied: the attendance stands on its own
  }
  for (const list of punches.values()) list.sort((a, b) => (a.day === b.day ? a.minutes - b.minutes : a.day.localeCompare(b.day)))
  return { punches, notes, holidays, countFrom: await loadCountFrom(db), trip: await loadTripRule(db) }
}

/** One employee's days of [from, to]. A day counts only from the count-from day and the hire date, and up to the
 *  leaving date; before that nothing is an absence (the device did not exist, or they did not work here yet). */
export function employeeDays(
  data: RangeData,
  employee: Pick<Employee, "employeeId" | "startDay" | "endDay" | "workGroup">,
  from: string,
  to: string,
  now: Date,
): DayResult[] {
  const employeeId = employee.employeeId
  const start = [data.countFrom, employee.startDay].filter((d): d is string => !!d).sort().pop() ?? null
  const counted = (day: string) => !!data.countFrom && !!start && day >= start && (!employee.endDay || day <= employee.endDay)
  const nowParts = cairoParts(now)
  const punches = data.punches.get(employeeId) ?? []
  const notes = data.notes.get(employeeId) ?? []
  // a field worker's link press carries where it was pressed and the trip from there to the office
  const field = employee.workGroup === "field"
  const toPunch = (p: PunchView): DayPunch => {
    const place = field && p.source === "link" && p.lat !== null && p.lng !== null ? { lat: p.lat, lng: p.lng, accuracy: p.accuracy } : null
    return { minutes: p.minutes, direction: p.direction, source: p.source, ...(place ? { place, trip: tripOf(data.trip, place) } : {}) }
  }
  return daysBetween(from, to).map((day) =>
    computeDay({
      day,
      punches: punches.filter((p) => p.day === day).map(toPunch),
      notes: notes.filter((n) => n.day === day).map((n) => ({ kind: n.kind, minutes: n.minutes })),
      holiday: data.holidays.get(day) ?? null,
      today: nowParts.day,
      nowMinutes: nowParts.minutes,
      counted: counted(day),
      office: data.trip.office,
      outsideKm: data.trip.outsideKm,
    }),
  )
}

export interface TodayRow extends Employee {
  day: DayResult
  punches: PunchView[]
}

export async function todayBoard(db: any, now: Date): Promise<{ day: string; rows: TodayRow[] }> {
  const day = cairoParts(now).day
  const employees = await loadEmployees(db)
  const data = await loadRange(db, day, day)
  return {
    day,
    rows: employees.map((e) => ({
      ...e,
      day: employeeDays(data, e, day, day, now)[0],
      punches: data.punches.get(e.employeeId) ?? [],
    })),
  }
}

export interface PeriodRow extends Employee {
  summary: Omit<PeriodSummary, "days">
}

/** A field worker's day whose trip time waits for the CEO's OK, with that day's presses (map links, photos). */
export interface TripDay {
  employeeId: number
  name: string
  day: DayResult
  punches: PunchView[]
}

/** The salary period (1st → the day it closes) up to today, every employee's totals, and the trips waiting for the CEO. */
export async function periodBoard(
  db: any,
  month: string,
  now: Date,
): Promise<{ from: string; to: string; rows: PeriodRow[]; trips: TripDay[] } | null> {
  const period = await periodOf(db, month)
  if (!period) return null
  const employees = await loadEmployees(db, period.from)
  const data = await loadRange(db, period.from, period.to)
  const trips: TripDay[] = []
  const rows = employees.map((e) => {
    const days = employeeDays(data, e, period.from, period.to, now)
    const presses = data.punches.get(e.employeeId) ?? []
    for (const d of days) if (d.trip?.needsOk) trips.push({ employeeId: e.employeeId, name: e.name, day: d, punches: presses.filter((p) => p.day === d.day) })
    const { days: _days, ...summary } = summarisePeriod(days)
    return { ...e, summary }
  })
  trips.sort((a, b) => a.day.day.localeCompare(b.day.day) || a.name.localeCompare(b.name))
  return { ...period, rows, trips }
}

/** One employee's salary period: every day with its outcome, the scans and the notes. */
export async function employeePeriod(db: any, employeeId: number, month: string, now: Date) {
  const period = await periodOf(db, month)
  if (!period) return null
  const employee = (await loadEmployees(db, period.from)).find((e) => e.employeeId === employeeId)
  if (!employee) return null
  const data = await loadRange(db, period.from, period.to, [employeeId])
  return {
    ...period,
    employee,
    summary: summarisePeriod(employeeDays(data, employee, period.from, period.to, now)),
    punches: data.punches.get(employeeId) ?? [],
    notes: data.notes.get(employeeId) ?? [],
  }
}

/** Device numbers that scanned but are not matched to an employee yet, with the name the device knows. */
export async function unmatchedPins(db: any) {
  const rows: any[] = must(
    await db.from("attendance_punches").select("device_id, device_pin, punched_at").is("employee_id", null).eq("source", "device"),
  ) ?? []
  const users: any[] = must(await db.from("attendance_device_users").select("device_id, device_pin, name")) ?? []
  const matched = new Set(
    ((must(await db.from("attendance_profiles").select("device_pin").not("device_pin", "is", null)) as any[]) ?? []).map((p) => String(p.device_pin)),
  )
  const names = new Map(users.map((u) => [`${u.device_id}:${u.device_pin}`, u.name]))
  const byPin = new Map<string, { devicePin: string; deviceName: string | null; count: number; last: string }>()
  for (const r of rows) {
    const key = String(r.device_pin)
    const cur = byPin.get(key)
    if (cur) {
      cur.count += 1
      if (r.punched_at > cur.last) cur.last = r.punched_at
    } else byPin.set(key, { devicePin: key, deviceName: names.get(`${r.device_id}:${r.device_pin}`) ?? null, count: 1, last: r.punched_at })
  }
  // names the device sent but nobody scanned yet are useful when matching too
  for (const u of users) {
    if (!byPin.has(String(u.device_pin)) && !matched.has(String(u.device_pin))) byPin.set(String(u.device_pin), { devicePin: String(u.device_pin), deviceName: u.name ?? null, count: 0, last: "" })
  }
  return [...byPin.values()].sort((a, b) => Number(a.devicePin) - Number(b.devicePin))
}

export { isMissingTable }
