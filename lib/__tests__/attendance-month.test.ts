// Attendance part 2: the monthly salary close over the database (spec 2026-12-22 §5.5). Invented people and salaries.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { runAction } from "../attendance/actions"
import { monthRows } from "../attendance/months"
import { attendanceCeo } from "../attendance/access"
import { employeeLeave, monthCloseReady } from "../attendance/months"
import { salaryLine, salaryTotals, type SalariesPayload } from "../../components/attendance/view"

const END = new Date("2026-12-26T10:00:00Z") // the period 26 Nov → 25 Dec is over
const BEFORE = new Date("2026-12-24T12:00:00Z")
const scan = (id: number, emp: number, at: string) => ({ id, source: "device", device_id: 1, device_pin: String(emp), employee_id: emp, punched_at: at })
const seed = () =>
  new FakeDb({
    hr_employees: [
      { employee_id: 1, full_name: "Worker One", employee_number: "T-1", employment_status: "active", hire_date: "2025-01-01" },
      { employee_id: 4, full_name: "Worker Four", employee_number: "T-4", employment_status: "active", hire_date: "2026-12-16" },
      { employee_id: 9, full_name: "Worker Nine", employment_status: "terminated", hire_date: "2024-01-01", termination_date: "2026-12-10" },
      { employee_id: 12, full_name: "Worker Late Hire", employment_status: "active", hire_date: "2027-01-05" },
    ],
    attendance_profiles: [],
    attendance_devices: [{ id: 1, serial_no: "X", status: "active" }],
    attendance_punches: [
      // Worker One: 20, 22, 23, 24 Dec on time; 21 Dec missing (absent)
      ...["20", "22", "23", "24"].flatMap((d, i) => [scan(10 + i * 2, 1, `2026-12-${d}T07:00:00Z`), scan(11 + i * 2, 1, `2026-12-${d}T14:00:00Z`)]),
    ],
    attendance_day_notes: [],
    attendance_holidays: [],
    attendance_settings: [
      { key: "count_from", value: "2026-12-20" },
      { key: "perfect_bonus", value: "300" },
      { key: "period_end:2026-11", value: "2026-11-25" }, // December = 26/11 → 25/12 (closing days set)
      { key: "period_end:2026-12", value: "2026-12-25" },
    ],
    attendance_months: [],
    attendance_leave_opening: [],
    employee_compensation: [
      { compensation_id: 1, employee_id: 1, is_active: false, effective_date: "2025-01-01", base_salary: 5000 },
      {
        compensation_id: 2, employee_id: 1, is_active: true, effective_date: "2026-06-01", base_salary: "6000", housing_allowance: "500",
        social_insurance: "660", income_tax: "100", bank_name: "FAB", bank_account_number: "0012345678901234",
      },
      { compensation_id: 3, employee_id: 4, is_active: true, effective_date: "2026-12-16", base_salary: 4500 },
    ],
  })
const act = (db: FakeDb, body: any, now = END, ceo = true) => runAction(db, body, 7, "https://misrmotors.app", now, ceo)

test("every worker's draft: salary from HR, deductions from attendance, part-period pay, no salary = not paid", async () => {
  const db = seed()
  const board = (await monthRows(db, "2026-12", END))!
  // hired after the period (12): not listed; left during it (9): listed, no salary in HR → not paid
  assert.deepEqual(board.rows.map((r) => [r.employeeId, r.status]).sort((a, b) => Number(a[0]) - Number(b[0])), [[1, "draft"], [4, "draft"], [9, "no_salary"]])
  const one = board.rows.find((r) => r.employeeId === 1)!
  const amounts = Object.fromEntries(one.draft!.lines.map((l) => [l.key, l.amount]))
  assert.equal(amounts.basic, 6000) // the active row, not the old 5000
  assert.equal(amounts.allowances, 500)
  assert.equal(amounts.absence, -200) // 21 Dec
  assert.equal(amounts.bonus, 0)
  assert.equal(one.draft!.net, 6000 + 500 - 200 - 660 - 100)
  assert.equal(one.hasBank, true)
  const four = board.rows.find((r) => r.employeeId === 4)!
  assert.equal(four.draft!.lines[0].amount, 1500) // hired 16 Dec: 10 days of 4500
  assert.ok(four.draft!.flags.includes("part_period"))
  assert.equal(four.hasBank, false)
  assert.equal(four.draft!.lines.find((l) => l.key === "absence")!.days, 5) // 20–24 Dec, no scans
})

test("adjust with a reason, approve only after the period ends, frozen after approval, reopen with a reason", async () => {
  const db = seed()
  assert.equal((await act(db, { action: "month_adjust", employee_id: 1, month: "2026-12", amount: 50 })).ok, false) // no reason
  assert.deepEqual(await act(db, { action: "month_adjust", employee_id: 1, month: "2026-12", amount: 50, reason: "مواصلات" }), { ok: true })
  const early = await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }, BEFORE)
  assert.deepEqual(early, { ok: false, status: 409, error: "not_ended" })
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }), { ok: true })
  const stored = db.tables.attendance_months.find((r) => r.employee_id === 1)!
  assert.equal(stored.status, "approved")
  assert.equal(stored.net, 5590)
  assert.equal(stored.approved_by, 7)

  // a fix after approval does not change the approved month
  db.tables.attendance_punches.push(scan(90, 1, "2026-12-21T07:00:00Z"), scan(91, 1, "2026-12-21T14:00:00Z"))
  let one = (await monthRows(db, "2026-12", END))!.rows.find((r) => r.employeeId === 1)!
  assert.equal(one.status, "approved")
  assert.equal(one.draft!.net, 5590)
  assert.equal((await act(db, { action: "month_adjust", employee_id: 1, month: "2026-12", amount: 10, reason: "x" })).ok, false)

  assert.equal((await act(db, { action: "month_reopen", employee_id: 1, month: "2026-12" })).ok, false) // reason needed
  assert.deepEqual(await act(db, { action: "month_reopen", employee_id: 1, month: "2026-12", reason: "تصحيح بصمة ٢١" }), { ok: true })
  one = (await monthRows(db, "2026-12", END))!.rows.find((r) => r.employeeId === 1)!
  assert.equal(one.status, "draft")
  assert.equal(one.draft!.net, 5790 + 300) // the fix counts now: no absence, and a perfect month
  assert.equal(db.tables.attendance_months[0].reopen_reason, "تصحيح بصمة ٢١")
  assert.equal(db.tables.attendance_months.length, 1) // nothing deleted, one row per worker and month
})

test("approve all: everyone with a salary; people without one are skipped and say why", async () => {
  const db = seed()
  const r: any = await act(db, { action: "month_approve_all", month: "2026-12" })
  assert.equal(r.approved, 2)
  assert.deepEqual(r.skipped, [{ employeeId: 9, reason: "no_salary" }])
  const again: any = await act(db, { action: "month_approve_all", month: "2026-12" })
  assert.equal(again.approved, 0)
  assert.equal((await act(db, { action: "month_approve", employee_id: 1, month: "2026-13" })).ok, false)
})

// Owner 2026-12-23 (fix 1): "Approve all" leaves out anyone with missing scans still to fix, also past the 2 free ones
// (those count as late); they are approved one by one once the scans are fixed.
test("approve all skips a worker with unfixed missing scans; approving that worker alone still works", async () => {
  const db = seed()
  // Worker Four: in only, on 22, 23 and 24 Dec (3 missing "out" scans: 2 free, the 3rd counts as late)
  db.tables.attendance_punches.push(...["22", "23", "24"].map((d, i) => scan(60 + i, 4, `2026-12-${d}T07:00:00Z`)))
  const four = (await monthRows(db, "2026-12", END))!.rows.find((r) => r.employeeId === 4)!
  assert.ok(four.draft!.flags.includes("missing_scans"))
  const r: any = await act(db, { action: "month_approve_all", month: "2026-12" })
  assert.equal(r.approved, 1)
  assert.deepEqual(r.skipped, [{ employeeId: 4, reason: "missing_scans" }, { employeeId: 9, reason: "no_salary" }])
  assert.equal(db.tables.attendance_months.find((m) => m.employee_id === 4), undefined)
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 4, month: "2026-12" }), { ok: true })
})

test("approving and the bonus amount are for the CEO only; bonus amount and leave opening are checked", async () => {
  const before = process.env.AUTH_MODE
  process.env.AUTH_MODE = "on"
  const req = (roles: string) => new Request("https://x/api/hr/attendance", { headers: { "x-mm-roles": roles } })
  assert.equal(attendanceCeo(req("ceo")), true)
  assert.equal(attendanceCeo(req("admin")), false)
  assert.equal(attendanceCeo(req("accountant")), false)
  process.env.AUTH_MODE = before
  const db = seed()
  // the route passes attendanceCeo(request); admin can adjust but not approve, reopen or set the bonus
  for (const body of [
    { action: "month_approve", employee_id: 1, month: "2026-12" },
    { action: "month_approve_all", month: "2026-12" },
    { action: "month_reopen", employee_id: 1, month: "2026-12", reason: "x" },
    { action: "set_perfect_bonus", amount: 100 },
  ])
    assert.deepEqual(await act(db, body, END, false), { ok: false, status: 403, error: "ceo_only" })
  assert.deepEqual(await act(db, { action: "month_adjust", employee_id: 1, month: "2026-12", amount: 5, reason: "x" }, END, false), { ok: true })
  assert.equal(db.tables.attendance_months[0].status, "draft")
  assert.equal((await act(db, { action: "set_perfect_bonus", amount: -5 })).ok, false)
  assert.deepEqual(await act(db, { action: "set_perfect_bonus", amount: 250 }), { ok: true })
  assert.equal(db.tables.attendance_settings.find((s) => s.key === "perfect_bonus")!.value, "250")
  assert.equal((await act(db, { action: "set_leave_opening", employee_id: 1, year: 2027, days: 3.3 })).ok, false)
  assert.deepEqual(await act(db, { action: "set_leave_opening", employee_id: 1, year: 2027, days: 4.5, note: "من قبل النظام" }), { ok: true })
  assert.deepEqual(await act(db, { action: "set_leave_opening", employee_id: 1, year: 2027, days: 5 }), { ok: true })
  assert.deepEqual(db.tables.attendance_leave_opening.map((r) => [r.employee_id, r.year, r.days]), [[1, 2027, 5]])
})

test("holiday suggestions never overwrite the CEO's own; casual leave limits are enforced when added", async () => {
  const db = seed()
  db.tables.attendance_holidays.push({ day: "2027-01-07", name: "عيد الميلاد (إجازة الشركة)" })
  assert.equal((await act(db, { action: "add_suggested_holidays", year: 2027 })).ok, true)
  await act(db, { action: "add_suggested_holidays", year: 2027 })
  assert.equal(db.tables.attendance_holidays.length, 8)
  assert.equal(db.tables.attendance_holidays.find((h) => h.day === "2027-01-07")!.name, "عيد الميلاد (إجازة الشركة)")

  const casual = (day: string) => act(db, { action: "add_note", employee_id: 1, day, kind: "casual" })
  assert.deepEqual(await casual("2027-03-08"), { ok: true, saved: 1 })
  assert.deepEqual(await casual("2027-03-09"), { ok: true, saved: 1 })
  assert.deepEqual(await casual("2027-03-10"), { ok: false, status: 400, error: "casual_run" })
  db.tables.attendance_day_notes[1].cancelled_at = "2027-03-09T10:00:00Z" // a cancelled one does not count
  assert.deepEqual(await casual("2027-03-10"), { ok: true, saved: 1 })
})

test("the Salaries screen reads the real payload: lines grouped, totals in whole cents, approve only when finished", async () => {
  const db = seed()
  const board = (await monthRows(db, "2026-12", END))!
  const payload: SalariesPayload = { ...board, canApprove: true, advances: [], firstMonths: [] } // what GET ?view=salaries returns
  const one = salaryLine(payload.rows.find((r) => r.employeeId === 1)!)
  assert.deepEqual([one.pay, one.attendance, one.extra, one.bonus, one.fixed, one.adjust, one.net], [6500, -200, 0, 0, -760, 0, 5540])
  assert.equal(one.canApprove, true)
  assert.equal(salaryLine((await monthRows(db, "2026-12", BEFORE))!.rows.find((r) => r.employeeId === 1)!).canApprove, false)
  const nine = salaryLine(payload.rows.find((r) => r.employeeId === 9)!)
  assert.equal(nine.net, null)
  assert.equal(nine.canApprove, false)
  await act(db, { action: "month_approve", employee_id: 4, month: "2026-12" })
  const totals = salaryTotals((await monthRows(db, "2026-12", END))!.rows)
  assert.deepEqual(totals, { approvedCount: 1, approvedNet: 750, draftCount: 1, draftNet: 5540, noSalary: 1, noBank: 1 })
})

test("leave this year: by law from the hire date, plus what was carried in, minus annual and casual days taken", async () => {
  const db = seed()
  await act(db, { action: "set_leave_opening", employee_id: 1, year: 2026, days: 4 })
  await act(db, { action: "add_note", employee_id: 1, day: "2026-03-01", kind: "annual" })
  await act(db, { action: "add_note", employee_id: 1, day: "2026-03-02", kind: "casual" })
  const cancelled = await act(db, { action: "add_note", employee_id: 1, day: "2026-04-01", kind: "annual" })
  assert.equal(cancelled.ok, true)
  db.tables.attendance_day_notes[2].cancelled_at = "2026-04-01T08:00:00Z"
  const leave = await employeeLeave(db, { employeeId: 1, startDay: "2025-01-01", birthDay: null }, 2026)
  assert.deepEqual([leave.entitled, leave.opening, leave.annualUsed, leave.casualUsed, leave.left], [21, 4, 1, 1, 23])
  const fresh = await employeeLeave(db, { employeeId: 4, startDay: "2026-12-16", birthDay: null }, 2026)
  assert.equal(fresh.entitled, 0) // under 6 months
  assert.equal((await employeeLeave(db, { employeeId: 4, startDay: null, birthDay: null }, 2026)).left, null)
})

test("no early approval by the calendar, even when no day is counted yet; salaries say 'not switched on' without their table", async () => {
  const db = seed()
  db.tables.attendance_settings = db.tables.attendance_settings.filter((r) => r.key !== "count_from") // device not approved yet
  const row = (await monthRows(db, "2026-12", BEFORE))!.rows.find((r) => r.employeeId === 1)!
  assert.equal(row.draft!.flags.includes("not_ended"), false) // every day is "not counted"…
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }, BEFORE), { ok: false, status: 409, error: "not_ended" })
  const lastDay = new Date("2026-12-25T20:00:00Z") // 22:00 in Cairo on the 25th: still the period
  assert.equal((await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }, lastDay)).ok, false)
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }), { ok: true })

  assert.equal(await monthCloseReady(db), true)
  const missing = seed()
  missing.failOn["attendance_months:select"] = 'relation "attendance_months" does not exist'
  missing.failCode["attendance_months:select"] = "42P01"
  assert.equal(await monthCloseReady(missing), false)
})

// owner 2026-12-29: a salary month runs from the 1st to its last day; the CEO may close it early (the day before
// pay) and the next month then starts the day after. Full salary either way; only the attendance days change.
test("the salary month: 1st → last day; December closed on the 28th is approved on the 29th; January starts on the 29th", async () => {
  const db = seed()
  db.tables.attendance_settings = db.tables.attendance_settings.filter((r) => !String(r.key).startsWith("period_end:"))
  const dec = (await monthRows(db, "2026-12", END))!
  assert.deepEqual([dec.from, dec.to], ["2026-12-01", "2026-12-31"])

  const dec28 = new Date("2026-12-28T12:00:00Z")
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2026-12", day: "2026-12-28" }, dec28), { ok: true })
  assert.deepEqual(db.tables.attendance_settings.filter((r) => r.key === "period_end:2026-12").map((r) => [r.value, r.updated_by]), [["2026-12-28", 7]])
  const closed = (await monthRows(db, "2026-12", dec28))!
  assert.deepEqual([closed.from, closed.to], ["2026-12-01", "2026-12-28"])
  const jan = (await monthRows(db, "2027-01", dec28))!
  assert.deepEqual([jan.from, jan.to], ["2026-12-29", "2027-01-31"])
  // the full salary: 28 days is still the whole month for someone employed all of it
  const one = closed.rows.find((r) => r.employeeId === 1)!
  assert.equal(one.draft!.lines.find((l) => l.key === "basic")!.amount, 6000)
  assert.equal(one.draft!.flags.includes("part_period"), false)

  // approved once the 28th is over in Cairo (22:00 UTC on the 28th = midnight)
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }, dec28), { ok: false, status: 409, error: "not_ended" })
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }, new Date("2026-12-28T22:30:00Z")), { ok: true })
  // once a month is approved its closing day stays (and so does the next month's start)
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2026-12", day: "2026-12-31" }), { ok: false, status: 409, error: "approved" })
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2026-11", day: "2026-11-25" }), { ok: false, status: 409, error: "approved" })
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-01", day: "2027-01-27" }), { ok: true })
})

test("closing day: the CEO only, a real day of that same month; its last day = the usual close (the setting goes)", async () => {
  const db = seed()
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-02", day: "2027-02-26" }, END, false), { ok: false, status: 403, error: "ceo_only" })
  for (const day of ["2027-03-01", "2027-02-30", "26/02/2027", "", "2027-01-31"]) {
    assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-02", day }), { ok: false, status: 400, error: "day" }, day)
  }
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-13", day: "2027-13-01" }), { ok: false, status: 400, error: "month" })
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-02", day: "2027-02-26" }), { ok: true })
  assert.equal(db.tables.attendance_settings.find((r) => r.key === "period_end:2027-02")!.value, "2027-02-26")
  assert.deepEqual(await act(db, { action: "set_period_end", month: "2027-02", day: "2027-02-28" }), { ok: true })
  assert.equal(db.tables.attendance_settings.some((r) => r.key === "period_end:2027-02"), false)
})

// owner 2026-12-29: off days are picked on a calendar and saved together
test("several leave days in one save: one note per day; casual limits still apply, then nothing is saved", async () => {
  const db = seed()
  const notes = () => db.tables.attendance_day_notes.filter((n) => n.employee_id === 1).map((n) => [n.day, n.kind]).sort()
  assert.deepEqual(await act(db, { action: "add_note", employee_id: 1, days: ["2027-01-12", "2027-01-11", "2027-01-11"], kind: "annual", note: "سفر" }), { ok: true, saved: 2 })
  assert.deepEqual(notes(), [["2027-01-11", "annual"], ["2027-01-12", "annual"]])
  // three casual days in a row: refused as a whole (at most two in a row)
  assert.deepEqual(await act(db, { action: "add_note", employee_id: 1, days: ["2027-02-01", "2027-02-02", "2027-02-03"], kind: "casual" }), { ok: false, status: 400, error: "casual_run" })
  assert.deepEqual(await act(db, { action: "add_note", employee_id: 1, days: ["2027-02-01", "2027-02-03"], kind: "casual" }), { ok: true, saved: 2 })
  assert.equal(notes().length, 4)
  const tooMany = Array.from({ length: 63 }, (_, i) => new Date(Date.UTC(2027, 2, 1) + i * 86_400_000).toISOString().slice(0, 10))
  for (const days of [[], ["2027-02-30"], ["31/01/2027"], tooMany]) {
    assert.deepEqual(await act(db, { action: "add_note", employee_id: 1, days, kind: "annual" }), { ok: false, status: 400, error: "day" }, String(days.length))
  }
})

test("several holidays in one save, with one name; one day still works", async () => {
  const db = seed()
  assert.deepEqual(await act(db, { action: "add_holiday", days: ["2027-04-02", "2027-04-01"], name: "عيد الفطر" }), { ok: true, saved: 2 })
  assert.deepEqual(await act(db, { action: "add_holiday", day: "2027-04-03", name: "عيد الفطر" }), { ok: true, saved: 1 })
  assert.deepEqual(db.tables.attendance_holidays.map((h) => [h.day, h.name]).sort(), [["2027-04-01", "عيد الفطر"], ["2027-04-02", "عيد الفطر"], ["2027-04-03", "عيد الفطر"]])
  assert.deepEqual(await act(db, { action: "add_holiday", days: ["2027-04-04", "nope"], name: "x" }), { ok: false, status: 400, error: "day" })
  assert.equal(db.tables.attendance_holidays.length, 3)
})

// owner 2026-12-30: "add bonuses for all employees from one place"; both a fixed amount and a share of the salary,
// with a tick list; the CEO picks the month
const line = (r: any, key: string) => r.draft!.lines.find((l: any) => l.key === key)
test("bonus for everyone: a fixed amount to each except those left out; approved months keep their lines", async () => {
  const db = seed()
  const before = (await monthRows(db, "2026-12", END))!.rows.find((r) => r.employeeId === 1)!.draft!.net
  assert.deepEqual(await act(db, { action: "set_team_bonus", month: "2026-12", kind: "amount", value: 1000, reason: " Year end ", skip: [4] }), { ok: true, approved: 0 })
  let board = (await monthRows(db, "2026-12", END))!
  assert.deepEqual(board.teamBonus, { kind: "amount", value: 1000, reason: "Year end", skip: [4], amounts: {} })
  const one = board.rows.find((r) => r.employeeId === 1)!
  assert.deepEqual([line(one, "team_bonus").amount, line(one, "team_bonus").note], [1000, "Year end"])
  assert.equal(one.draft!.net, before + 1000)
  assert.equal(line(board.rows.find((r) => r.employeeId === 4), "team_bonus"), undefined) // unticked: no line
  assert.equal(board.rows.find((r) => r.employeeId === 9)!.status, "no_salary")
  assert.equal(((await monthRows(db, "2027-01", new Date("2027-02-02T10:00:00Z")))!.teamBonus), null) // that month only
  // approved: frozen; a later change does not touch it, and the answer says how many stay as they are
  assert.equal((await act(db, { action: "month_approve", month: "2026-12", employee_id: 1 })).ok, true)
  assert.deepEqual(await act(db, { action: "set_team_bonus", month: "2026-12", kind: "amount", value: 2000, reason: "Year end" }), { ok: true, approved: 1 })
  board = (await monthRows(db, "2026-12", END))!
  assert.equal(line(board.rows.find((r) => r.employeeId === 1), "team_bonus").amount, 1000)
  assert.equal(line(board.rows.find((r) => r.employeeId === 4), "team_bonus").amount, 2000) // ticked again
})

test("bonus for everyone: a share of each salary (basic + allowances, after part month); 0 removes it", async () => {
  const db = seed()
  assert.equal((await act(db, { action: "set_team_bonus", month: "2026-12", kind: "share", value: 10, reason: "Eid" })).ok, true)
  let board = (await monthRows(db, "2026-12", END))!
  assert.equal(line(board.rows.find((r) => r.employeeId === 1), "team_bonus").amount, 650) // 10% of 6000 + 500
  assert.equal(line(board.rows.find((r) => r.employeeId === 4), "team_bonus").amount, 150) // 10% of 4500 × 10/30
  assert.deepEqual(await act(db, { action: "set_team_bonus", month: "2026-12", kind: "share", value: 0 }), { ok: true, approved: 0 })
  assert.equal(db.tables.attendance_settings.some((s: any) => s.key === "team_bonus:2026-12"), false)
  board = (await monthRows(db, "2026-12", END))!
  assert.equal(board.teamBonus, null)
  assert.equal(line(board.rows.find((r) => r.employeeId === 1), "team_bonus"), undefined)
})

test("bonus for everyone: CEO only, and every field is checked", async () => {
  const db = seed()
  const ok = { action: "set_team_bonus", month: "2026-12", kind: "amount", value: 500, reason: "x" }
  assert.deepEqual(await act(db, ok, END, false), { ok: false, status: 403, error: "ceo_only" })
  for (const [change, error] of [
    [{ month: "2026-13" }, "month"],
    [{ kind: "percent" }, "kind"],
    [{ value: -1 }, "value"],
    [{ value: "abc" }, "value"],
    [{ value: 1_000_001 }, "value"],
    [{ kind: "share", value: 301 }, "value"],
    [{ reason: "  " }, "reason"],
    [{ skip: ["x"] }, "skip"],
    [{ amounts: { 1: 0 } }, "amounts"],
    [{ amounts: { 1: -5 } }, "amounts"],
    [{ amounts: { 1: "" } }, "amounts"],
    [{ amounts: { abc: 100 } }, "amounts"],
    [{ amounts: { 1: 1_000_001 } }, "amounts"],
    [{ kind: "share", value: 10, amounts: { 1: 301 } }, "amounts"],
    [{ amounts: [100] }, "amounts"],
  ] as const) assert.deepEqual(await act(db, { ...ok, ...change }), { ok: false, status: 400, error }, JSON.stringify(change))
  assert.equal(db.tables.attendance_settings.some((s: any) => s.key.startsWith("team_bonus:")), false) // nothing saved
  // the same person twice is kept once
  assert.equal((await act(db, { ...ok, skip: [4, 4] })).ok, true)
  assert.deepEqual((await monthRows(db, "2026-12", END))!.teamBonus!.skip, [4])
  db.tables.attendance_settings = db.tables.attendance_settings.filter((s: any) => !s.key.startsWith("team_bonus:"))
  // a broken stored value is ignored, not paid
  db.tables.attendance_settings.push({ key: "team_bonus:2026-12", value: '{"kind":"amount","value":"lots"}' })
  assert.equal((await monthRows(db, "2026-12", END))!.teamBonus, null)
})

// owner 2026-12-30: "all employees get a 5k bonus, except Atef he gets 6k and Magdy gets 4k"
test("bonus for everyone: a different amount (or share) for some people", async () => {
  const db = seed()
  assert.equal((await act(db, { action: "set_team_bonus", month: "2026-12", kind: "amount", value: 5000, reason: "Year end", amounts: { 1: 6000, 4: "4000" } })).ok, true)
  let board = (await monthRows(db, "2026-12", END))!
  assert.deepEqual(board.teamBonus!.amounts, { 1: 6000, 4: 4000 })
  assert.equal(line(board.rows.find((r) => r.employeeId === 1), "team_bonus").amount, 6000)
  assert.equal(line(board.rows.find((r) => r.employeeId === 4), "team_bonus").amount, 4000)
  // left out wins over an amount; a share uses each person's own percent
  assert.equal((await act(db, { action: "set_team_bonus", month: "2026-12", kind: "share", value: 10, reason: "Eid", skip: [4], amounts: { 1: 20, 4: 50 } })).ok, true)
  board = (await monthRows(db, "2026-12", END))!
  assert.equal(line(board.rows.find((r) => r.employeeId === 1), "team_bonus").amount, 1300) // 20% of 6500
  assert.equal(line(board.rows.find((r) => r.employeeId === 4), "team_bonus"), undefined)
  // what is stored on the live site today reads the same way
  db.tables.attendance_settings = db.tables.attendance_settings.filter((s: any) => !s.key.startsWith("team_bonus:"))
  db.tables.attendance_settings.push({ key: "team_bonus:2026-12", value: '{"kind":"amount","value":5000,"reason":"EOY BONUS","skip":[],"amounts":{"1":6000,"4":4000}}' })
  board = (await monthRows(db, "2026-12", END))!
  assert.deepEqual(board.rows.filter((r) => r.status === "draft").map((r) => [r.employeeId, line(r, "team_bonus").amount]).sort(), [[1, 6000], [4, 4000]])
  // a stored entry that is wrong makes the whole bonus unreadable rather than paid wrongly
  db.tables.attendance_settings[db.tables.attendance_settings.length - 1].value = '{"kind":"amount","value":5000,"reason":"x","amounts":{"1":-1}}'
  assert.equal((await monthRows(db, "2026-12", END))!.teamBonus, null)
})
