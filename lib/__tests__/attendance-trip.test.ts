// Field workers' trip time to and from the office (spec 2026-12-23-attendance-trip-time-design.md).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { computeDay, type DayNote, type DayPunch } from "../attendance/rules"
import { FakeDb } from "./fake-db"
import { NOTE_KINDS, runAction } from "../attendance/actions"
import { employeePeriod, loadTripRule, periodBoard } from "../attendance/board"
import { monthRows } from "../attendance/months"
import { resolveMapsLink, runTripAction, TRAVEL_KINDS } from "../attendance/trip-actions"
import { monthLines, tripWords } from "../../components/attendance/view"
import { distanceKm, OFFICE_DEFAULT, OUTSIDE_KM_DEFAULT, overtimeSteps, parseFormula, parseOffice, tripOf, tripRule, TRIP_DEFAULT, type TripRule } from "../attendance/trip"

const OFFICE = { lat: 30.0579224, lng: 31.1902295 }
const rule: TripRule = { office: OFFICE, ...TRIP_DEFAULT, outsideKm: 40 }
// a point `km` straight north of the office (1° of latitude ≈ 111.2 km)
const north = (km: number) => ({ lat: OFFICE.lat + km / 111.195, lng: OFFICE.lng, accuracy: 10 })

test("distance in a straight line, in km", () => {
  // today's two test presses were about 70 m from the pin
  const d = distanceKm(OFFICE, { lat: 30.0579, lng: 31.18952 })
  assert.ok(d > 0.05 && d < 0.09, String(d))
  assert.ok(Math.abs(distanceKm(OFFICE, north(10)) - 10) < 0.01)
})

test("trip time = 15 min + 3 min per km; at the office (300 m or the GPS accuracy) it is 0", () => {
  assert.equal(TRIP_DEFAULT.baseMinutes, 15)
  assert.equal(TRIP_DEFAULT.perKm, 3)
  assert.deepEqual(tripOf(rule, north(5)), { km: 5, minutes: 30 })
  assert.deepEqual(tripOf(rule, north(20)), { km: 20, minutes: 75 })
  assert.deepEqual(tripOf(rule, north(0.2)), { km: 0, minutes: 0 })
  assert.deepEqual(tripOf(rule, { ...north(0.6), accuracy: 800 }), { km: 0, minutes: 0 }) // a poor fix next to the office
  assert.equal(tripOf(rule, null), null) // device / hand-added / job card: no location
  assert.equal(tripOf({ ...rule, office: null }, north(5)), null) // no office pin saved yet
  assert.deepEqual(tripOf({ office: OFFICE, baseMinutes: 10, perKm: 2.5, outsideKm: 40 }, north(4)), { km: 4, minutes: 20 })
})

test("overtime counts in 15-minute steps, only from 30 minutes", () => {
  assert.deepEqual([0, 29, 30, 44, 45, 59, 60, 61, -10].map(overtimeSteps), [0, 0, 30, 30, 45, 45, 60, 60, 0])
})

test("the office pin from what the CEO pastes: \"lat,lng\" or a Google Maps link", () => {
  assert.deepEqual(parseOffice("30.0579224,31.1902295"), OFFICE)
  assert.deepEqual(parseOffice(" 30.0579224, 31.1902295 "), OFFICE)
  assert.deepEqual(parseOffice("https://maps.google.com/?q=30.0579224,31.1902295&entry=gps&g_st=ic"), OFFICE)
  assert.deepEqual(parseOffice("https://www.google.com/maps/place/Midan/@30.0579224,31.1902295,17z/data=x"), OFFICE)
  assert.deepEqual(parseOffice("https://www.google.com/maps/search/?api=1&query=30.0579224%2C31.1902295"), OFFICE)
  assert.equal(parseOffice("Midan Lebnan"), null)
  assert.equal(parseOffice("95,31"), null) // not a place on earth
  assert.equal(parseOffice(""), null)
})

test("the Setup values: formula \"15,3,40\", the office pin; nothing saved → the owner's pin, 15 + 3/km, outside Cairo from 40 km", () => {
  assert.equal(OUTSIDE_KM_DEFAULT, 40)
  assert.deepEqual(parseFormula("20, 2.5"), { baseMinutes: 20, perKm: 2.5, outsideKm: 40 }) // saved before the outside-Cairo rule
  assert.deepEqual(parseFormula("20,2.5,60"), { baseMinutes: 20, perKm: 2.5, outsideKm: 60 })
  assert.deepEqual(parseFormula("abc"), { baseMinutes: 15, perKm: 3, outsideKm: 40 })
  assert.deepEqual(parseFormula(null), { baseMinutes: 15, perKm: 3, outsideKm: 40 })
  assert.deepEqual(OFFICE_DEFAULT, OFFICE)
  assert.deepEqual(tripRule(null, null), { office: OFFICE, baseMinutes: 15, perKm: 3, outsideKm: 40 })
  assert.deepEqual(tripRule("30.1,31.2", "10,2"), { office: { lat: 30.1, lng: 31.2 }, baseMinutes: 10, perKm: 2, outsideKm: 40 })
})

// ── the day with its trips (rules.ts) ──
const t = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))
const at = (km: number) => north(km)
// a link press at a place `km` from the office, with its trip worked out as board.ts does
const press = (hhmm: string, direction: "in" | "out", km: number, place = at(km)): DayPunch => ({
  minutes: t(hhmm), direction, source: "link", place, trip: tripOf(rule, place),
})
const device = (hhmm: string): DayPunch => ({ minutes: t(hhmm), direction: null, source: "device" })
const job = (hhmm: string, direction: "in" | "out"): DayPunch => ({ minutes: t(hhmm), direction, source: "job" })
// 2026-12-22 is a Tuesday, 2026-12-25 a Friday
const fieldDay = (punches: DayPunch[], notes: DayNote[] = [], day = "2026-12-22", today = "2026-12-30", now = "10:00") =>
  computeDay({ day, punches, notes, holiday: null, today, nowMinutes: t(now), office: OFFICE, outsideKm: 40 })
const travel: DayNote = { kind: "travel" }
const travelNo: DayNote = { kind: "travel_no" }

test("trip days: undecided = counted as today with \"needs your OK\"; approved = the trip on both ends; refused = as is", () => {
  // arrived 10:10 at a site 20 km out (trip 75 min), left 16:00 there
  const punches = [press("10:10", "in", 20), press("16:00", "out", 20)]
  const plain = fieldDay(punches)
  assert.equal(plain.status, "late")
  assert.equal(plain.lateBand, 0.5)
  assert.equal(plain.extraMinutes, 0)
  assert.deepEqual(plain.trip, {
    inKm: 20, inMinutes: 75, outKm: 20, outMinutes: 75, extraMinutes: 75, changes: true, decision: null, needsOk: true, suspect: false, outside: false,
    // both ways of counting, so the CEO sees what the OK changes
    asIs: { status: "late", lateMinutes: 70, lateBand: 0.5, earlyMinutes: 0, earlyBand: 0, makeUp: false, extraMinutes: 0 },
    withTrip: { status: "on_time", lateMinutes: 0, lateBand: 0, earlyMinutes: 0, earlyBand: 0, makeUp: false, extraMinutes: 75 },
  })
  const ok = fieldDay(punches, [travel])
  assert.equal(ok.status, "on_time") // 10:10 − 75 min = 8:55
  assert.equal(ok.lateBand, 0)
  assert.equal(ok.lateMinutes, 0)
  assert.equal(ok.extraMinutes, 75) // 16:00 + 75 min = 17:15 → 75 min overtime
  assert.equal(ok.inAt, t("10:10")) // the real press times stay as pressed
  assert.equal(ok.outAt, t("16:00"))
  assert.equal(ok.trip?.decision, "approved")
  assert.equal(ok.trip?.needsOk, false)
  const no = fieldDay(punches, [travelNo])
  assert.equal(no.status, "late")
  assert.equal(no.lateBand, 0.5)
  assert.equal(no.extraMinutes, 0)
  assert.equal(no.trip?.decision, "refused")
  assert.equal(no.trip?.needsOk, false)
})

test("trip days: after 12:00 with a long trip is a half day, not an absence, once approved", () => {
  const punches = [press("12:30", "in", 25), press("16:00", "out", 25)] // trip 90 → 11:00
  assert.equal(fieldDay(punches).status, "absent")
  assert.equal(fieldDay(punches).trip?.needsOk, true)
  const ok = fieldDay(punches, [travel])
  assert.equal(ok.status, "late")
  assert.equal(ok.lateBand, 0.5)
})

test("trip days: leaving a far site early is not early once the trip back is counted", () => {
  // device at the office 9:00, left a site 10 km out at 15:05 (trip 45 → 15:50)
  const punches = [device("09:00"), press("15:05", "out", 10)]
  const plain = fieldDay(punches)
  assert.equal(plain.earlyBand, 0.25)
  assert.equal(plain.trip?.inMinutes, 0)
  assert.equal(plain.trip?.inKm, null)
  assert.equal(plain.trip?.outMinutes, 45)
  assert.equal(plain.trip?.needsOk, true)
  const ok = fieldDay(punches, [travel])
  assert.equal(ok.status, "on_time")
  assert.equal(ok.earlyBand, 0)
  assert.equal(ok.extraMinutes, 0)
})

test("trip overtime: 15-minute steps from 30; a make-up day counts from 17:00; a job card is not paid twice", () => {
  // left a site 5 km out (trip 30) at 15:50 → 16:20: 20 min, under 30 → nothing, so nothing to approve
  const short = fieldDay([press("09:00", "in", 5), press("15:50", "out", 5)])
  assert.equal(short.trip?.extraMinutes, 0)
  assert.equal(short.trip?.changes, false)
  assert.equal(short.trip?.needsOk, false)
  // 16:10 + 30 = 16:40 → 40 → 30
  assert.equal(fieldDay([press("09:00", "in", 5), press("16:10", "out", 5)], [travel]).extraMinutes, 30)
  // arrived 10:00 at 1 km (trip 18 → 9:42, late quarter), left 16:50 at 1 km (→ 17:08): a make-up day, overtime from 17:00 = 8 → 0
  const makeUp = fieldDay([press("10:00", "in", 1), press("16:50", "out", 1)], [travel])
  assert.equal(makeUp.lateBand, 0.25)
  assert.equal(makeUp.makeUp, true)
  assert.equal(makeUp.extraMinutes, 0)
  assert.equal(fieldDay([press("10:00", "in", 1), press("16:50", "out", 1)]).makeUp, false)
  // job card finished 18:00 (120 min) and the link "left" 17:00 at 10 km (→ 17:45, 105): the larger counts, not both
  const both = fieldDay([press("09:00", "in", 10), job("09:30", "in"), press("17:00", "out", 10), job("18:00", "out")], [travel])
  assert.equal(both.extraMinutes, 120)
  // approved extra time on top stays on top
  assert.equal(fieldDay([press("09:00", "in", 5), press("16:10", "out", 5)], [travel, { kind: "extra", minutes: 60 }]).extraMinutes, 90)
})

test("trip days: at the office, on Fridays, before counting, on leave and today's open day ask nothing", () => {
  const office = fieldDay([press("09:25", "in", 0.1), press("17:00", "out", 0.1)])
  assert.equal(office.lateBand, 0.25) // normal office rules
  assert.equal(office.extraMinutes, 0)
  assert.equal(office.trip?.inMinutes, 0)
  assert.equal(office.trip?.needsOk, false)
  assert.equal(fieldDay([press("09:00", "in", 20), press("16:00", "out", 20)], [], "2026-12-25").trip, null)
  assert.equal(fieldDay([press("10:10", "in", 20), press("16:00", "out", 20)], [{ kind: "sick" }]).trip, null)
  const before = computeDay({ day: "2026-12-22", punches: [press("10:10", "in", 20)], notes: [], holiday: null, today: "2026-12-30", nowMinutes: 600, counted: false, office: OFFICE })
  assert.equal(before.trip, null)
  const open = fieldDay([press("10:10", "in", 20)], [], "2026-12-22", "2026-12-22", "11:00")
  assert.equal(open.status, "open")
  assert.equal(open.trip?.changes, true)
  assert.equal(open.trip?.needsOk, false) // asked once the day is over
  // an office worker (no trip on the presses) has no trip at all
  assert.equal(fieldDay([{ minutes: t("10:10"), direction: "in", source: "link" }, device("16:00")]).trip, null)
})

test("trip check: a \"left\" far from every \"arrived\" of the day (the office when they scanned in there) is marked", () => {
  const a = at(5)
  const b = { lat: a.lat, lng: a.lng + 2 / 96.3, accuracy: 10 } // about 2 km east of a
  assert.equal(fieldDay([press("09:00", "in", 5, a), press("16:00", "out", 5, a)]).trip?.suspect, false)
  assert.equal(fieldDay([press("09:00", "in", 5, a), press("16:00", "out", 5, b)]).trip?.suspect, true)
  assert.equal(fieldDay([press("09:00", "in", 5, a), press("12:00", "in", 5, b), press("16:00", "out", 5, b)]).trip?.suspect, false)
  // a poor GPS fix (2.5 km accuracy) is not a different place
  assert.equal(fieldDay([press("09:00", "in", 5, a), press("16:00", "out", 5, { ...b, accuracy: 2500 })]).trip?.suspect, false)
  // scanned in at the office device, left from a site 10 km out without pressing "arrived" there
  assert.equal(fieldDay([device("09:00"), press("15:00", "out", 10)]).trip?.suspect, true)
})

// ── the month: waiting trips, the salary flag, the CEO's decision, Setup ──
const END = new Date("2026-12-26T10:00:00Z") // the period 26 Nov → 25 Dec is over
const far = north(20)
const seed = () =>
  new FakeDb({
    hr_employees: [
      { employee_id: 1, full_name: "Field Worker", employee_number: "T-1", employment_status: "active", hire_date: "2025-01-01" },
      { employee_id: 2, full_name: "Office Worker", employee_number: "T-2", employment_status: "active", hire_date: "2025-01-01" },
    ],
    attendance_profiles: [
      { employee_id: 1, work_group: "field", link_active: true },
      { employee_id: 2, work_group: "office", link_active: true },
    ],
    attendance_devices: [],
    attendance_punches: [1, 2].flatMap((emp) => [
      // Tue 22 Dec: arrived 10:10 and left 16:00 at a site 20 km out (Cairo is UTC+2)
      { id: emp * 10, source: "link", employee_id: emp, punched_at: "2026-12-22T08:10:00Z", direction: "in", lat: far.lat, lng: far.lng, accuracy_m: 12 },
      { id: emp * 10 + 1, source: "link", employee_id: emp, punched_at: "2026-12-22T14:00:00Z", direction: "out", lat: far.lat, lng: far.lng, accuracy_m: 12 },
    ]),
    attendance_day_notes: [],
    attendance_holidays: [],
    attendance_settings: [{ key: "count_from", value: "2026-12-22" }, { key: "period_end:2026-11", value: "2026-11-25" }, { key: "period_end:2026-12", value: "2026-12-25" }], // December = 26/11 → 25/12 (closing days set)
    attendance_months: [],
    attendance_leave_opening: [],
    employee_compensation: [
      { compensation_id: 1, employee_id: 1, is_active: true, effective_date: "2025-01-01", base_salary: 6000 },
      { compensation_id: 2, employee_id: 2, is_active: true, effective_date: "2025-01-01", base_salary: 6000 },
    ],
  })
const act = (db: FakeDb, body: any, ceo = true) => runAction(db, body, 7, "https://misrmotors.app", END, ceo)
const activeTravel = (db: FakeDb) => (db.tables.attendance_day_notes ?? []).filter((n: any) => !n.cancelled_at).map((n: any) => n.kind)

test("the month: a field worker's trip day waits for the CEO, flags the salary, and approve-all leaves it", async () => {
  const db = seed()
  const board = (await periodBoard(db, "2026-12", END))!
  assert.deepEqual(board.trips.map((t) => [t.employeeId, t.day.day, t.punches.length]), [[1, "2026-12-22", 2]]) // the office worker: no trip
  assert.equal(board.trips[0].day.trip?.inKm, 20)
  const rows = (await monthRows(db, "2026-12", END))!.rows
  assert.ok(rows.find((r) => r.employeeId === 1)!.draft!.flags.includes("trips_pending"))
  assert.ok(!rows.find((r) => r.employeeId === 2)!.draft!.flags.includes("trips_pending"))
  const all = (await act(db, { action: "month_approve_all", month: "2026-12" })) as any
  assert.deepEqual(all.skipped, [{ employeeId: 1, reason: "trips_pending" }])
  assert.equal(all.approved, 1)
})

test("the CEO approves or refuses a day's trip in one tap; a new decision replaces the old; only the CEO", async () => {
  const db = seed()
  const decide = (decision: string, ceo = true) => act(db, { action: "trip_decide", employee_id: 1, day: "2026-12-22", decision }, ceo)
  assert.deepEqual(await decide("approved", false), { ok: false, status: 403, error: "ceo_only" })
  assert.deepEqual(await decide("maybe"), { ok: false, status: 400, error: "decision" })
  assert.deepEqual(await act(db, { action: "trip_decide", employee_id: 1, day: "2027-01-02", decision: "approved" }), { ok: false, status: 400, error: "future" })
  assert.deepEqual(await decide("approved"), { ok: true })
  assert.deepEqual(activeTravel(db), ["travel"])
  const one = (await employeePeriod(db, 1, "2026-12", END))!
  const day = one.summary.days.find((d) => d.day === "2026-12-22")!
  assert.equal(day.status, "on_time")
  assert.equal(day.extraMinutes, 75)
  assert.equal((await periodBoard(db, "2026-12", END))!.trips.length, 0)
  assert.ok(!(await monthRows(db, "2026-12", END))!.rows.find((r) => r.employeeId === 1)!.draft!.flags.includes("trips_pending"))
  assert.deepEqual(await decide("refused"), { ok: true })
  assert.deepEqual(activeTravel(db), ["travel_no"]) // the approval is kept, cancelled
  assert.equal(db.tables.attendance_day_notes.length, 2)
  // the generic ✕ on a decision is the CEO's too
  const noteId = (db.tables.attendance_day_notes ?? []).find((n: any) => !n.cancelled_at)!.id
  assert.deepEqual(await act(db, { action: "cancel_note", note_id: noteId }, false), { ok: false, status: 403, error: "ceo_only" })
  assert.deepEqual(await decide("undo"), { ok: true })
  assert.deepEqual(activeTravel(db), [])
  assert.equal((await periodBoard(db, "2026-12", END))!.trips.length, 1) // waiting again
})

test("Setup: the CEO saves the office pin (numbers or a Maps link) and the formula", async () => {
  const db = seed()
  assert.deepEqual(await loadTripRule(db), { office: OFFICE, baseMinutes: 15, perKm: 3, outsideKm: 40 })
  const set = (body: any, ceo = true, resolve?: (l: string) => Promise<any>) =>
    runTripAction(db, { action: "set_trip", ...body }, 7, END, ceo, resolve)
  assert.deepEqual(await set({ office: "30.1,31.2", base_minutes: 20, per_km: 2 }, false), { ok: false, status: 403, error: "ceo_only" })
  assert.deepEqual(await set({ office: "Midan Lebnan", base_minutes: 20, per_km: 2 }, true, async () => null), { ok: false, status: 400, error: "office" })
  assert.deepEqual(await set({ office: "30.1,31.2", base_minutes: -1, per_km: 2 }), { ok: false, status: 400, error: "formula" })
  assert.equal((await set({ office: "https://www.google.com/maps/@30.1,31.2,17z", base_minutes: 20, per_km: 2.5 }))!.ok, true)
  assert.deepEqual(await loadTripRule(db), { office: { lat: 30.1, lng: 31.2 }, baseMinutes: 20, perKm: 2.5, outsideKm: 40 })
  assert.deepEqual(await set({ office: "30.1,31.2", base_minutes: 20, per_km: 2, outside_km: 2 }), { ok: false, status: 400, error: "formula" })
  assert.equal((await set({ office: "30.1,31.2", base_minutes: 20, per_km: 2.5, outside_km: 60 }))!.ok, true)
  assert.deepEqual(await loadTripRule(db), { office: { lat: 30.1, lng: 31.2 }, baseMinutes: 20, perKm: 2.5, outsideKm: 60 })
  const short = await set({ office: "https://maps.app.goo.gl/abc", base_minutes: 15, per_km: 3 }, true, async () => ({ lat: 30.0579224, lng: 31.1902295 }))
  assert.equal(short!.ok, true)
  assert.deepEqual(await loadTripRule(db), { office: OFFICE, baseMinutes: 15, perKm: 3, outsideKm: 40 })
  assert.equal((db.tables.attendance_settings ?? []).filter((r: any) => r.key === "office_location").length, 1)
})

test("a Maps short link is followed only to Google Maps addresses", async () => {
  const calls: string[] = []
  const fetcher = (async (url: string) => {
    calls.push(String(url))
    return { headers: new Headers({ location: "https://maps.google.com/?q=30.0579224,31.1902295&entry=gps" }) }
  }) as unknown as typeof fetch
  assert.deepEqual(await resolveMapsLink("https://maps.app.goo.gl/BnA28xz4", fetcher), OFFICE)
  assert.deepEqual(calls, ["https://maps.app.goo.gl/BnA28xz4"])
  assert.equal(await resolveMapsLink("https://evil.example/maps?q=30.1,31.2", fetcher), null)
  assert.equal(await resolveMapsLink("http://maps.app.goo.gl/x", fetcher), null)
  const elsewhere = (async () => ({ headers: new Headers({ location: "https://evil.example/?q=30.1,31.2" }) })) as unknown as typeof fetch
  assert.equal(await resolveMapsLink("https://maps.app.goo.gl/x", elsewhere), null)
  assert.equal(calls.length, 1)
})

// ── outside Cairo (owner 2026-12-23): a full attended day, no lateness, no trip overtime ──
test("outside Cairo: a press more than 40 km out makes the day a full day — no lateness, no trip overtime — once approved", () => {
  // arrived 11:00 and left 16:00 at a site 210 km out (a trip of 645 min would be absurd overtime)
  const punches = [press("11:00", "in", 210), press("16:00", "out", 210)]
  const plain = fieldDay(punches)
  assert.equal(plain.status, "late")
  assert.equal(plain.trip?.outside, true)
  assert.equal(plain.trip?.needsOk, true) // trial month: still waits for the CEO
  assert.deepEqual(plain.trip?.withTrip, { status: "on_time", lateMinutes: 0, lateBand: 0, earlyMinutes: 0, earlyBand: 0, makeUp: false, extraMinutes: 0 })
  assert.equal(plain.trip?.extraMinutes, 0)
  const ok = fieldDay(punches, [travel])
  assert.equal(ok.status, "on_time")
  assert.equal(ok.lateMinutes, 0)
  assert.equal(ok.extraMinutes, 0)
  const extra = fieldDay(punches, [travel, { kind: "extra", minutes: 60 }]) // approved extra time still counts
  assert.equal(extra.extraMinutes, 60)
  assert.equal(fieldDay(punches, [travelNo]).status, "late")
})

test("outside Cairo: a forgotten \"left\" or a far press in the middle of the day still makes it a full day", () => {
  const noLeft = fieldDay([press("11:30", "in", 120)])
  assert.equal(noLeft.status, "missing_out")
  assert.equal(noLeft.trip?.withTrip.status, "on_time")
  assert.equal(fieldDay([press("11:30", "in", 120)], [travel]).status, "on_time")
  // scanned in at the office 9:00, pressed "arrived" at a site 150 km out, left from there at 15:00
  const middle = fieldDay([device("09:00"), press("12:00", "in", 150), press("15:00", "out", 150)], [travel])
  assert.equal(middle.status, "on_time")
  assert.equal(middle.earlyBand, 0)
  assert.equal(middle.extraMinutes, 0)
  // the office scan 9:00 and the "left" at the office 16:00, the far press only in between
  const between = fieldDay([device("09:00"), press("12:00", "in", 150), device("16:00")])
  assert.equal(between.trip?.outside, true)
  assert.equal(between.trip?.changes, false) // already a full day: nothing to approve
  assert.equal(between.trip?.needsOk, false)
})

test("outside Cairo starts after the Setup distance: 40 km is inside, 41 km is outside", () => {
  assert.equal(fieldDay([press("10:30", "in", 40), press("16:00", "out", 40)]).trip?.outside, false)
  assert.equal(fieldDay([press("10:30", "in", 41), press("16:00", "out", 41)]).trip?.outside, true)
  // no distance given (older callers): never outside
  const plain = computeDay({ day: "2026-12-22", punches: [press("11:00", "in", 210)], notes: [], holiday: null, today: "2026-12-30", nowMinutes: t("10:00"), office: OFFICE })
  assert.equal(plain.trip?.outside, false)
})

// ── the screens' words (components/attendance/view.ts) ──
test("the screens' words for a trip day: where each press was, what it counts as, and what the OK changes", () => {
  assert.equal(tripWords(fieldDay([press("09:00", "in", 0), press("16:00", "out", 0)])), null) // at the office: no trip
  assert.deepEqual(tripWords(fieldDay([press("10:10", "in", 20), press("16:00", "out", 20)])), {
    arrive: ["Arrived 10:10, 20 km from the office: counts as 08:55 (trip 75 min)", "حضر 10:10 على بُعد 20 كم من المكتب: يُحسب 08:55 (طريق 75 دقيقة)"],
    leave: ["Left 16:00, 20 km from the office: counts till 17:15 (trip back 75 min)", "انصرف 16:00 على بُعد 20 كم من المكتب: يُحسب حتى 17:15 (طريق العودة 75 دقيقة)"],
    asIs: ["Late 70 min", "تأخير 70 دقيقة"],
    withTrip: ["On time, extra 1:15", "في الموعد، إضافي 1:15"],
    away: null,
  })
  // scanned in on the office device, left a site 10 km out at 15:05
  assert.deepEqual(tripWords(fieldDay([device("09:00"), press("15:05", "out", 10)])), {
    arrive: ["Arrived 09:00 at the office", "حضر 09:00 في المكتب"],
    leave: ["Left 15:05, 10 km from the office: counts till 15:50 (trip back 45 min)", "انصرف 15:05 على بُعد 10 كم من المكتب: يُحسب حتى 15:50 (طريق العودة 45 دقيقة)"],
    asIs: ["Left 55 min early", "انصراف قبل 55 دقيقة"],
    withTrip: ["On time", "في الموعد"],
    away: null,
  })
  const noon = tripWords(fieldDay([press("12:30", "in", 25), press("16:00", "out", 25)]))!
  assert.deepEqual(noon.asIs, ["Absent (after 12:00)", "غياب (بعد ١٢ ظهرًا)"])
  assert.deepEqual(noon.withTrip, ["Late 120 min, extra 1:30", "تأخير 120 دقيقة، إضافي 1:30"])
  // outside Cairo: no "counts as", one line that says why the day is full
  assert.deepEqual(tripWords(fieldDay([press("11:00", "in", 210), press("16:00", "out", 210)])), {
    arrive: ["Arrived 11:00, 210 km from the office", "حضر 11:00 على بُعد 210 كم من المكتب"],
    leave: ["Left 16:00, 210 km from the office", "انصرف 16:00 على بُعد 210 كم من المكتب"],
    asIs: ["Late 120 min", "تأخير 120 دقيقة"],
    withTrip: ["On time", "في الموعد"],
    away: ["Outside Cairo: counts as a full day, with no lateness and no trip overtime", "خارج القاهرة: يُحسب يوم حضور كامل، بلا تأخير وبلا وقت طريق إضافي"],
  })
  const between = tripWords(fieldDay([device("09:00"), press("12:00", "in", 150), device("16:00")]))!
  assert.deepEqual(between.away, ["Outside Cairo: counts as a full day, with no lateness and no trip overtime", "خارج القاهرة: يُحسب يوم حضور كامل، بلا تأخير وبلا وقت طريق إضافي"])
})

test("the day list shows the trip decision in the trip box, not as a note with ✕", async () => {
  const db = seed()
  await act(db, { action: "trip_decide", employee_id: 1, day: "2026-12-22", decision: "approved" })
  await act(db, { action: "add_note", employee_id: 1, day: "2026-12-22", kind: "extra", minutes: 30 })
  const one = (await employeePeriod(db, 1, "2026-12", END))!
  const line = monthLines({ ...one, leave: { year: 2026, opening: 0, used: 0, left: 0, casualUsed: 0, openingNote: null } as any, canDecide: true }).find((l) => l.day === "2026-12-22")!
  assert.deepEqual(line.notes.map((n) => n.kind), ["extra"])
  assert.equal(line.trip?.decision, "approved")
})

test("the database change: the notes rule takes every kind the code writes, and touches no row", () => {
  const s = fs.readFileSync(path.join(process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", ".."), "scripts/sql/2026-12-23-attendance-trip-notes.sql"), "utf8")
  const list = /check \(kind in \(([^)]*)\)\)/.exec(s)![1].split(",").map((k) => k.trim().replace(/'/g, ""))
  assert.deepEqual(list.sort(), [...NOTE_KINDS, ...TRAVEL_KINDS].sort())
  assert.ok(!/delete\s+from|truncate|\bupdate\s|insert\s+into|drop\s+table/i.test(s))
  for (const m of s.matchAll(/alter table\s+(?:public\.)?(\w+)/gi)) assert.equal(m[1], "attendance_day_notes")
})

test("the database's own shapes: numbers as text, no GPS accuracy — a press by the office is still no trip", async () => {
  assert.deepEqual(tripOf(rule, { ...north(0.2), accuracy: null }), { km: 0, minutes: 0 })
  assert.deepEqual(tripOf(rule, { ...north(0.2), accuracy: undefined }), { km: 0, minutes: 0 })
  assert.deepEqual(tripOf(rule, { ...north(5), accuracy: null }), { km: 5, minutes: 30 })
  const db = seed()
  // what Supabase returns for numeric columns: text (today's two test presses, about 70 m from the pin)
  db.tables.attendance_punches!.splice(0, Infinity,
    { id: 90, source: "link", employee_id: 1, punched_at: "2026-12-23T07:04:00Z", direction: "in", lat: "30.057890", lng: "31.189436", accuracy_m: "15.0" },
    { id: 91, source: "link", employee_id: 1, punched_at: "2026-12-23T14:05:00Z", direction: "out", lat: "30.057902", lng: "31.189516", accuracy_m: null },
  )
  const one = (await employeePeriod(db, 1, "2026-12", END))!
  const day = one.summary.days.find((d) => d.day === "2026-12-23")!
  assert.equal(day.trip?.inKm, 0)
  assert.equal(day.trip?.outKm, 0)
  assert.equal(tripWords(day), null)
  assert.equal((await periodBoard(db, "2026-12", END))!.trips.length, 0)
})
