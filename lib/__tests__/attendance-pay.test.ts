// Attendance part 2: the monthly salary draft (spec 2026-12-22 §4 rules 8–11, §5.5). Invented salaries only.
import test from "node:test"
import assert from "node:assert/strict"
import { computeDay, summarisePeriod, type DayNote, type DayPunch } from "../attendance/rules"
import { draftPay, employedDaysIn, payRecordOf, type PayRecord } from "../attendance/pay"
import { annualEntitlement, casualRefusal, leaveBalance } from "../attendance/leave"
import { orthodoxEaster, suggestedHolidays } from "../attendance/holidays"

const t = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3))
const dev = (hhmm: string): DayPunch => ({ minutes: t(hhmm), direction: null, source: "device" })
const day = (d: string, punches: DayPunch[], notes: DayNote[] = [], today = "2026-12-30") =>
  computeDay({ day: d, punches, notes, holiday: null, today, nowMinutes: t("10:00") })
const PAY: PayRecord = { basic: 6000, allowances: 500, insurance: 660, tax: 100, otherDeductions: 0 }
const input = (days: ReturnType<typeof day>[], over: Partial<Parameters<typeof draftPay>[0]> = {}) => ({
  summary: summarisePeriod(days),
  pay: PAY,
  perfectBonus: 300,
  adjust: { amount: 0, reason: null },
  employedDays: 30,
  periodDays: 30,
  ...over,
})
const line = (d: ReturnType<typeof draftPay>, key: string) => d.lines.find((l) => l.key === key)!

test("day rate = basic ÷ 30, hourly = ÷ 7; absence, lateness after warnings, extra 135% / 200%, fixed deductions", () => {
  const days = [
    day("2026-12-01", []), // absent
    ...["2026-12-02", "2026-12-03", "2026-12-05"].map((d) => day(d, [dev("10:30"), dev("16:00")])), // 3 warnings
    day("2026-12-06", [dev("10:30"), dev("16:00")]), // half day
    day("2026-12-07", [dev("09:30"), dev("16:00")]), // quarter day
    day("2026-12-08", [dev("09:00"), { minutes: t("18:30"), direction: "out", source: "job" }]), // 150 min extra
    day("2026-12-11", [], [{ kind: "extra", minutes: 120 }]), // Friday, approved 2 h
  ]
  const d = draftPay(input(days, { adjust: { amount: 50, reason: "مواصلات" } }))
  assert.equal(d.dayRate, 200)
  assert.equal(d.hourRate, 28.57)
  assert.deepEqual(
    d.lines.map((l) => [l.key, l.amount]),
    [
      ["basic", 6000],
      ["allowances", 500],
      ["absence", -200],
      ["lateness", -150],
      ["extra_workday", 96.43],
      ["extra_dayoff", 114.29],
      ["bonus", 0], // an absence: no bonus
      ["insurance", -660],
      ["tax", -100],
      ["other", 0],
      ["adjust", 50],
    ],
  )
  assert.equal(line(d, "lateness").days, 0.75)
  assert.equal(line(d, "extra_workday").minutes, 150)
  assert.equal(line(d, "extra_dayoff").minutes, 120)
  assert.equal(line(d, "adjust").note, "مواصلات")
  assert.equal(d.net, 5650.72)
  assert.deepEqual(d.flags, [])
})

test("perfect month earns the bonus; a made-up late day does not", () => {
  const clean = [day("2026-12-01", [dev("09:00"), dev("16:00")]), day("2026-12-02", [dev("09:10"), dev("16:00")])]
  assert.equal(line(draftPay(input(clean)), "bonus").amount, 300)
  const madeUp = [day("2026-12-01", [dev("09:30"), dev("17:05")])]
  assert.equal(line(draftPay(input(madeUp)), "bonus").amount, 0)
})

test("hired or left during the period: basic and allowances for the days employed, flagged", () => {
  const d = draftPay(input([day("2026-12-20", [dev("09:00"), dev("16:00")])], { employedDays: 10, periodDays: 30 }))
  assert.equal(line(d, "basic").amount, 2000)
  assert.equal(line(d, "basic").days, 10)
  assert.equal(line(d, "allowances").amount, 166.67)
  assert.ok(d.flags.includes("part_period"))
  assert.equal(employedDaysIn("2026-11-26", "2026-12-25", "2026-12-16", null), 10)
  assert.equal(employedDaysIn("2026-11-26", "2026-12-25", null, "2026-11-30"), 5)
  assert.equal(employedDaysIn("2026-11-26", "2026-12-25", null, null), 30)
  assert.equal(employedDaysIn("2026-11-26", "2026-12-25", "2027-01-02", null), 0)
})

test("flags: days still to come, unfixed missing scans, sick days paid in full, above the 5-day cap", () => {
  const open = draftPay(input([day("2026-12-31", [], [], "2026-12-30")]))
  assert.ok(open.flags.includes("not_ended"))
  const missing = draftPay(input([day("2026-12-01", [dev("09:00")])]))
  assert.ok(missing.flags.includes("missing_scans"))
  const sick = draftPay(input([day("2026-12-01", [], [{ kind: "sick" }])]))
  assert.ok(sick.flags.includes("sick_days"))
  assert.equal(sick.sickDays, 1)
  assert.equal(line(sick, "absence").amount, 0)
  const absences = ["01", "02", "03", "05", "06", "07"].map((n) => day(`2026-12-${n}`, []))
  const cap = draftPay(input(absences))
  assert.ok(cap.flags.includes("over_cap"))
  assert.equal(line(cap, "absence").amount, -1200) // shown in full; the CEO decides (spec §10.2)
})

test("the lines always add up to the net, to the piaster", () => {
  for (const basic of [4321.17, 5000, 7777.77, 12345.67]) {
    const pay = { basic, allowances: 333.33, insurance: 412.19, tax: 57.01, otherDeductions: 9.99 }
    const days = [day("2026-12-01", []), day("2026-12-02", [dev("09:00"), { minutes: t("17:07"), direction: "out", source: "job" }])]
    const d = draftPay(input(days, { pay, adjust: { amount: -12.345, reason: "x" } }))
    const sum = d.lines.reduce((s, l) => s + Math.round(l.amount * 100), 0)
    assert.equal(Math.round(d.net * 100), sum, String(basic))
    for (const l of d.lines) assert.equal(Math.round(l.amount * 100) / 100, l.amount)
  }
})

test("the HR pay record: numbers may arrive as text; allowances are added up", () => {
  assert.deepEqual(
    payRecordOf({ base_salary: "6000.00", housing_allowance: "200", transportation_allowance: 150, meal_allowance: null, other_allowances: "50", social_insurance: "660", income_tax: null }),
    { basic: 6000, allowances: 400, insurance: 660, tax: 0, otherDeductions: 0 },
  )
})


test("annual leave by law: 15 from six months, 21 from the second year, 30 after ten years or age 50", () => {
  assert.equal(annualEntitlement(2027, null, null), null)
  assert.equal(annualEntitlement(2027, "2027-08-01", null), 0) // under six months by the year's end
  assert.equal(annualEntitlement(2027, "2027-03-01", null), 15)
  assert.equal(annualEntitlement(2027, "2025-06-01", "1990-01-01"), 21)
  assert.equal(annualEntitlement(2027, "2016-01-01", "1990-01-01"), 30)
  assert.equal(annualEntitlement(2027, "2024-01-01", "1977-05-05"), 30) // 50 during the year
  const b = leaveBalance(2027, "2024-01-01", "1990-01-01", 4, [
    { day: "2027-02-01", kind: "annual" },
    { day: "2027-02-02", kind: "annual" },
    { day: "2027-03-01", kind: "casual" },
    { day: "2026-12-01", kind: "annual" }, // last year
    { day: "2027-03-02", kind: "sick" },
  ])
  assert.deepEqual(b, { year: 2027, entitled: 21, opening: 4, annualUsed: 2, casualUsed: 1, left: 22 })
})

test("casual leave: at most 7 a year and 2 days in a row (a Friday in between does not break the run)", () => {
  assert.equal(casualRefusal("2027-03-10", []), null)
  assert.equal(casualRefusal("2027-03-10", ["2027-03-08", "2027-03-09"]), "casual_run")
  assert.equal(casualRefusal("2027-03-10", ["2027-03-09", "2027-03-11"]), "casual_run")
  assert.equal(casualRefusal("2027-03-10", ["2027-03-08"]), null)
  // Thu 11, Fri 12 off, Sat 13: Thu + Sat already → Sun 14 would be a third in a row
  assert.equal(casualRefusal("2027-03-14", ["2027-03-11", "2027-03-13"]), "casual_run")
  const seven = ["01-05", "02-02", "03-03", "04-04", "05-05", "06-06", "07-07"].map((d) => `2027-${d}`)
  assert.equal(casualRefusal("2027-09-01", seven), "casual_year")
  assert.equal(casualRefusal("2028-01-04", seven), null) // a new year
})

test("holiday suggestions: Egypt's fixed-date holidays and Sham El-Nessim; nothing moon-based is guessed", () => {
  assert.equal(orthodoxEaster(2026), "2026-04-12")
  assert.equal(orthodoxEaster(2027), "2027-05-02")
  const list = suggestedHolidays(2027)
  assert.deepEqual(list.map((h) => h.day), ["2027-01-07", "2027-01-25", "2027-04-25", "2027-05-01", "2027-05-03", "2027-06-30", "2027-07-23", "2027-10-06"])
  assert.equal(list.find((h) => h.day === "2027-05-03")!.name, "شم النسيم")
  assert.ok(!list.some((h) => /عيد الفطر|عيد الأضحى|المولد|الهجرية/.test(h.name)))
})
