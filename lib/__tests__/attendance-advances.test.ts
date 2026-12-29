// Salary advances (سلف) paid back in monthly installments from the salary (owner 2026-12-23, addition 10). Separate
// from the job-order cash advances. CEO only; never deleted, stopped with a reason. Invented people and salaries.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { runAction } from "../attendance/actions"
import { monthRows } from "../attendance/months"
import { draftPay } from "../attendance/pay"
import { advanceDue, advancesView, ADVANCE_ACTIONS } from "../attendance/advances"
import { summarisePeriod } from "../attendance/rules"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const END = new Date("2026-12-26T10:00:00Z") // the December period is over
const JAN_END = new Date("2027-01-26T10:00:00Z")
const scan = (id: number, emp: number, at: string) => ({ id, source: "device", device_id: 1, device_pin: String(emp), employee_id: emp, punched_at: at })
const seed = () =>
  new FakeDb({
    hr_employees: [{ employee_id: 1, full_name: "Worker One", employee_number: "T-1", employment_status: "active", hire_date: "2025-01-01" }],
    attendance_profiles: [],
    attendance_devices: [{ id: 1, serial_no: "X", status: "active" }],
    attendance_punches: [scan(10, 1, "2026-12-24T07:00:00Z"), scan(11, 1, "2026-12-24T14:00:00Z")],
    attendance_day_notes: [],
    attendance_holidays: [],
    attendance_settings: [{ key: "count_from", value: "2026-12-24" }, { key: "period_end:2026-11", value: "2026-11-25" }, { key: "period_end:2026-12", value: "2026-12-25" }, { key: "period_end:2027-01", value: "2027-01-25" }], // the old 26 → 25 months (closing days set)
    attendance_months: [],
    attendance_leave_opening: [],
    attendance_advances: [],
    employee_compensation: [{ compensation_id: 1, employee_id: 1, is_active: true, effective_date: "2025-01-01", base_salary: 60000, bank_account_number: "0012" }],
  })
const act = (db: FakeDb, body: any, now = END, ceo = true) => runAction(db, body, 7, "https://misrmotors.app", now, ceo)
const lineOf = (row: any, key: string) => row.draft.lines.find((l: any) => l.key === key)

test("the SQL file: one new table, written not applied, nothing deleted or changed", () => {
  const sql = fs.readFileSync(path.join(REPO, "scripts/sql/2026-12-23-attendance-advances.sql"), "utf8")
  assert.match(sql, /^-- APPLIED 2026-12-23 \(owner approved\)\. /)
  assert.match(sql, /create table if not exists public\.attendance_advances/)
  assert.match(sql, /amount numeric\(12,2\) not null check \(amount > 0\)/)
  assert.match(sql, /check \(installment > 0 and installment <= amount\)/)
  assert.match(sql, /first_month varchar\(7\) not null/)
  assert.match(sql, /cancel_reason text/)
  assert.match(sql, /alter table public\.attendance_advances enable row level security/)
  const code = sql.replace(/--.*$/gm, "")
  assert.doesNotMatch(code, /\b(drop|delete|truncate|update|alter table public\.(?!attendance_advances))\b/i)
})

test("what is due this month: the installment, the smaller last one, nothing once paid, stopped or not started", () => {
  const a = { id: 1, amount: 2500, installment: 1000, firstMonth: "2026-12", cancelledAt: null }
  assert.deepEqual(advanceDue([a], new Map(), "2026-12"), [{ id: 1, due: 1000 }])
  assert.deepEqual(advanceDue([a], new Map([[1, 2000]]), "2027-02"), [{ id: 1, due: 500 }])
  assert.deepEqual(advanceDue([a], new Map([[1, 2500]]), "2027-03"), [])
  assert.deepEqual(advanceDue([a], new Map(), "2026-11"), [], "before its first month")
  assert.deepEqual(advanceDue([{ ...a, cancelledAt: "2026-12-20T10:00:00Z" }], new Map(), "2026-12"), [])
})

test("the draft takes the installments last, never below a net of 0", () => {
  const summary = summarisePeriod([])
  const base = { summary, pay: { basic: 3000, allowances: 0, insurance: 0, tax: 0, otherDeductions: 0 }, perfectBonus: 0, adjust: { amount: 0, reason: null }, employedDays: 30, periodDays: 30 }
  assert.equal(draftPay(base).lines.some((l) => l.key === "advance"), false, "no advance: no line")
  const two = draftPay({ ...base, advances: [{ id: 1, due: 1000 }, { id: 2, due: 500 }] })
  assert.deepEqual(two.lines.at(-1), { key: "advance", amount: -1500, parts: [{ id: 1, amount: 1000 }, { id: 2, amount: 500 }] })
  assert.equal(two.net, 1500)
  const short = draftPay({ ...base, adjust: { amount: -2200, reason: "x" }, advances: [{ id: 1, due: 1000 }, { id: 2, due: 500 }] })
  assert.deepEqual(short.lines.at(-1), { key: "advance", amount: -800, parts: [{ id: 1, amount: 800 }, { id: 2, amount: 0 }] })
  assert.equal(short.net, 0)
  assert.ok(short.flags.includes("advance_capped"))
  assert.ok(!two.flags.includes("advance_capped"))
  // owner's choice (b): above 10% of the wage (basic + allowances) is a warning only, never a cut
  assert.ok(two.flags.includes("advance_over_law"))
  assert.equal(two.net, 1500, "the warning changes nothing")
  const wage = { ...base, pay: { ...base.pay, basic: 2500, allowances: 500 } }
  assert.ok(!draftPay({ ...wage, advances: [{ id: 1, due: 300 }] }).flags.includes("advance_over_law"), "exactly 10% is fine")
  assert.ok(draftPay({ ...wage, advances: [{ id: 1, due: 300.01 }] }).flags.includes("advance_over_law"))
  assert.ok(!draftPay(base).flags.includes("advance_over_law"))
})

test("CEO gives an advance; each month takes the installment; approved months count as paid; stopping keeps what was taken", async () => {
  const db = seed()
  const give = { action: "advance_add", employee_id: 1, amount: 3000, installment: 1000, first_month: "2026-12", given_on: "2026-12-20", note: "ظرف عائلي" }
  assert.deepEqual(await act(db, give, END, false), { ok: false, status: 403, error: "ceo_only" })
  assert.equal((await act(db, { ...give, installment: 4000 })).ok, false)
  assert.equal((await act(db, { ...give, amount: 0 })).ok, false)
  assert.equal((await act(db, { ...give, first_month: "2026-13" })).ok, false)
  assert.equal((await act(db, { ...give, given_on: "20/12/2026" })).ok, false)
  assert.equal((await act(db, { ...give, given_on: "2026-02-30" })).ok, false)
  assert.equal((await act(db, { ...give, employee_id: 99 })).ok, false)
  assert.equal((await act(db, give)).ok, true)
  const stored = db.tables.attendance_advances[0]
  assert.equal(stored.created_by, 7)
  assert.equal(Number(stored.amount), 3000)

  const dec = (await monthRows(db, "2026-12", END))!.rows[0]
  assert.equal(lineOf(dec, "advance").amount, -1000)
  const plain = dec.draft!.lines.filter((l) => l.key !== "advance").reduce((s, l) => s + l.amount, 0)
  assert.equal(dec.draft!.net, plain - 1000)
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2026-12" }), { ok: true })

  const jan = (await monthRows(db, "2027-01", JAN_END))!.rows[0]
  assert.equal(lineOf(jan, "advance").amount, -1000)
  let view = await advancesView(db, "2027-01")
  assert.deepEqual(
    view!.map((v) => [v.employeeId, v.name, v.amount, v.installment, v.taken, v.thisMonth, v.left, v.status]),
    [[1, "Worker One", 3000, 1000, 1000, 1000, 2000, "active"]],
  )

  assert.equal((await act(db, { action: "advance_cancel", id: stored.id })).ok, false, "a reason is needed")
  assert.deepEqual(await act(db, { action: "advance_cancel", id: stored.id, reason: "تنازل المدير" }), { ok: true })
  assert.equal(db.tables.attendance_advances.length, 1, "never deleted")
  assert.equal(db.tables.attendance_advances[0].cancel_reason, "تنازل المدير")
  const after = (await monthRows(db, "2027-01", JAN_END))!.rows[0]
  assert.equal(lineOf(after, "advance"), undefined)
  const decFrozen = (await monthRows(db, "2026-12", JAN_END))!.rows[0]
  assert.equal(lineOf(decFrozen, "advance").amount, -1000, "the approved month keeps what it took")
  view = await advancesView(db, "2027-01")
  assert.deepEqual(view!.map((v) => [v.taken, v.left, v.status]), [[1000, 2000, "cancelled"]])
  assert.equal((await act(db, { action: "advance_cancel", id: stored.id, reason: "again" })).ok, false, "already stopped")

  // reopening a month that took an installment before the stop: it still takes it
  assert.deepEqual(await act(db, { action: "month_reopen", employee_id: 1, month: "2026-12", reason: "fix a day" }, JAN_END), { ok: true })
  const redo = (await monthRows(db, "2026-12", JAN_END))!.rows[0]
  assert.equal(redo.status, "draft")
  assert.deepEqual(lineOf(redo, "advance").parts, [{ id: stored.id, amount: 1000 }])
  assert.equal((await monthRows(db, "2027-01", JAN_END))!.rows[0].draft!.lines.some((l) => l.key === "advance"), false)
})

test("approving a later month first never takes more than the advance", async () => {
  const db = seed()
  await act(db, { action: "advance_add", employee_id: 1, amount: 1500, installment: 1000, first_month: "2026-12", given_on: "2026-12-20" })
  assert.deepEqual(await act(db, { action: "month_approve", employee_id: 1, month: "2027-01" }, JAN_END), { ok: true })
  const dec = (await monthRows(db, "2026-12", JAN_END))!.rows[0]
  assert.equal(lineOf(dec, "advance").amount, -500)
  // a month approved before the advance was recorded took nothing, and says so
  const late = seed()
  assert.deepEqual(await act(late, { action: "month_approve", employee_id: 1, month: "2026-12" }), { ok: true })
  await act(late, { action: "advance_add", employee_id: 1, amount: 1500, installment: 1000, first_month: "2026-12", given_on: "2026-12-27" }, JAN_END)
  assert.deepEqual((await advancesView(late, "2026-12"))!.map((v) => [v.thisMonth, v.left]), [[0, 1500]])
  assert.deepEqual((await advancesView(late, "2027-01"))!.map((v) => [v.thisMonth, v.left]), [[1000, 1500]])
})

test("before the SQL is applied: salaries work as before, the advances list says not set up; any other error stops", async () => {
  const db = seed()
  db.failOn["attendance_advances:select"] = "relation does not exist"
  const dec = (await monthRows(db, "2026-12", END))!.rows[0]
  assert.equal(lineOf(dec, "advance"), undefined)
  assert.equal(await advancesView(db, "2026-12"), null)
  // a passing database error must not freeze a salary without its installment
  const flaky = seed()
  flaky.failOn["attendance_advances:select"] = "canceling statement due to statement timeout"
  await assert.rejects(() => monthRows(flaky, "2026-12", END))
  await assert.rejects(() => act(flaky, { action: "month_approve", employee_id: 1, month: "2026-12" }))
  assert.equal(flaky.tables.attendance_months.length, 0)
})

test("wired in: CEO-only actions, the salaries page and the label", () => {
  assert.deepEqual([...ADVANCE_ACTIONS].sort(), ["advance_add", "advance_cancel"])
  const route = fs.readFileSync(path.join(REPO, "app/api/hr/attendance/route.ts"), "utf8")
  assert.match(route, /advancesView\(/)
  const ui = fs.readFileSync(path.join(REPO, "components/attendance/salaries.tsx"), "utf8")
  assert.match(ui, /advance: \["Salary advance installment", "قسط سلفة"\]/)
  assert.match(ui, /advance_over_law: \[/)
  assert.match(ui, /i > lawCap/, "the form warns when the installment is above 10% of the wage")
  assert.match(ui, /a\.firstMonth > month \? "later"/, "an advance that starts next month does not say it is being paid back")
  assert.match(ui, /"advance_add"/)
  assert.match(ui, /"advance_cancel"/)
})
