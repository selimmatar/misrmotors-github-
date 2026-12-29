// Attendance rules (spec 2026-12-22 §4): Cairo time, the salary period, one day from its scans, and a whole period.
import test from "node:test"
import assert from "node:assert/strict"
import { cairoParts, cairoWallToDate, salaryPeriod, periodOfDay, periodEndsOf, daysBetween, weekday } from "../attendance/time"
import { computeDay, summarisePeriod, type DayPunch, type DayNote, type DayResult } from "../attendance/rules"

const t = (hhmm: string) => {
  const [h, m] = hhmm.split(":").map(Number)
  return h * 60 + m
}
const dev = (hhmm: string): DayPunch => ({ minutes: t(hhmm), direction: null, source: "device" })
const link = (hhmm: string, direction: "in" | "out"): DayPunch => ({ minutes: t(hhmm), direction, source: "link" })
// 2026-12-22 is a Tuesday; 2026-12-25 a Friday
const day = (punches: DayPunch[], notes: DayNote[] = [], d = "2026-12-22", holiday: string | null = null) =>
  computeDay({ day: d, punches, notes, holiday, today: "2026-12-30", nowMinutes: t("10:00") })

test("Cairo time: winter is +2, summer +3, and a device wall time maps back to the same instant", () => {
  assert.equal(cairoWallToDate("2026-12-22 09:00:00")?.toISOString(), "2026-12-22T07:00:00.000Z")
  assert.equal(cairoWallToDate("2026-07-01 09:00:00")?.toISOString(), "2026-07-01T06:00:00.000Z")
  assert.deepEqual(cairoParts(new Date("2026-12-22T22:30:00Z")), { day: "2026-12-23", minutes: 30, seconds: 0 })
  assert.equal(cairoWallToDate("2026-02-30 09:00:00"), null)
  assert.equal(cairoWallToDate("garbage"), null)
  assert.equal(cairoWallToDate("2026-12-22 24:00:00"), null)
})

test("salary period: the 1st to the last day of the month, unless the CEO closed it earlier", () => {
  assert.deepEqual(salaryPeriod("2026-12"), { from: "2026-12-01", to: "2026-12-31" })
  assert.deepEqual(salaryPeriod("2027-02"), { from: "2027-02-01", to: "2027-02-28" })
  assert.deepEqual(salaryPeriod("2028-02"), { from: "2028-02-01", to: "2028-02-29" })
  assert.deepEqual(salaryPeriod("2027-01"), { from: "2027-01-01", to: "2027-01-31" })
  assert.equal(salaryPeriod("2026-13"), null)
  assert.equal(periodOfDay("2026-12-31"), "2026-12")
  assert.equal(periodOfDay("2027-01-01"), "2027-01")
  // December closed on the 28th (owner 2026-12-29: paid on the 29th): the 29th-31st count with January
  const ends = periodEndsOf([
    { key: "period_end:2026-12", value: "2026-12-28" },
    { key: "count_from", value: "2026-12-23" },
    { key: "period_end:2027-01", value: "2027-02-03" }, // outside its own month: ignored
    { key: "period_end:2027-03", value: "2027-03-31x" }, // not a day: ignored
  ])
  assert.deepEqual(ends, { "2026-12": "2026-12-28", "2027-01": "2027-02-03" })
  assert.deepEqual(salaryPeriod("2026-12", ends), { from: "2026-12-01", to: "2026-12-28" })
  assert.deepEqual(salaryPeriod("2027-01", ends), { from: "2026-12-29", to: "2027-01-31" })
  assert.deepEqual(salaryPeriod("2027-02", ends), { from: "2027-02-01", to: "2027-02-28" })
  assert.equal(periodOfDay("2026-12-28", ends), "2026-12")
  assert.equal(periodOfDay("2026-12-29", ends), "2027-01")
  assert.equal(periodOfDay("2027-01-31", ends), "2027-01")
  assert.equal(daysBetween("2026-11-26", "2026-12-25").length, 30)
  assert.equal(weekday("2026-12-25"), 5)
})

test("on time, grace until 09:20 (owner, 2026-12-27), late steps, after 12:00 is absent", () => {
  assert.equal(day([dev("09:15"), dev("16:00")]).status, "on_time")
  assert.equal(day([dev("09:20"), dev("16:00")]).status, "on_time")
  assert.equal(day([dev("09:20"), dev("16:00")]).lateBand, 0)
  const q = day([dev("09:21"), dev("16:00")])
  assert.equal(q.status, "late")
  assert.equal(q.lateBand, 0.25)
  assert.equal(day([dev("10:00"), dev("16:00")]).lateBand, 0.25)
  assert.equal(day([dev("10:01"), dev("16:00")]).lateBand, 0.5)
  assert.equal(day([dev("12:00"), dev("16:00")]).lateBand, 0.5)
  assert.equal(day([dev("12:01"), dev("16:00")]).status, "absent")
})

test("leaving early: 15:50 free (owner, 2026-12-27), 15:00 quarter, 13:00 half, before 13:00 a full day", () => {
  assert.equal(day([dev("09:00"), dev("15:50")]).status, "on_time")
  assert.equal(day([dev("09:00"), dev("15:49")]).earlyBand, 0.25)
  assert.equal(day([dev("09:00"), dev("15:45")]).earlyBand, 0.25)
  assert.equal(day([dev("09:00"), dev("15:00")]).earlyBand, 0.25)
  assert.equal(day([dev("09:00"), dev("14:59")]).earlyBand, 0.5)
  assert.equal(day([dev("09:00"), dev("12:59")]).earlyBand, 1)
})

test("make-up: in by 10:00 and out at 17:00 or later; after 10:00 never", () => {
  assert.equal(day([dev("09:50"), dev("17:00")]).makeUp, true)
  assert.equal(day([dev("09:50"), dev("16:59")]).makeUp, false)
  assert.equal(day([dev("10:05"), dev("18:00")]).makeUp, false)
})

test("in from the device and out from the link make one day; scans minutes apart are one scan", () => {
  const d = day([dev("09:02"), link("16:10", "out")])
  assert.equal(d.status, "on_time")
  assert.equal(d.inSource, "device")
  assert.equal(d.outSource, "link")
  assert.equal(day([dev("09:00"), dev("09:04")]).status, "missing_out")
  // device scans (owner 2026-12-23): the day's first scan is the arrival, whatever the time; later scans are the leave
  assert.equal(day([dev("08:55")]).status, "missing_out")
  assert.equal(day([dev("16:05")]).inAt, t("16:05"))
  assert.equal(day([dev("16:05")]).outAt, null)
  assert.equal(day([dev("16:05")]).status, "absent") // a first scan after 12:00 is an arrival after 12:00
  assert.equal(day([dev("14:36"), dev("14:40")]).inAt, t("14:36")) // two scans minutes apart: still the arrival
  assert.equal(day([dev("14:36"), dev("14:40")]).outAt, null)
  assert.deepEqual([day([dev("09:05"), dev("12:00"), dev("16:10")]).inAt, day([dev("09:05"), dev("12:00"), dev("16:10")]).outAt], [t("09:05"), t("16:10")])
  // two "arrived" presses do not make a leave
  assert.equal(day([link("09:00", "in"), link("09:40", "in")]).status, "missing_out")
  assert.equal(day([link("16:00", "out")]).status, "missing_in")
})

test("leave, sick, permission, holiday, Friday, today and future", () => {
  assert.equal(day([], [{ kind: "sick" }]).status, "sick")
  assert.equal(day([], [{ kind: "annual" }]).status, "leave")
  assert.equal(day([], [{ kind: "mission" }]).status, "excused")
  assert.equal(day([dev("11:00"), dev("16:00")], [{ kind: "permission" }]).status, "on_time")
  assert.equal(day([], [], "2026-12-25").status, "off")
  assert.equal(day([], [], "2026-12-22", "عيد").status, "holiday")
  assert.equal(day([]).status, "absent")
  const today = (p: DayPunch[], now: string) =>
    computeDay({ day: "2026-12-22", punches: p, notes: [], holiday: null, today: "2026-12-22", nowMinutes: t(now) })
  assert.equal(today([], "11:00").status, "waiting")
  assert.equal(today([], "12:30").status, "absent")
  assert.equal(today([dev("09:00")], "11:00").status, "open")
  assert.equal(computeDay({ day: "2026-12-23", punches: [], notes: [], holiday: null, today: "2026-12-22", nowMinutes: 0 }).status, "future")
})

test("extra time: approved minutes, and job-card work after 16:00", () => {
  assert.equal(day([dev("09:00"), dev("16:00")], [{ kind: "extra", minutes: 90 }]).extraMinutes, 90)
  const job: DayPunch = { minutes: t("18:30"), direction: "out", source: "job" }
  assert.equal(day([dev("09:00"), job]).extraMinutes, 150)
})

// A period of late days in order: make-ups first, then 3 warnings, then deductions; the 5-day cap.
const late = (d: string, inAt: string, outAt: string): DayResult => day([dev(inAt), dev(outAt)], [], d)
test("period: 5 make-ups, then 3 warnings, then deductions", () => {
  const days = ["2026-12-01", "2026-12-02", "2026-12-03", "2026-12-05", "2026-12-06", "2026-12-07"].map((d) =>
    late(d, "09:30", "17:05"),
  )
  days.push(late("2026-12-08", "10:30", "16:00"), late("2026-12-09", "10:30", "16:00"), late("2026-12-10", "10:30", "16:00"))
  days.push(late("2026-12-12", "09:30", "16:00"))
  const s = summarisePeriod(days)
  assert.deepEqual(
    s.days.map((d) => d.outcome),
    ["make_up", "make_up", "make_up", "make_up", "make_up", "warning", "warning", "warning", "deduct", "deduct"],
  )
  assert.equal(s.days[8].deductDays, 0.5)
  assert.equal(s.days[9].deductDays, 0.25)
  assert.equal(s.disciplinaryDays, 0.75)
  assert.equal(s.perfect, false)
})

test("period: missing scans free twice, then counted; absences full; cap at 5 days flagged", () => {
  const miss = (d: string) => day([dev("09:00")], [], d)
  const s = summarisePeriod([miss("2026-12-01"), miss("2026-12-02"), miss("2026-12-03")])
  assert.deepEqual(s.days.map((d) => d.outcome), ["missing_free", "missing_free", "warning"])
  const many = ["01", "02", "03", "05", "06", "07", "08", "09", "10", "12", "13", "14", "15", "16", "17"].map((n) =>
    late(`2026-12-${n}`, "11:00", "13:30"),
  )
  const c = summarisePeriod(many)
  assert.equal(c.disciplinaryDays, 12) // 12 deducted days × 1 day (half late + half early)
  assert.equal(c.disciplinaryCapped, 5)
  assert.equal(c.overCap, true)
  const absent = summarisePeriod([day([], [], "2026-12-01"), day([], [], "2026-12-02")])
  assert.equal(absent.absenceDays, 2)
  assert.equal(absent.overCap, false)
  const good = summarisePeriod([day([dev("09:00"), dev("16:00")])])
  assert.equal(good.perfect, true)
})

test("owner 2026-12-23: confirmed job-card time after 16:00 is extra without a separate approval", () => {
  const jobOut: DayPunch = { minutes: t("17:15"), direction: "out", source: "job" }
  const d = day([dev("09:00"), jobOut]) // no "extra" note at all
  assert.equal(d.extraMinutes, 75)
  assert.equal(day([dev("09:00"), dev("17:15")]).extraMinutes, 0) // staying late on the device alone is not extra
})

test("owner 2026-12-23: a made-up late day still loses the perfect-attendance bonus", () => {
  const s = summarisePeriod([late("2026-12-01", "09:30", "17:05"), day([dev("09:00"), dev("16:00")], [], "2026-12-02")])
  assert.equal(s.days[0].outcome, "make_up")
  assert.equal(s.days[0].deductDays, 0)
  assert.equal(s.perfect, false)
})

test("a day that is not counted is shown but never an absence, and earns no bonus alone", () => {
  const before = computeDay({ day: "2026-12-01", punches: [], notes: [], holiday: null, today: "2026-12-30", nowMinutes: 600, counted: false })
  assert.equal(before.status, "not_counted")
  const s = summarisePeriod([before, { ...before, day: "2026-12-02" }])
  assert.equal(s.absenceDays, 0)
  assert.equal(s.present, 0)
  assert.equal(s.perfect, false)
  const scanned = computeDay({ day: "2026-12-01", punches: [dev("09:40")], notes: [], holiday: null, today: "2026-12-30", nowMinutes: 600, counted: false })
  assert.equal(scanned.status, "not_counted")
  assert.equal(scanned.inAt, t("09:40")) // the scan is still visible
})
