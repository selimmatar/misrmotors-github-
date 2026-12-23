// The month-end e-mail on the 24th (owner 2026-12-23, addition 9): missing scans to fix, salaries waiting, missing
// bank details. Once a period, to the CEO only, with no amounts. Invented people.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { buildMonthEndEmail, monthEndDue, monthEndFacts, runMonthEnd, MONTH_END_OPERATION } from "../attendance/month-end"
import type { MailMessage } from "../email/smtp"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const ON_24 = new Date("2026-12-24T03:17:00Z") // 05:17 Cairo, the daily job
const scan = (id: number, emp: number, at: string) => ({ id, source: "device", device_id: 1, device_pin: String(emp), employee_id: emp, punched_at: at })
const ENV = { EMAIL_SMTP_USER: "erp@example.com", EMAIL_SMTP_PASS: "pass word", DOC_LINK_SECRET: "x".repeat(32), APP_BASE_URL: "https://misrmotors.app", EMAIL_BCC: "archive@example.com" }
const seed = () =>
  new FakeDb({
    hr_employees: [
      { employee_id: 1, full_name: "Worker One", employee_number: "T-1", employment_status: "active", hire_date: "2025-01-01", national_id: "29001010101234" },
      { employee_id: 4, full_name: "Worker Four", employee_number: "T-4", employment_status: "active", hire_date: "2025-01-01" },
      { employee_id: 9, full_name: "Worker Nine", employment_status: "active", hire_date: "2024-01-01" },
    ],
    attendance_profiles: [],
    attendance_devices: [{ id: 1, serial_no: "X", status: "active" }],
    attendance_punches: [
      scan(10, 1, "2026-12-22T07:00:00Z"),
      scan(11, 1, "2026-12-22T14:00:00Z"),
      scan(12, 1, "2026-12-23T07:00:00Z"), // no leaving scan on the 23rd
      scan(13, 4, "2026-12-22T07:00:00Z"),
      scan(14, 4, "2026-12-22T14:00:00Z"),
      scan(15, 4, "2026-12-23T07:00:00Z"),
      scan(16, 4, "2026-12-23T14:00:00Z"),
    ],
    attendance_day_notes: [],
    attendance_holidays: [],
    attendance_settings: [{ key: "count_from", value: "2026-12-22" }],
    attendance_months: [],
    attendance_leave_opening: [],
    employee_compensation: [
      { compensation_id: 1, employee_id: 1, is_active: true, effective_date: "2025-01-01", base_salary: 6000, bank_name: "FAB", bank_account_number: "0012" },
      { compensation_id: 2, employee_id: 4, is_active: true, effective_date: "2025-01-01", base_salary: 4500 },
    ],
    users: [
      { user_id: 1, full_name: "Boss", email: "ceo@example.com", roles: ["ceo"], role: "ceo", is_active: true },
      { user_id: 2, full_name: "Admin", email: "admin@example.com", roles: ["admin"], role: "admin", is_active: true },
      { user_id: 3, full_name: "Old boss", email: "old@example.com", roles: ["ceo"], role: "ceo", is_active: false },
      { user_id: 4, full_name: "Accountant", email: "acc@example.com", roles: ["accountant"], role: "accountant", is_active: true },
    ],
    idempotency_log: [],
  })

test("due on the 24th, and the 25th as the retry, Cairo time", () => {
  assert.equal(monthEndDue(ON_24), "2026-12")
  assert.equal(monthEndDue(new Date("2026-12-23T22:30:00Z")), "2026-12") // 00:30 on the 24th in Cairo
  assert.equal(monthEndDue(new Date("2026-12-23T21:30:00Z")), null) // still the 23rd in Cairo
  assert.equal(monthEndDue(new Date("2026-12-25T03:17:00Z")), "2026-12")
  assert.equal(monthEndDue(new Date("2026-12-26T03:17:00Z")), null) // the next period has started
})

test("facts: missing scans, drafts waiting, missing bank details, no salary", async () => {
  const f = (await monthEndFacts(seed(), "2026-12", ON_24))!
  assert.deepEqual(f, {
    month: "2026-12",
    from: "2026-11-26",
    to: "2026-12-25",
    missingScans: ["Worker One"],
    tripsPending: [],
    waiting: 2,
    noBank: [{ name: "Worker Four", account: false, nationalId: false }],
    noSalary: ["Worker Nine"],
  })
})

test("the e-mail: formal Arabic, right to left, no amounts", () => {
  const facts = { month: "2026-12", from: "2026-11-26", to: "2026-12-25", missingScans: ["Worker <One>"], tripsPending: [], waiting: 2, noBank: [{ name: "Worker Four", account: false, nationalId: true }], noSalary: [] }
  const m = buildMonthEndEmail(facts, "https://misrmotors.app")
  assert.match(m.subject, /٢٦\/١١\/٢٠٢٦/)
  assert.match(m.html, /dir="rtl"/)
  assert.match(m.html, /Worker &lt;One&gt;/)
  assert.match(m.text, /بصمات ناقصة/)
  assert.match(m.text, /لا يوجد رقم حساب بنكي/)
  assert.doesNotMatch(m.text, /لا يوجد رقم قومي/)
  assert.doesNotMatch(m.text + m.html, /جنيه|EGP/)
  assert.match(m.text, /https:\/\/misrmotors\.app/)
  assert.match(m.text, /٢٥\/١٢\/٢٠٢٦/)
})

test("sends once a period to the active CEO users only, no copy to anyone else", async () => {
  const db = seed()
  const sent: MailMessage[] = []
  const transport = { send: async (m: MailMessage) => (sent.push(m), { messageId: "1" }) }
  const deps = { env: ENV, transport, loadLogo: async () => null }
  assert.deepEqual(await runMonthEnd(db, ON_24, deps), { status: "sent", to: ["ceo@example.com"] })
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].to, ["ceo@example.com"])
  assert.ok(!sent[0].bcc?.length) // salary matters: never the archive copy
  assert.equal(db.tables.idempotency_log[0].operation_type, MONTH_END_OPERATION)
  assert.equal(db.tables.idempotency_log[0].status, "completed")
  assert.deepEqual(await runMonthEnd(db, new Date("2026-12-24T09:00:00Z"), deps), { status: "already_sent" })
  assert.equal(sent.length, 1)
  assert.deepEqual(await runMonthEnd(db, new Date("2026-12-25T03:17:00Z"), deps), { status: "already_sent" })
  assert.deepEqual(await runMonthEnd(db, new Date("2026-12-23T03:17:00Z"), deps), { status: "not_due" })
})

test("a run cut off on the 24th (still marked busy) is sent on the 25th; a fresh busy claim is left alone", async () => {
  const db = seed()
  db.tables.idempotency_log.push({ id: 1, operation_type: MONTH_END_OPERATION, idempotency_key: "2026-12", entity_type: "attendance_month", entity_id: 202612, status: "processing", created_at: "2026-12-24T03:17:00Z" })
  const sent: MailMessage[] = []
  const deps = { env: ENV, transport: { send: async (m: MailMessage) => (sent.push(m), { messageId: "1" }) }, loadLogo: async () => null }
  assert.deepEqual(await runMonthEnd(db, new Date("2026-12-24T03:30:00Z"), deps), { status: "busy" })
  assert.equal((await runMonthEnd(db, new Date("2026-12-25T03:17:00Z"), deps)).status, "sent")
  assert.equal(sent.length, 1)
})

test("a failed send can be tried again; attendance not set up: nothing happens", async () => {
  const db = seed()
  const broken = { send: async () => { throw new Error("smtp down pass word") } }
  const r = await runMonthEnd(db, ON_24, { env: ENV, transport: broken, loadLogo: async () => null })
  assert.equal(r.status, "failed")
  assert.doesNotMatch((r as any).error, /pass word/)
  const sent: MailMessage[] = []
  const ok = { send: async (m: MailMessage) => (sent.push(m), { messageId: "1" }) }
  assert.equal((await runMonthEnd(db, ON_24, { env: ENV, transport: ok, loadLogo: async () => null })).status, "sent")
  const bare = seed()
  bare.failOn["attendance_months:select"] = "relation does not exist" // part 2 SQL not applied yet
  assert.equal((await runMonthEnd(bare, ON_24, { env: ENV, transport: ok })).status, "not_ready")
  const noCeo = seed()
  noCeo.tables.users = noCeo.tables.users.filter((u: any) => !u.roles.includes("ceo"))
  assert.equal((await runMonthEnd(noCeo, ON_24, { env: ENV, transport: ok, loadLogo: async () => null })).status, "no_recipient")
})

test("the daily job runs it after the e-invoice job, in its own try, only while time is left", () => {
  const route = fs.readFileSync(path.join(REPO, "app/api/eta-sync/route.ts"), "utf8")
  assert.match(route, /cronAuthorized/)
  assert.ok(route.indexOf("runDailySync(db)") < route.indexOf("runMonthEnd("), "the e-invoice job goes first")
  assert.match(route, /Date\.now\(\) - started < MONTH_END_START_BY_MS\) \{\s*try \{\s*monthEnd = await runMonthEnd\(/)
})
