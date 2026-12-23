// Field workers' trip time to and from the office (spec 2026-12-23-attendance-trip-time-design.md).
import test from "node:test"
import assert from "node:assert/strict"
import { computeDay, type DayNote, type DayPunch } from "../attendance/rules"
import { distanceKm, OFFICE_DEFAULT, overtimeSteps, parseFormula, parseOffice, tripOf, tripRule, TRIP_DEFAULT, type TripRule } from "../attendance/trip"

const OFFICE = { lat: 30.0579224, lng: 31.1902295 }
const rule: TripRule = { office: OFFICE, ...TRIP_DEFAULT }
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
  assert.deepEqual(tripOf({ office: OFFICE, baseMinutes: 10, perKm: 2.5 }, north(4)), { km: 4, minutes: 20 })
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

test("the Setup values: formula \"15,3\", the office pin; nothing saved → the owner's pin and 15 + 3/km", () => {
  assert.deepEqual(parseFormula("20, 2.5"), { baseMinutes: 20, perKm: 2.5 })
  assert.deepEqual(parseFormula("abc"), { baseMinutes: 15, perKm: 3 })
  assert.deepEqual(parseFormula(null), { baseMinutes: 15, perKm: 3 })
  assert.deepEqual(OFFICE_DEFAULT, OFFICE)
  assert.deepEqual(tripRule(null, null), { office: OFFICE, baseMinutes: 15, perKm: 3 })
  assert.deepEqual(tripRule("30.1,31.2", "10,2"), { office: { lat: 30.1, lng: 31.2 }, baseMinutes: 10, perKm: 2 })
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
  computeDay({ day, punches, notes, holiday: null, today, nowMinutes: t(now), office: OFFICE })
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
    inKm: 20, inMinutes: 75, outKm: 20, outMinutes: 75, extraMinutes: 75, changes: true, decision: null, needsOk: true, suspect: false,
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
  // device at the office 9:00, left a site 10 km out at 15:00 (trip 45 → 15:45)
  const punches = [device("09:00"), press("15:00", "out", 10)]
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
  const office = fieldDay([press("09:20", "in", 0.1), press("17:00", "out", 0.1)])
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
