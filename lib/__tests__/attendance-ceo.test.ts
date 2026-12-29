// Attendance, CEO side and the worker link (spec 2026-12-22 §5.2–5.4): who may see it, matching device numbers,
// links, fixes that never delete, and the day built from the device + the link + job cards.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { runAction } from "../attendance/actions"
import { checkPress, findLinkWorker, pressGate, savePress, todayPunches } from "../attendance/link"
import { employeePeriod, periodBoard, todayBoard, unmatchedPins, attendanceReady } from "../attendance/board"
import { clock24, dayChoices, dayFromDmy, dmyFromDay, lateLabel, monthLines, periodLine, problemsFirst, todayCounts, todayLine, type TodayLine } from "../../components/attendance/view"
import { attendanceAllowed } from "../attendance/access"
import { employeeLeave } from "../attendance/months"
import { hashSecret } from "../maintenance-photos"
import { workerMonth } from "../attendance/worker-month"
import fs from "node:fs"
import path from "node:path"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")

const NOW = new Date("2026-12-23T14:30:00Z") // 16:30 Cairo, Wednesday
const seed = () =>
  new FakeDb({
    hr_employees: [
      { employee_id: 1, full_name: "سامي عادل", employee_number: "EMP-T-1", employment_status: "active" },
      { employee_id: 4, full_name: "رامي سعيد", employee_number: "EMP-T-4", employment_status: "active" },
      { employee_id: 9, full_name: "Old", employment_status: "terminated" },
    ],
    attendance_devices: [{ id: 1, serial_no: "MB20ABC", status: "pending" }],
    attendance_profiles: [],
    attendance_punches: [
      { id: 1, source: "device", device_id: 1, device_pin: "1", employee_id: null, punched_at: "2026-12-23T07:05:00Z" },
    ],
    attendance_device_users: [{ id: 1, device_id: 1, device_pin: "1", name: "SAMI" }],
    attendance_day_notes: [],
    attendance_holidays: [],
    attendance_raw_requests: [],
    attendance_settings: [{ key: "count_from", value: "2026-11-26" }, { key: "period_end:2026-11", value: "2026-11-25" }, { key: "period_end:2026-12", value: "2026-12-25" }], // December = 26/11 → 25/12 (closing days set)
  })
const act = (db: FakeDb, body: any) => runAction(db, body, 7, "https://misrmotors.app", NOW)
const asRoles = (roles: string) => new Request("https://x/api/hr/attendance", { headers: { "x-mm-roles": roles } })

test("only CEO and admin: the accountant is refused even with logins off", () => {
  const before = process.env.AUTH_MODE
  process.env.AUTH_MODE = "on"
  assert.equal(attendanceAllowed(asRoles("ceo")), true)
  assert.equal(attendanceAllowed(asRoles("admin")), true)
  assert.equal(attendanceAllowed(asRoles("accountant")), false)
  assert.equal(attendanceAllowed(asRoles("")), false)
  process.env.AUTH_MODE = "off"
  assert.equal(attendanceAllowed(asRoles("accountant")), false)
  process.env.AUTH_MODE = before
})

test("approve the device; match a device number: earlier scans move to the employee", async () => {
  const db = seed()
  assert.deepEqual(await act(db, { action: "approve_device", device_id: 1, name: "المكتب" }), { ok: true })
  assert.equal(db.tables.attendance_devices[0].status, "active")
  assert.equal(db.tables.attendance_devices[0].approved_by, 7)
  assert.deepEqual((await unmatchedPins(db)).map((u) => [u.devicePin, u.deviceName, u.count]), [["1", "SAMI", 1]])
  assert.deepEqual(await act(db, { action: "save_profile", employee_id: 1, device_pin: "1", work_group: "field" }), { ok: true })
  assert.equal(db.tables.attendance_punches[0].employee_id, 1)
  assert.deepEqual(await unmatchedPins(db), [])
  const taken = await act(db, { action: "save_profile", employee_id: 4, device_pin: "1" })
  assert.equal(taken.ok, false)
  assert.equal((taken as any).error, "pin_taken")
  assert.equal((await act(db, { action: "save_profile", employee_id: 4, device_pin: "12a" })).ok, false)
})

test("link: made once, works, stops; a stopped or terminated link finds nobody", async () => {
  const db = seed()
  const made: any = await act(db, { action: "make_link", employee_id: 4 })
  assert.equal(made.ok, true)
  const secret = String(made.url).split("/a/")[1]
  assert.match(made.url, /^https:\/\/misrmotors\.app\/a\/[A-Za-z0-9_-]{32}$/)
  assert.equal(db.tables.attendance_profiles[0].link_secret_hash, hashSecret(secret))
  assert.deepEqual(await findLinkWorker(db, secret), { employeeId: 4, name: "رامي سعيد" })
  await act(db, { action: "stop_link", employee_id: 4 })
  assert.equal(await findLinkWorker(db, secret), null)
  assert.equal(await findLinkWorker(db, "short"), null)
  const again: any = await act(db, { action: "make_link", employee_id: 4 })
  assert.equal(await findLinkWorker(db, secret), null) // the old address is dead
  assert.ok(await findLinkWorker(db, String(again.url).split("/a/")[1]))
})

test("press: needs a button and a real location; double tap is one press; server time", async () => {
  assert.deepEqual(checkPress({ direction: "in", lat: "30.05", lng: "31.24", accuracy: "12" }), {
    ok: true,
    direction: "in",
    lat: 30.05,
    lng: 31.24,
    accuracy: 12,
  })
  assert.equal(checkPress({ direction: "in", lat: "", lng: "31", accuracy: "" }).ok, false)
  assert.equal(checkPress({ direction: "in", lat: "0", lng: "0", accuracy: "" }).ok, false)
  assert.equal(checkPress({ direction: "sideways", lat: "30", lng: "31", accuracy: "" }).ok, false)
  const db = seed()
  const press = checkPress({ direction: "out", lat: "30.05", lng: "31.24", accuracy: "8" })
  assert.ok(press.ok)
  if (!press.ok) return
  assert.deepEqual(await pressGate(db, 4, "out", NOW), { kind: "go" })
  assert.equal(await savePress(db, 4, press, { path: "attendance/4/x.jpg", type: "image/jpeg" }, NOW), "16:30")
  const row = db.tables.attendance_punches.find((p) => p.source === "link")
  assert.equal(row?.punched_at, NOW.toISOString())
  assert.equal(row?.lat, 30.05)
  assert.deepEqual(await pressGate(db, 4, "out", new Date(NOW.getTime() + 60000)), { kind: "repeat", time: "16:30" })
  assert.deepEqual(await pressGate(db, 4, "in", new Date(NOW.getTime() + 60000)), { kind: "go" })
  assert.deepEqual((await todayPunches(db, 4, NOW)).map((p) => [p.time, p.direction]), [["16:30", "out"]])
})

test("today board: device in + link out make one day; fixes add and cancel, never delete", async () => {
  const db = seed()
  await act(db, { action: "save_profile", employee_id: 1, device_pin: "1" })
  db.tables.attendance_punches.push({ id: 50, source: "link", employee_id: 1, punched_at: "2026-12-23T14:10:00Z", direction: "out", lat: 30, lng: 31, photo_path: "p" })
  const board = await todayBoard(db, NOW)
  assert.equal(board.day, "2026-12-23")
  const ali = board.rows.find((r) => r.employeeId === 1)!
  assert.equal(ali.day.status, "on_time")
  assert.equal(ali.day.inSource, "device")
  assert.equal(ali.day.outSource, "link")
  assert.equal(ali.punches[1].hasPhoto, true)
  assert.equal(board.rows.some((r) => r.employeeId === 9), false) // terminated not shown
  assert.equal(board.rows.find((r) => r.employeeId === 4)!.day.status, "absent")

  assert.equal((await act(db, { action: "add_punch", employee_id: 4, day: "2026-12-23", time: "09:10", direction: "in" })).ok, false) // reason required
  assert.deepEqual(await act(db, { action: "add_punch", employee_id: 4, day: "2026-12-23", time: "09:10", direction: "in", reason: "نسي البصمة" }), { ok: true })
  assert.equal((await act(db, { action: "add_punch", employee_id: 4, day: "2026-12-24", time: "09:10", direction: "in", reason: "x" })).ok, false) // future
  assert.deepEqual(await act(db, { action: "cancel_punch", punch_id: 50, reason: "خطأ" }), { ok: true })
  assert.equal(db.tables.attendance_punches.length, 3) // nothing deleted
  assert.equal((await act(db, { action: "cancel_punch", punch_id: 50, reason: "again" })).ok, false)
  const after = await todayBoard(db, NOW)
  // today, arrived and no leave yet: "open" (it becomes "missing" only after the day)
  assert.equal(after.rows.find((r) => r.employeeId === 1)!.day.status, "open")
  assert.equal(after.rows.find((r) => r.employeeId === 4)!.day.inSource, "manual")
})

test("employee period: notes, holidays and confirmed job cards count; unconfirmed job cards do not", async () => {
  const db = seed()
  db.tables.job_order_visits = [
    { id: 5, visit_date: "2026-12-22", arrived_at: "09:00:00", finished_at: "18:00:00", confirmed_by: 3 },
    { id: 6, visit_date: "2026-12-21", arrived_at: "09:00:00", finished_at: "16:00:00", confirmed_by: null },
  ]
  db.tables.job_order_visit_workers = [
    { id: 1, visit_id: 5, employee_id: 4 },
    { id: 2, visit_id: 6, employee_id: 4 },
  ]
  await act(db, { action: "add_note", employee_id: 4, day: "2026-12-20", kind: "sick", note: "تقرير طبي" })
  await act(db, { action: "add_holiday", day: "2026-12-19", name: "إجازة" })
  assert.equal((await act(db, { action: "add_note", employee_id: 4, day: "2026-12-20", kind: "extra" })).ok, false) // extra needs minutes
  const p = await employeePeriod(db, 4, "2026-12", NOW)
  assert.ok(p)
  const day = (d: string) => p!.summary.days.find((x) => x.day === d)!
  assert.equal(day("2026-12-22").status, "on_time")
  assert.equal(day("2026-12-22").extraMinutes, 120)
  assert.equal(day("2026-12-21").status, "absent")
  assert.equal(day("2026-12-20").status, "sick")
  assert.equal(day("2026-12-19").status, "holiday")
  assert.equal(day("2026-12-25").status, "future")
  assert.equal(await employeePeriod(db, 9, "2026-12", NOW), null)
})

test("tables not applied: not ready, and the link finds nobody", async () => {
  const db = new FakeDb({})
  db.failOn["attendance_profiles:select"] = "relation does not exist"
  db.failCode["attendance_profiles:select"] = "42P01"
  assert.equal(await attendanceReady(db), false)
  assert.equal(await findLinkWorker(db, "A".repeat(32)), null)
})

test("a worker with a link only: no device number, field", async () => {
  const db = seed()
  assert.deepEqual(await act(db, { action: "save_profile", employee_id: 4, device_pin: null, work_group: "field" }), { ok: true })
  assert.deepEqual(await act(db, { action: "save_profile", employee_id: 1, device_pin: "", work_group: "field" }), { ok: true })
  assert.deepEqual(
    db.tables.attendance_profiles.map((p) => [p.employee_id, p.device_pin, p.work_group]),
    [[4, null, "field"], [1, null, "field"]],
  )
  assert.equal(db.tables.attendance_punches[0].employee_id, null) // nothing matched by a missing number
})

test("the CEO tab reads what the routes return: today, month totals, one employee's month", async () => {
  const db = seed()
  await act(db, { action: "save_profile", employee_id: 1, device_pin: "1" })
  db.tables.attendance_punches.push({ id: 60, source: "link", employee_id: 4, punched_at: "2026-12-23T07:40:00Z", direction: "in", lat: 30, lng: 31, photo_path: "p" })
  const today = (await todayBoard(db, NOW)).rows.map(todayLine)
  const sami = today.find((r) => r.employeeId === 1)!
  assert.equal(sami.status, "open")
  assert.equal(sami.inPunch?.time, "09:05")
  assert.equal(sami.inPunch?.source, "device")
  assert.equal(sami.outPunch, null)
  const rami = today.find((r) => r.employeeId === 4)!
  assert.equal(rami.lateNow, 40) // 09:40 and still at work: shown as late now
  assert.equal(rami.lateMin, 40)
  assert.equal(rami.inPunch?.hasPhoto, true)

  const period = await periodBoard(db, "2026-12", NOW)
  const lines = period!.rows.map(periodLine)
  assert.deepEqual(Object.keys(lines[0]).sort(), ["absent", "deductDays", "employeeId", "extraMinutes", "late", "leaveSick", "makeUps", "missing", "name", "overCap", "perfect", "present", "warnings"])
  for (const l of lines) for (const v of Object.values(l)) assert.notEqual(v, undefined)

  const one = await employeePeriod(db, 1, "2026-12", NOW)
  const leave = await employeeLeave(db, one!.employee, 2026) // the route adds it and canDecide: GET ?view=employee
  const days = monthLines({ ...one!, leave, canDecide: true })
  assert.equal(leave.year, 2026)
  assert.equal(days.length, 30) // 26 Nov → 25 Dec
  assert.equal(days.find((d) => d.day === "2026-12-23")!.scans[0].time, "09:05")
  assert.equal(days.find((d) => d.day === "2026-12-18")!.status, "off") // Friday
})

test("counting starts the day the device is approved: no absences before it, nor before hiring or after leaving", async () => {
  const db = seed()
  db.tables.attendance_settings = []
  db.tables.hr_employees[1].hire_date = "2026-12-24"
  Object.assign(db.tables.hr_employees[2], { termination_date: "2026-12-10" })
  const none = await periodBoard(db, "2026-12", NOW)
  assert.ok(none!.rows.every((r) => r.summary.absent === 0 && !r.summary.perfect)) // nothing set up: nothing counts
  assert.ok(none!.rows.some((r) => r.employeeId === 9)) // left during the period: still listed for the days worked

  await act(db, { action: "approve_device", device_id: 1 })
  assert.deepEqual(db.tables.attendance_settings.map((r) => [r.key, r.value, r.updated_by]), [["count_from", "2026-12-23", 7]])
  await act(db, { action: "approve_device", device_id: 1 }) // a second approval does not move the start
  assert.equal(db.tables.attendance_settings.length, 1)
  await act(db, { action: "save_profile", employee_id: 1, device_pin: "1" })
  const one = await employeePeriod(db, 1, "2026-12", NOW)
  assert.equal(one!.summary.absenceDays, 0)
  assert.ok(one!.summary.days.filter((d) => d.day < "2026-12-23").every((d) => d.status === "not_counted"))
  assert.equal(one!.summary.days.find((d) => d.day === "2026-12-23")!.status, "open")
  const rami = await employeePeriod(db, 4, "2026-12", NOW)
  assert.equal(rami!.summary.days.find((d) => d.day === "2026-12-23")!.status, "not_counted") // hired on the 24th

  assert.equal((await act(db, { action: "set_count_from", day: "2027-01-01" })).ok, false) // not in the future
  assert.deepEqual(await act(db, { action: "set_count_from", day: "2026-11-26" }), { ok: true })
  const left = await employeePeriod(db, 9, "2026-12", NOW)
  assert.ok(left!.summary.absenceDays > 0) // worked days before leaving count
  assert.ok(left!.summary.days.filter((d) => d.day > "2026-12-10").every((d) => d.status === "not_counted"))
})

// Owner 2026-12-23 (fix 3): the chip says how late or how early, not one shared "Late / left early".
test("late chip words: minutes late, minutes early, or both; nothing within the grace", () => {
  const d = (lateMinutes: number, lateBand: number, earlyMinutes: number, earlyBand: number) => ({ lateMinutes, lateBand, earlyMinutes, earlyBand })
  assert.deepEqual(lateLabel(d(35, 0.25, 0, 0)), ["Late 35 min", "تأخير 35 دقيقة"])
  assert.deepEqual(lateLabel(d(10, 0, 20, 0.25)), ["Left 20 min early", "انصراف قبل 20 دقيقة"]) // 9:10 is within the grace
  assert.deepEqual(lateLabel(d(70, 0.5, 45, 0.25)), ["Late 70 min, left 45 min early", "تأخير 70 دقيقة، انصراف قبل 45 دقيقة"])
  assert.equal(lateLabel(d(10, 0, 0, 0)), null)
})

// Owner 2026-12-23 (addition 11): a count line on top of Today, and the problems listed first.
test("today: counts and problems first", () => {
  const line = (employeeId: number, status: string, lateMin: number | null = null) =>
    ({ employeeId, name: `W${employeeId}`, workGroup: "office", status, lateNow: null, lateMin, label: null, inPunch: null, outPunch: null }) as TodayLine
  const lines = [line(1, "open"), line(2, "waiting"), line(3, "open", 40), line(4, "leave"), line(5, "absent"), line(6, "missing_out"), line(7, "sick"), line(8, "on_time"), line(9, "late", 30), line(10, "off")]
  assert.deepEqual(todayCounts(lines), { cameIn: 5, late: 2, notIn: 1, absent: 1, onLeave: 2 })
  assert.deepEqual(problemsFirst(lines).map((l) => l.employeeId), [5, 6, 3, 9, 2, 1, 4, 7, 8, 10])
})

// Owner 2026-12-23 (fix 4): "Fix a day" and the setup dates read day/month/year and a 24-hour time, whatever the
// phone's or browser's own settings.
test("fix a day: the period's days as day/month, newest first, none after today; 24-hour times; day/month/year dates", () => {
  const days = dayChoices("2026-11-26", "2026-12-25", "2026-12-23")
  assert.equal(days.length, 28) // 26 Nov → 23 Dec
  assert.deepEqual(days[0], { day: "2026-12-23", en: "Wed 23/12", ar: "الأربعاء 23/12" })
  assert.deepEqual(days.at(-1), { day: "2026-11-26", en: "Thu 26/11", ar: "الخميس 26/11" })
  assert.equal(dayChoices("2026-11-26", "2026-12-25", "2027-01-10").length, 30) // a closed period: every day

  for (const [typed, clock] of [["9:05", "09:05"], ["09:05", "09:05"], ["17:30", "17:30"], ["0:00", "00:00"], ["9.05", "09:05"], [" 16:00 ", "16:00"]] as const)
    assert.equal(clock24(typed), clock, typed)
  for (const bad of ["", "9", "25:00", "9:60", "9:5", "9:05 PM", "abc"]) assert.equal(clock24(bad), null, bad)

  assert.equal(dayFromDmy("26/12/2026"), "2026-12-26")
  assert.equal(dayFromDmy("1/1/2027"), "2027-01-01")
  for (const bad of ["31/02/2026", "2026-12-26", "26/13/2026", "", "26/12/26"]) assert.equal(dayFromDmy(bad), null, bad)
  assert.equal(dmyFromDay("2026-12-26"), "26/12/2026")
  assert.equal(dmyFromDay(""), "")
})

// Owner 2026-12-23 (addition 12): the worker's own page shows their month so far, with no money in it.
test("worker page: the month so far from finished days, no money", async () => {
  const db = seed()
  db.tables.attendance_settings[0].value = "2026-12-21"
  const scan = (id: number, at: string, direction: string) => db.tables.attendance_punches.push({ id, source: "link", employee_id: 4, punched_at: at, direction })
  scan(70, "2026-12-21T07:40:00Z", "in") // Mon 09:40: late
  scan(71, "2026-12-21T14:05:00Z", "out")
  scan(72, "2026-12-22T06:58:00Z", "in") // Tue: no leaving scan
  scan(73, "2026-12-23T07:50:00Z", "in") // today 09:50, still at work: not counted yet
  const m = await workerMonth(db, 4, NOW)
  assert.deepEqual(m, { from: "2026-11-26", to: "2026-12-25", late: 1, absent: 0, missing: 1, warningsLeft: 2, makeUpsLeft: 5 })
  assert.equal(await workerMonth(db, 99, NOW), null)
  const page = fs.readFileSync(path.join(REPO, "components/attendance/check-in-screen.tsx"), "utf8")
  assert.match(page, /\/images\/image\.png/) // the company logo
  assert.match(page, /الإنذارات المتبقية/)
  assert.doesNotMatch(page, /جنيه|راتب/) // no money on the worker's page
})

test("setup: the count-from date and the bonus follow the saved values after a reload (e.g. set by approving the device)", () => {
  const src = fs.readFileSync(path.join(REPO, "components/attendance/attendance-panel.tsx"), "utf8")
  const setup = src.slice(src.indexOf("function Setup("), src.indexOf("return (", src.indexOf("function Setup(")))
  assert.match(setup, /useEffect\(\(\) => setCountFrom\(dmyFromDay\(data\.countFrom \?\? ""\)\), \[data\.countFrom\]\)/)
  assert.match(setup, /useEffect\(\(\) => setBonus\(String\(data\.perfectBonus \|\| ""\)\), \[data\.perfectBonus\]\)/)
})

test("worker page: the camera can be flipped (front or back) and a photo can only come from the live camera, never an upload", () => {
  const page = fs.readFileSync(path.join(REPO, "components/attendance/check-in-screen.tsx"), "utf8")
  assert.match(page, /facingMode: \{ ideal: side \}/) // the chosen side, front ("user") or back ("environment")
  assert.doesNotMatch(page, /facingMode: "user"/) // no longer fixed to the selfie camera
  assert.match(page, /"user" \? "environment" : "user"/) // the flip button switches sides
  assert.match(page, /قلب الكاميرا/)
  assert.match(page, /scaleX\(-1\)" \} : undefined/) // only the front camera preview is mirrored
  assert.doesNotMatch(page, /type="file"|<input|FileReader|showOpenFilePicker/) // no way to pick an old photo
})
