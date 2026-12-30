// Attendance part 2: the bank sheet, the signed rules sheet and the month-close SQL file (spec 2026-12-22 §5.5).
// Invented people, numbers and accounts.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import * as XLSX from "xlsx"
import { bankSplit, bankWorkbook, BANK_COLUMNS } from "../attendance/bank"
import { rulesSheetHtml, rulesSheetRules } from "../attendance/rules-sheet"
import { cashLines, cashListHtml } from "../attendance/cash-list"
import { reportLines, salaryReportHtml } from "../attendance/salary-report"
import type { MonthRow } from "../attendance/months"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const sql = () => fs.readFileSync(path.join(REPO, "scripts/sql/2026-12-23-attendance-pay.sql"), "utf8")

const row = (employeeId: number, status: MonthRow["status"], net: number | null): MonthRow => ({
  employeeId,
  name: `Worker ${employeeId}`,
  number: null,
  status,
  draft: net === null ? null : ({ net, lines: [], flags: [], dayRate: 0, hourRate: 0, sickDays: 0, employedDays: 30, periodDays: 30 } as any),
  adjust: { amount: 0, reason: null },
  hasBank: true,
  approvedAt: null,
  reopenedAt: null,
})

test("bank sheet: approved months with an account only; the rest are listed with the reason", () => {
  const rows = [row(1, "approved", 5590.5), row(2, "draft", 4000), row(3, "no_salary", null), row(4, "approved", 3000), row(5, "approved", 2000), row(6, "approved", 0)]
  const people = new Map([
    [1, { nationalId: "29001010101234", bankName: "FAB", account: "0012345678901234" }],
    [2, { nationalId: "29001010101235", bankName: "FAB", account: "1" }],
    [4, { nationalId: "29001010101236", bankName: null, account: null }],
    [5, { nationalId: null, bankName: "FAB", account: "0099" }],
    [6, { nationalId: "29001010101237", bankName: "FAB", account: "0077" }],
  ])
  const { included, skipped } = bankSplit(rows, people)
  assert.deepEqual(included.map((l) => [l.employeeId, l.amount]), [[1, 5590.5]])
  assert.deepEqual(skipped.map((s) => [s.employeeId, s.reason]), [
    [2, "not_approved"],
    [3, "no_salary"],
    [4, "no_bank_account"],
    [5, "no_national_id"],
    [6, "nothing_to_pay"],
  ])

  const book = XLSX.read(bankWorkbook("2026-12", "2026-11-26", "2026-12-25", included, skipped), { type: "buffer" })
  assert.deepEqual(book.SheetNames, ["Salaries 2026-12", "Not included"])
  const sheet = book.Sheets["Salaries 2026-12"]
  assert.deepEqual(BANK_COLUMNS.map((_, c) => sheet[XLSX.utils.encode_cell({ r: 0, c })].v), BANK_COLUMNS.map((c) => c.header))
  // the national ID and the account stay text: no lost leading zeros, no 2.9E+13
  assert.equal(sheet.C2.t, "s")
  assert.equal(sheet.C2.v, "29001010101234")
  assert.equal(sheet.E2.t, "s")
  assert.equal(sheet.E2.v, "0012345678901234")
  assert.equal(sheet.F2.v, 5590.5)
  assert.equal(sheet.F3.v, 5590.5) // total
  const notOn: any[][] = XLSX.utils.sheet_to_json(book.Sheets["Not included"], { header: 1 })
  assert.equal(notOn.length, 6)
  assert.deepEqual(notOn[3], ["Worker 4", "لا يوجد رقم حساب بنكي"])
})

test("rules sheet: the system's own numbers, the owner's answers, the phone-link notice; names escaped", () => {
  const rules = rulesSheetRules().join("\n")
  for (const part of ["٩:٠٠", "٤:٠٠", "٩:٢١", "١٠:٠٠", "١٢:٠٠", "٥:٠٠", "١٣٥٪", "٢٠٠٪", "٢١ يوماً", "من أول يوم في الشهر", "دون أن ينقص الراتب"]) assert.ok(rules.includes(part), part)
  assert.ok(rules.includes("أمر شغل مؤكد")) // job-card time counts as extra (owner, 2026-12-23)
  assert.ok(rules.includes("يبقى اليوم يوم تأخير في حساب مكافأة الانتظام")) // a made-up day still loses the bonus
  assert.ok(rules.includes("ولا يتتبع الموقع"))
  const html = rulesSheetHtml({ name: "<b>Worker</b>", number: "T-1", logoUrl: "https://x/images/image.png", today: "2026-12-23" })
  assert.ok(html.startsWith("<!DOCTYPE html>"))
  assert.ok(html.includes('dir="rtl"'))
  assert.ok(html.includes("&lt;b&gt;Worker&lt;/b&gt;"))
  assert.ok(!html.includes("<b>Worker</b>"))
  assert.ok(html.includes("٢٠٢٦-١٢-٢٣"))
  assert.ok(html.includes("size: A4"))
})

test("month-close SQL: not applied, two own tables with row level security, additive, one row per worker and month", () => {
  const s = sql()
  assert.ok(s.startsWith("-- APPLIED 2026-12-23 (owner approved)."))
  const tables = ["attendance_months", "attendance_leave_opening"]
  for (const t of tables) {
    assert.ok(s.includes(`create table if not exists public.${t}`), t)
    assert.ok(s.includes(`alter table public.${t} enable row level security`), `rls ${t}`)
  }
  assert.equal([...s.matchAll(/create table/gi)].length, 2)
  assert.ok(!/create policy/i.test(s))
  assert.ok(!/\bdrop\s/i.test(s))
  assert.ok(!/delete\s+from|truncate|\bupdate\s+public\./i.test(s))
  for (const m of s.matchAll(/alter table\s+(?:if exists\s+)?(?:public\.)?(\w+)/gi)) assert.ok(tables.includes(m[1]), m[1])
  assert.ok(!/iban|account_number|national_id|base_salary/i.test(s), "salaries and accounts stay in HR")
  const flat = s.replace(/\s+/g, " ")
  assert.ok(flat.includes("unique (employee_id, month)"))
  assert.ok(flat.includes("check (status in ('draft', 'approved'))"))
})

// Owner 2026-12-23 (fix 2): approved people who are not on the bank sheet for lack of an account or a national ID are
// paid in cash against a signature, from a printed list, so nobody is forgotten.
test("cash list: approved and left off the bank sheet for missing bank details only; printable Arabic with signatures", () => {
  const rows = [row(1, "approved", 5590.5), row(2, "draft", 4000), row(3, "no_salary", null), row(4, "approved", 3000), row(5, "approved", 2000.25), row(6, "approved", 0)]
  rows[3].name = "عامل <رابع>"
  const people = new Map([
    [1, { nationalId: "29001010101234", bankName: "FAB", account: "0012345678901234" }],
    [4, { nationalId: "29001010101236", bankName: null, account: null }],
    [5, { nationalId: null, bankName: "FAB", account: "0099" }],
    [6, { nationalId: "29001010101237", bankName: null, account: null }],
  ])
  const { skipped } = bankSplit(rows, people)
  assert.deepEqual(skipped.map((s) => [s.employeeId, s.amount]), [[2, null], [3, null], [4, 3000], [5, 2000.25], [6, 0]])
  const lines = cashLines(skipped)
  assert.deepEqual(lines.map((l) => [l.employeeId, l.amount, l.reason]), [[4, 3000, "no_bank_account"], [5, 2000.25, "no_national_id"]])
  const html = cashListHtml({ month: "2026-12", from: "2026-11-26", to: "2026-12-25", lines, logoUrl: "https://x/images/image.png", today: "2026-12-26" })
  assert.match(html, /<html lang="ar" dir="rtl">/)
  assert.match(html, /كشف صرف رواتب نقداً/)
  assert.match(html, /عامل &lt;رابع&gt;/)
  assert.doesNotMatch(html, /<رابع>/)
  assert.match(html, /توقيع المستلم/)
  assert.match(html, /٥٬٠٠٠٫٢٥/) // the total, 3,000 + 2,000.25, in Arabic digits
  assert.match(html, /٢٦\/١١\/٢٠٢٦/) // the period, day/month/year
  const empty = cashListHtml({ month: "2026-12", from: "2026-11-26", to: "2026-12-25", lines: [], logoUrl: "https://x/i.png", today: "2026-12-26" })
  assert.match(empty, /لا يوجد من يُصرف له نقداً/)
})

test("cash list route and button: CEO/admin only, same months as the bank sheet", () => {
  const route = fs.readFileSync(path.join(REPO, "app/api/hr/attendance/cash/route.ts"), "utf8")
  assert.match(route, /attendanceAllowed\(request\)/)
  assert.match(route, /loadPayout\(/)
  const bankRoute = fs.readFileSync(path.join(REPO, "app/api/hr/attendance/bank/route.ts"), "utf8")
  assert.match(bankRoute, /loadPayout\(/)
  const ui = fs.readFileSync(path.join(REPO, "components/attendance/salaries.tsx"), "utf8")
  assert.match(ui, /\/api\/hr\/attendance\/cash\?month=/)
})

// owner 2026-12-30: the full salaries report shows the base salary, the bonus, the deductions and the dates
test("salaries report: every worker with basic, bonus, deductions, net and dates; totals for those with a salary", () => {
  const lines = (l: [string, number][]) => l.map(([key, amount]) => ({ key, amount })) as any
  const a = row(1, "approved", 5150)
  a.draft!.lines = lines([["basic", 5000], ["allowances", 500], ["absence", -166.67], ["lateness", 0], ["extra_workday", 150], ["bonus", 300], ["insurance", -400], ["tax", -100], ["other", 0], ["adjust", 200], ["advance", -333.33]])
  a.approvedAt = "2026-12-28T22:30:00Z" // 29/12 in Cairo
  const b = row(2, "draft", 2000)
  b.draft!.lines = lines([["basic", 2000], ["adjust", -50], ["bonus", 50]])
  b.draft!.flags = ["part_period"]
  b.draft!.employedDays = 12
  b.name = "عامل <ثان>"
  const c = row(3, "no_salary", null)
  const r = reportLines([a, b, c])
  assert.deepEqual(
    r.map((l) => [l.basic, l.allowances, l.extra, l.bonus, l.deductions, l.advance, l.adjust, l.net, l.approvedOn, l.partDays]),
    [
      [5000, 500, 150, 300, 666.67, 333.33, 200, 5150, "2026-12-29", null],
      [2000, 0, 0, 50, 0, 0, -50, 2000, null, 12],
      [0, 0, 0, 0, 0, 0, 0, null, null, null],
    ],
  )
  const html = salaryReportHtml({ month: "2026-12", from: "2026-12-01", to: "2026-12-28", rows: [a, b, c], logoUrl: "https://x/images/image.png", today: "2026-12-30" })
  assert.match(html, /<html lang="ar" dir="rtl">/)
  assert.match(html, /كشف الرواتب الشامل/)
  for (const h of ["الراتب الأساسي", "البدلات", "المكافأة", "الخصومات", "أقساط السلف", "صافي الراتب", "الحالة"]) assert.ok(html.includes(`<th>${h}</th>`), h)
  assert.match(html, /عن الفترة من ٠١\/١٢\/٢٠٢٦ إلى ٢٨\/١٢\/٢٠٢٦/) // the period
  assert.match(html, /معتمد<div class="sub">في ٢٩\/١٢\/٢٠٢٦<\/div>/) // the approval day
  assert.match(html, /عن ١٢ يوماً/) // part month
  assert.match(html, /مسودة لم تُعتمد/)
  assert.match(html, /لا يوجد راتب مسجل/)
  assert.match(html, /تاريخ الطباعة:<\/span><span>٣٠\/١٢\/٢٠٢٦/)
  assert.match(html, /عامل &lt;ثان&gt;/)
  assert.doesNotMatch(html, /<ثان>/)
  assert.match(html, /<td class="n">٧٬٠٠٠٫٠٠<\/td>/) // total basic 5,000 + 2,000
  assert.match(html, /<td class="n net">٧٬١٥٠٫٠٠<\/td>/) // total net
  assert.match(html, /يوجد ١ من الرواتب لم تُعتمد بعد/)
})

test("salaries report route and button: CEO/admin only, every worker of the month", () => {
  const route = fs.readFileSync(path.join(REPO, "app/api/hr/attendance/report/route.ts"), "utf8")
  assert.match(route, /attendanceAllowed\(request\)/)
  assert.match(route, /monthRows\(db, month/)
  const ui = fs.readFileSync(path.join(REPO, "components/attendance/salaries.tsx"), "utf8")
  assert.match(ui, /\/api\/hr\/attendance\/report\?month=/)
})
