// HR › Attendance › Performance (spec 2026-12-27): the score, the money on the worker's paper, the loader, the CEO-only
// view and the printed paper. Invented names and salaries only: real staff details never go into the repo.
import test from "node:test"
import { effectiveRoleFor } from "../auth/role-nav"
import { useDb } from "./route-harness"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { loadRange } from "../attendance/board"
import type { DayResult } from "../attendance/rules"
import type { Draft, PayLine } from "../attendance/pay"
import { GRADE_AR, gradeOf, monthScore, paperMoney, type MonthScore } from "../attendance/performance"
import { performanceBoard } from "../attendance/performance-board"
import { performancePaperHtml } from "../attendance/paper-html"
import { attendancePct, calendarCells, countedSoFar, monthTotals, overtimeList, ranking, ringDash, sparkPath, teamAverage } from "../../components/attendance/performance-view"
import fs from "node:fs"
import path from "node:path"

test("loadRange reads more than 1000 scans (a read is capped at 1000 rows)", async () => {
  const punches: any[] = []
  let id = 1
  // 1,300 scans for one worker over the salary period 26 Nov → 25 Dec 2026
  for (let i = 0; punches.length < 1300; i++) {
    const day = new Date(Date.UTC(2026, 10, 26 + (i % 30))).toISOString().slice(0, 10)
    punches.push({ id: id++, source: "device", device_id: 1, device_pin: "1", employee_id: 1, punched_at: `${day}T0${7 + (i % 3)}:${String(i % 60).padStart(2, "0")}:00Z` })
  }
  const db = new FakeDb({ attendance_punches: punches, attendance_day_notes: [], attendance_holidays: [], attendance_settings: [] })
  db.maxRows = 1000
  const data = await loadRange(db, "2026-11-26", "2026-12-25")
  assert.equal(data.punches.get(1)?.length, 1300)
})

const blank = (day: string, status: DayResult["status"], extra: Partial<DayResult> = {}): DayResult => ({
  day, workday: !["off", "holiday"].includes(status), holiday: null, status, inAt: null, outAt: null, inSource: null, outSource: null,
  lateMinutes: 0, earlyMinutes: 0, lateBand: 0, earlyBand: 0, makeUp: false, permission: false, extraMinutes: 0, workedMinutes: 0, trip: null, ...extra,
})
const dayN = (n: number) => `2026-12-${String(n).padStart(2, "0")}`

test("score parts: attendance 50, on time 30, overtime 20", () => {
  const days: DayResult[] = [
    ...Array.from({ length: 20 }, (_, i) => blank(dayN(i + 1), "on_time", { inAt: 535 })),
    blank(dayN(21), "late", { lateMinutes: 35, lateBand: 0.5 }),
    blank(dayN(22), "late", { lateMinutes: 25, lateBand: 0.25 }),
    blank(dayN(23), "leave"),
    blank(dayN(24), "sick"),
    blank(dayN(25), "absent"),
    blank(dayN(26), "off"),
  ]
  const s = monthScore(days, 300, true)!
  assert.deepEqual(s.parts, { attendance: 48, onTime: 24, overtime: 10 }) // 22 of 23, 60 min late, 5 h
  assert.equal(s.score, 82)
  assert.equal(s.grade, "very_good")
  assert.deepEqual([s.counted, s.workdays, s.attended, s.excused, s.absent, s.lateDays, s.lateMinutes], [25, 25, 22, 2, 1, 2, 60])
  assert.equal(s.partial, false)
})

test("no counted day is no score (never 0 or 100)", () => {
  assert.equal(monthScore([blank(dayN(1), "not_counted"), blank(dayN(2), "future"), blank(dayN(3), "off")], 0, false), null)
  assert.equal(monthScore([], 0, true), null)
})

test("all leave keeps the full attendance part", () => {
  const s = monthScore([blank(dayN(1), "leave"), blank(dayN(2), "excused")], 0, true)!
  assert.equal(s.parts.attendance, 50)
  assert.equal(s.parts.onTime, 30)
})

test("caps: on time never below 0, overtime never above 20", () => {
  const s = monthScore([blank(dayN(1), "late", { lateMinutes: 900, lateBand: 0.5 })], 15 * 60, true)!
  assert.equal(s.parts.onTime, 0)
  assert.equal(s.parts.overtime, 20)
  const early = monthScore([blank(dayN(1), "late", { earlyMinutes: 40, earlyBand: 0.25 })], 0, true)!
  assert.equal(early.parts.onTime, 26) // leaving early costs the same as coming late
})

test("grade bands", () => {
  assert.deepEqual([90, 89, 75, 74, 60, 59].map(gradeOf), ["excellent", "very_good", "very_good", "good", "good", "attention"])
  assert.equal(GRADE_AR.attention, "يحتاج إلى تحسين")
})

test("partial: a period in progress, or fewer days counted than its working days", () => {
  const full = [blank(dayN(1), "on_time"), blank(dayN(2), "on_time")]
  assert.equal(monthScore(full, 0, false)!.partial, true)
  assert.equal(monthScore([blank(dayN(1), "not_counted"), blank(dayN(2), "on_time")], 0, true)!.partial, true)
  assert.equal(monthScore(full, 0, true)!.partial, false)
})

test("paper rows: the salary draft's lines grouped, adding up to the net", () => {
  const lines: PayLine[] = [
    { key: "basic", amount: 6000 },
    { key: "allowances", amount: 500 },
    { key: "absence", amount: -200, days: 1 },
    { key: "lateness", amount: -50.5 },
    { key: "extra_workday", amount: 120.25 },
    { key: "extra_dayoff", amount: 80 },
    { key: "bonus", amount: 0 },
    { key: "insurance", amount: -660 },
    { key: "tax", amount: -100 },
    { key: "other", amount: 0 },
    { key: "adjust", amount: 50 },
    { key: "advance", amount: -500 },
  ]
  const net = lines.reduce((s, l) => s + Math.round(l.amount * 100), 0) / 100
  const draft = { dayRate: 200, hourRate: 28.57, lines, net, flags: [], sickDays: 0, employedDays: 30, periodDays: 30 } as Draft
  const rows = paperMoney(draft)
  assert.deepEqual(rows.map((r) => r.key), ["basic", "allowances", "overtime", "attendance", "insurance_tax", "adjust", "advance", "net"])
  assert.equal(rows.find((r) => r.key === "overtime")!.amount, 200.25)
  assert.equal(rows.find((r) => r.key === "attendance")!.amount, -250.5)
  const body = rows.filter((r) => r.key !== "net").reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100
  assert.equal(body, net)
  assert.equal(rows[rows.length - 1].amount, net)
  // a zero basic still shows (someone paid nothing this month), zero extras do not
  assert.deepEqual(paperMoney({ ...draft, lines: [{ key: "basic", amount: 0 }], net: 0 }).map((r) => r.key), ["basic", "net"])
})

// ---- the loader (invented staff: Worker One, Worker Four, Worker Nine) ----
const END = new Date("2026-12-26T10:00:00Z") // the period 26 Nov → 25 Dec is over
const scan = (id: number, emp: number, at: string) => ({ id, source: "device", device_id: 1, device_pin: String(emp), employee_id: emp, punched_at: at })
const seed = () =>
  new FakeDb({
    hr_employees: [
      { employee_id: 1, full_name: "Worker One", employee_number: "T-1", employment_status: "active", hire_date: "2025-01-01", department_id: 3 },
      { employee_id: 4, full_name: "Worker Four", employee_number: "T-4", employment_status: "active", hire_date: "2026-12-16" },
      { employee_id: 9, full_name: "Worker Nine", employment_status: "terminated", hire_date: "2024-01-01", termination_date: "2026-12-10" },
      { employee_id: 12, full_name: "Worker Late Hire", employment_status: "active", hire_date: "2027-01-05" },
    ],
    departments: [{ department_id: 3, department_name: "Operations" }],
    attendance_profiles: [],
    attendance_devices: [{ id: 1, serial_no: "X", status: "active" }],
    attendance_punches: [
      // Worker One: 20, 22, 23, 24 Dec on time (09:00 → 16:00 Cairo); 21 Dec absent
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
    attendance_advances: [
      { id: 1, employee_id: 1, amount: 3000, installment: 500, first_month: "2026-12", given_on: "2026-12-01" },
      { id: 2, employee_id: 1, amount: 900, installment: 300, first_month: "2026-12", given_on: "2026-12-02", cancelled_at: "2026-12-03T10:00:00Z", cancel_reason: "خطأ" },
    ],
    employee_compensation: [
      { compensation_id: 2, employee_id: 1, is_active: true, effective_date: "2026-06-01", base_salary: "6000", housing_allowance: "500", social_insurance: "660", income_tax: "100" },
      { compensation_id: 3, employee_id: 4, is_active: true, effective_date: "2026-12-16", base_salary: 4500 },
    ],
  })

test("loader: six months, months before attendance started have no score, the chosen month's days and score", async () => {
  const board = (await performanceBoard(seed(), "2026-12", END))!
  assert.deepEqual(board.months, ["2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12"])
  assert.deepEqual([board.from, board.to, board.ended], ["2026-11-26", "2026-12-25", true])
  assert.deepEqual(board.people.map((p) => p.employeeId).sort((a, b) => a - b), [1, 4, 9]) // hired after the period: not listed
  const one = board.people.find((p) => p.employeeId === 1)!
  assert.equal(one.department, "Operations")
  assert.deepEqual(one.history.slice(0, 5).map((h) => h.score), [null, null, null, null, null])
  const s = one.history[5].score!
  assert.deepEqual(s.parts, { attendance: 40, onTime: 30, overtime: 0 }) // 4 of 5 days
  assert.equal(s.score, 70)
  assert.equal(s.partial, true) // counting started on 20 Dec
  assert.equal(one.days.length, 30)
  assert.equal(one.days.find((d) => d.day === "2026-12-22")!.inAt, 9 * 60)
  assert.equal(one.days.find((d) => d.day === "2026-12-21")!.status, "absent")
  // left on 10 Dec, before counting started: no score at all, never 0
  assert.equal(board.people.find((p) => p.employeeId === 9)!.history[5].score, null)
})

test("loader: money from the salary draft, no salary means no money, advance still owed", async () => {
  const board = (await performanceBoard(seed(), "2026-12", END))!
  const one = board.people.find((p) => p.employeeId === 1)!
  assert.equal(one.money!.net, 6000 + 500 - 200 - 660 - 100 - 500)
  assert.equal(one.money!.approved, false)
  assert.deepEqual(one.money!.rows.map((r) => [r.key, r.amount]), [["basic", 6000], ["allowances", 500], ["attendance", -200], ["insurance_tax", -760], ["advance", -500], ["net", 5040]])
  assert.equal(one.advanceLeft, 2500) // 3000 less this month's 500; the cancelled one is not owed
  assert.equal(board.people.find((p) => p.employeeId === 9)!.money, null)
  assert.ok(board.people.find((p) => p.employeeId === 4)!.money)
})

test("loader: a month that is not YYYY-MM is refused; a month with no attendance yet has no scores", async () => {
  assert.equal(await performanceBoard(seed(), "2026-13", END), null)
  assert.equal(await performanceBoard(seed(), "december", END), null)
  const early = (await performanceBoard(seed(), "2026-10", END))!
  assert.ok(early.people.every((p) => p.history.every((h) => h.score === null) && p.days.length === 0))
})

// ---- the CEO-only view and the printed paper ----
const LOGO = "data:image/png;base64,AAAA"
const pagesOf = (html: string) => html.split('<section class="pg"').length - 1
const call = async (route: "view" | "paper", qs: string, roles: string) => {
  const mod = route === "view" ? await import("../../app/api/hr/attendance/route") : await import("../../app/api/hr/attendance/paper/route")
  const url = route === "view" ? `http://test.local/api/hr/attendance${qs}` : `http://test.local/api/hr/attendance/paper${qs}`
  return mod.GET(new Request(url, { headers: { "x-mm-roles": roles } }))
}
const withLogo = async <T>(fn: () => Promise<T>) => {
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]))) as any
  try {
    return await fn()
  } finally {
    globalThis.fetch = realFetch
  }
}

test("route: only the CEO sees the performance view and the paper; admin gets 403", async () => {
  useDb(seed())
  assert.equal((await call("view", "?view=performance&month=2026-12", "admin")).status, 403)
  assert.equal((await call("paper", "?month=2026-12", "admin")).status, 403)
  assert.equal((await call("paper", "?month=2026-12", "accountant")).status, 403)
  const res = await call("view", "?view=performance&month=2026-12", "ceo")
  assert.equal(res.status, 200)
  const body: any = await res.json()
  assert.equal(body.ready, true)
  assert.deepEqual(body.months.length, 6)
  // the admin still has the other attendance views
  assert.equal((await call("view", "?view=period&month=2026-12", "admin")).status, 200)
})

test("route: the paper for one worker, all workers, a bad month and an unknown worker", async () => {
  useDb(seed())
  await withLogo(async () => {
    const one = await call("paper", "?month=2026-12&employee_id=1", "ceo")
    assert.equal(one.status, 200)
    assert.match(one.headers.get("content-type") || "", /text\/html/)
    assert.equal(one.headers.get("cache-control"), "no-store")
    const html = await one.text()
    assert.equal(pagesOf(html), 1)
    assert.ok(html.includes("Worker One"))
    assert.ok(!html.includes("Worker Four") && !html.includes("Worker Nine")) // only their own paper
    assert.ok(html.includes("data:image/png;base64,"))
    const all = await (await call("paper", "?month=2026-12", "ceo")).text()
    assert.equal(pagesOf(all), 3)
    assert.equal((await call("paper", "?month=2026-13", "ceo")).status, 400)
    assert.equal((await call("paper", "?month=2026-12&employee_id=77", "ceo")).status, 404)
    assert.equal((await call("paper", "?month=2026-12&employee_id=abc", "ceo")).status, 400)
  })
})

test("paper: formal Arabic A4 page with the score, the calendar, the draft money and the rules", async () => {
  const board = (await performanceBoard(seed(), "2026-12", END))!
  const html = performancePaperHtml({ board, employeeId: 1, logoDataUri: LOGO })
  assert.match(html, /<html lang="ar" dir="rtl">/)
  assert.match(html, /@page \{ size: A4; margin: 0; \}/)
  for (const w of ["تقرير الأداء الشهري · ديسمبر 2026", "الفترة من 26/11/2026 إلى 25/12/2026", "Operations", "جيد", "70", "الحضور", "الالتزام بالمواعيد",
    "سجل الحضور اليومي", "مواعيد الحضور", "درجة الأداء خلال 6 أشهر", "الراتب الأساسي", "6,000 ج.م", "− 760 ج.م", "صافي المبلغ", "5,040 ج.م",
    "المتبقي من السلفة", "2,500 ج.م", "مبدئي — لم تُعتمد رواتب الشهر بعد", "شهر غير مكتمل: تم احتساب 5 من", "طريقة حساب الدرجة", "توقيع الموظف", "اعتماد الإدارة"])
    assert.ok(html.includes(w), w)
  assert.ok(html.includes("غياب")) // 21 Dec
  assert.equal((html.match(/class="dot/g) || []).length, 4) // four arrivals
  // no rank or team average on a worker's paper
  assert.ok(!/ترتيب|متوسط الفريق|من أصل/.test(html))
})

test("paper: names are escaped; no salary means no money table; no attendance yet says so", async () => {
  const db = seed()
  db.tables.hr_employees[0].full_name = "A <b>&"
  const board = (await performanceBoard(db, "2026-12", END))!
  const html = performancePaperHtml({ board, employeeId: 1, logoDataUri: LOGO })
  assert.ok(html.includes("A &lt;b&gt;&amp;"))
  assert.ok(!html.includes("A <b>&"))
  const nine = performancePaperHtml({ board, employeeId: 9, logoDataUri: LOGO })
  assert.ok(!nine.includes("المستحقات المالية"))
  assert.ok(nine.includes("لا توجد بيانات حضور لهذا الشهر بعد."))
})

// ---- the screen's helpers ----
const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const sc = (score: number, extra: Partial<MonthScore> = {}): MonthScore => ({
  counted: 20, workdays: 20, attended: 20, excused: 0, absent: 0, missing: 0, lateDays: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0,
  parts: { attendance: 50, onTime: 30, overtime: 0 }, score, grade: gradeOf(score), partial: false, ...extra,
})
const who = (employeeId: number, name: string, scores: (number | null)[]) => ({ employeeId, name, history: scores.map((v, i) => ({ month: `2026-0${i + 1}`, score: v === null ? null : sc(v) })) })

test("screen helpers: ring, line with gaps, Saturday-first calendar", () => {
  assert.equal(ringDash(50, 200), "100.0 200")
  assert.equal(ringDash(null, 200), "0 200")
  assert.equal(sparkPath([0, 50, 100], 100, 40, 0, 100), "M0.0 40.0 L50.0 20.0 L100.0 0.0")
  assert.equal(sparkPath([10, null, 30, 40], 30, 10, 0, 40), "M0.0 7.5 M20.0 2.5 L30.0 0.0") // a month with no data breaks the line
  assert.equal(sparkPath([null, null], 30, 10), "")
  // 26 Nov 2026 is a Thursday: five empty cells (Saturday → Wednesday) before it
  const cells = calendarCells([{ day: "2026-11-26" }, { day: "2026-11-27" }])
  assert.deepEqual(cells.map((c) => c?.day ?? null), [null, null, null, null, null, "2026-11-26", "2026-11-27"])
})

test("screen helpers: team average and ranking skip months with no data", () => {
  const people = [who(1, "B", [80, null]), who(2, "A", [90, 70]), who(3, "C", [null, null])]
  assert.equal(teamAverage(people, 0), 85)
  assert.equal(teamAverage(people, 1), 70)
  assert.equal(teamAverage([who(3, "C", [null])], 0), null)
  assert.deepEqual(ranking(people, 0).map((p) => p.employeeId), [2, 1, 3]) // no score last
  assert.equal(attendancePct(sc(80, { counted: 25, excused: 2, attended: 22 })), 96)
  assert.equal(attendancePct(null), null)
  const totals = monthTotals([{ ...who(1, "B", [80]), history: [{ month: "2026-01", score: sc(80, { lateMinutes: 30, extraMinutes: 120, absent: 1 }) }] }, who(2, "A", [null])], 0)
  assert.deepEqual(totals, { lateMinutes: 30, extraMinutes: 120, absent: 1, attendancePct: 100, people: 1 })
})

test("panel: the Performance tab is shown only to the CEO", () => {
  const panel = fs.readFileSync(path.join(REPO, "components/attendance/attendance-panel.tsx"), "utf8")
  assert.match(panel, /export function AttendancePanel\(\{ ceo = false \}: \{ ceo\?: boolean \}\)/)
  assert.match(panel, /\{ceo && <TabsTrigger value="performance">/)
  const hr = fs.readFileSync(path.join(REPO, "components/modules/hr-management-module.tsx"), "utf8")
  assert.match(hr, /<AttendancePanel ceo=\{ceo\} \/>/)
  assert.doesNotMatch(hr, /ceo=\{userRole === "ceo"\}/)
})

test("panel: a CEO who is also admin sees the tab (the HR page opens as admin, so the role list decides)", () => {
  // both CEO accounts also hold admin, and admin comes first: the HR screen's role is admin
  assert.equal(effectiveRoleFor("hr-management", ["ceo", "admin"]), "admin")
  const dash = fs.readFileSync(path.join(REPO, "components/dashboard/dashboard.tsx"), "utf8")
  const uses = dash.match(/<HRManagementModule [^>]*\/>/g) ?? []
  assert.equal(uses.length, 2)
  for (const u of uses) assert.match(u, /ceo=\{roles\.includes\("ceo"\)\}/)
})

// ---- review fixes ----
test("on time counts only what the salary rules count: no grace minutes, no permission days, no absent days", () => {
  const days: DayResult[] = [
    blank(dayN(1), "on_time", { lateMinutes: 10 }), // 09:10, inside the 20-minute grace
    blank(dayN(2), "on_time", { lateMinutes: 120, permission: true }), // approved permission
    blank(dayN(3), "absent", { lateMinutes: 210, lateBand: 0.5 }), // after 12:00 is an absence, not lateness too
    blank(dayN(4), "late", { lateMinutes: 25, lateBand: 0.25 }),
    blank(dayN(5), "on_time", { earlyMinutes: 10 }), // left 15:50, inside the grace
    blank(dayN(6), "late", { earlyMinutes: 30, earlyBand: 0.25 }), // left 15:30
  ]
  const s = monthScore(days, 0, true)!
  assert.equal(s.lateMinutes, 25)
  assert.equal(s.earlyMinutes, 30)
  assert.equal(s.lateDays, 1)
  assert.equal(s.parts.onTime, Math.round(30 - 55 / 10))
})

test("paper: a day late only from leaving early says so; dots are orange only on late days", async () => {
  const db = seed()
  // Worker One on 23 Dec: 09:10 (inside the grace) and leaves 15:00
  db.tables.attendance_punches = db.tables.attendance_punches.filter((p: any) => !p.punched_at.startsWith("2026-12-23"))
  db.tables.attendance_punches.push(scan(90, 1, "2026-12-23T07:10:00Z"), scan(91, 1, "2026-12-23T13:00:00Z"))
  const board = (await performanceBoard(db, "2026-12", END))!
  const d23 = board.people.find((p) => p.employeeId === 1)!.days.find((d) => d.day === "2026-12-23")!
  assert.deepEqual([d23.status, d23.lateMinutes, d23.earlyMinutes], ["late", 0, 60]) // grace minutes are not lateness
  const html = performancePaperHtml({ board, employeeId: 1, logoDataUri: LOGO })
  assert.match(html, /<b>23<\/b><em>60د<\/em><\/div><span>انصراف مبكر<\/span>/)
  assert.ok(!html.includes("تأخير 0د"))
  assert.equal((html.match(/class="dot late"/g) || []).length, 0)
})

test("loader: someone who left before the chosen period is not listed or printed", async () => {
  const db = seed()
  db.tables.hr_employees.push({ employee_id: 15, full_name: "Worker Gone", employment_status: "terminated", hire_date: "2024-01-01", termination_date: "2026-09-10" })
  const board = (await performanceBoard(db, "2026-12", END))!
  assert.ok(!board.people.some((p) => p.employeeId === 15))
  // still listed for a month they worked in
  const sept = (await performanceBoard(db, "2026-09", END))!
  assert.ok(sept.people.some((p) => p.employeeId === 15))
})

test("loader: the advance still owed is as of the chosen month, after its installment", async () => {
  const db = seed()
  // an advance given in February 2027 is not owed on December's paper
  db.tables.attendance_advances.push({ id: 3, employee_id: 1, amount: 1000, installment: 100, first_month: "2027-03", given_on: "2027-02-10" })
  const board = (await performanceBoard(db, "2026-12", END))!
  assert.equal(board.people.find((p) => p.employeeId === 1)!.advanceLeft, 2500) // 3000 − December's 500
})

test("paper money: an unknown line still adds up to the net; amounts keep two decimals", () => {
  const lines = [{ key: "basic", amount: 1000 }, { key: "future_kind", amount: 28.8 }] as unknown as PayLine[]
  const rows = paperMoney({ lines, net: 1028.8 } as Draft)
  const body = rows.filter((r) => r.key !== "net").reduce((s, r) => s + Math.round(r.amount * 100), 0) / 100
  assert.equal(body, 1028.8)
})

test("loadRange: a scan added during a paged read is never listed twice", async () => {
  const punches: any[] = []
  for (let i = 0; i < 1500; i++) punches.push(scan(i + 1, 1, new Date(Date.UTC(2026, 11, 1, 6) + i * 60000).toISOString()))
  const db = new FakeDb({ attendance_punches: punches, attendance_day_notes: [], attendance_holidays: [], attendance_settings: [] })
  db.maxRows = 1000
  let reads = 0
  const from = db.from.bind(db)
  db.from = (table: string) => {
    // a back-dated manual scan arrives between the first and the second page
    if (table === "attendance_punches" && ++reads === 2) db.tables.attendance_punches.push(scan(5000, 1, "2026-11-27T07:00:00Z"))
    return from(table)
  }
  const data = await loadRange(db, "2026-11-26", "2026-12-25")
  const ids = data.punches.get(1)!.map((p) => p.id)
  assert.equal(new Set(ids).size, ids.length)
})

// ---- polish (owner OK 2026-12-28) ----
test("overtime list: biggest first, no salary shows no pay, one worker only, empty when nobody did any", () => {
  const ot = (employeeId: number, name: string, minutes: number, pay: number | null) => ({
    employeeId,
    name,
    history: [{ month: "2026-01", score: sc(80, { extraMinutes: minutes }) }],
    money: pay === null ? null : { rows: [{ key: "overtime", ar: "", en: "", amount: pay }], net: 0, approved: false },
  })
  const people = [ot(1, "Worker One", 60, 150), ot(2, "Worker Nine", 120, null), ot(3, "Worker Four", 0, 0)]
  const all = overtimeList(people as any, 0, null)
  assert.deepEqual(all.map((r) => [r.employeeId, r.minutes, r.pay, r.pct]), [[2, 120, null, 100], [1, 60, 150, 50]])
  assert.deepEqual(overtimeList(people as any, 0, 1).map((r) => [r.employeeId, r.pct]), [[1, 100]])
  assert.deepEqual(overtimeList(people as any, 0, 3), [])
})

test("partial month note: how many working days are counted of how many", () => {
  const p = (counted: number, workdays: number, partial: boolean) => ({ employeeId: 1, name: "x", history: [{ month: "2026-01", score: sc(80, { counted, workdays, partial }) }] })
  assert.deepEqual(countedSoFar([p(3, 26, true)] as any, 0), { counted: 3, workdays: 26 })
  assert.deepEqual(countedSoFar([p(3, 26, true), p(5, 26, true)] as any, 0), { counted: 5, workdays: 26 })
  assert.equal(countedSoFar([p(26, 26, false)] as any, 0), null)
  assert.equal(countedSoFar([{ employeeId: 1, name: "x", history: [{ month: "2026-01", score: null }] }] as any, 0), null)
  const screen = fs.readFileSync(path.join(REPO, "components/attendance/performance.tsx"), "utf8")
  assert.match(screen, /countedSoFar\(/)
  assert.match(screen, /overtimeList\(/)
})

test("loader: one worker's paper reads only that worker and gives the same numbers", async () => {
  const full = (await performanceBoard(seed(), "2026-12", END))!
  const db = seed()
  const board = (await performanceBoard(db, "2026-12", END, 1))!
  assert.deepEqual(board.people.map((p) => p.employeeId), [1])
  assert.deepEqual(board.people[0], full.people.find((p) => p.employeeId === 1))
  assert.deepEqual((await performanceBoard(seed(), "2026-12", END, 999))!.people, [])
})
