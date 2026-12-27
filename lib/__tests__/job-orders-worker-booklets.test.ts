// Job-slip booklets per maintenance worker (owner, 2026-12-24): one booklet of 50 slips per worker, numbered with the
// worker's English initials (AH-0001 – AH-0050, the next AH-0051 – AH-0100). The workers come from HR (Operations),
// the initials and the booklets given are kept in job_slip_booklets. All names here are invented.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { useDb } from "./route-harness"
import { FakeDb } from "./fake-db"
import {
  BOOKLET_SLIPS,
  bookletRange,
  issueBooklet,
  listWorkerBooklets,
  planInitials,
  RESERVED_INITIALS,
  suggestInitials,
} from "../job-orders/slip-booklets"
import { jobSlipBookletHtml } from "../job-orders/slip-print-html"
import { allows, ruleFor } from "../auth/permissions"

const ROOT = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (p: string) => fs.readFileSync(path.join(ROOT, p), "utf8")
const ACTOR = { id: 7, name: "CEO" }

test("initials are made from the first letters of the Arabic name, in English", () => {
  assert.equal(suggestInitials("محمد حسن علي"), "MH")
  assert.equal(suggestInitials("محمد حسن علي", 3), "MHA")
  assert.equal(suggestInitials("عبد الرحمن سعيد"), "AS") // «عبد الرحمن» is one name
  assert.equal(suggestInitials("عبدالله سمير"), "AS")
  assert.equal(suggestInitials("أحمد السيد"), "AS") // «ال» is not a letter of the name
  assert.equal(suggestInitials("إسلام طارق"), "IT")
  assert.equal(suggestInitials("عمر جمال"), "OG")
  assert.equal(suggestInitials("  Karim   Fathy "), "KF")
  assert.equal(suggestInitials("كريم"), "K")
  assert.equal(suggestInitials(""), "")
})

test("a booklet is 50 slips: the first is 1 – 50, the third 101 – 150", () => {
  assert.equal(BOOKLET_SLIPS, 50)
  assert.deepEqual(bookletRange(1), { from: 1, to: 50 })
  assert.deepEqual(bookletRange(3), { from: 101, to: 150 })
})

test("planned initials: saved ones stay, a clash takes a third letter, MH is kept for the shared booklet", () => {
  const plan = planInitials(
    [
      { employeeId: 1, fullName: "أحمد حسن" }, // AH saved for someone else -> AHM needs a third name; none -> clash
      { employeeId: 2, fullName: "أحمد حمدي سالم" }, // AH taken -> AHS
      { employeeId: 3, fullName: "محمد حسن علي" }, // MH is kept for the shared booklet -> MHA
      { employeeId: 4, fullName: "عادل حسين" }, // saved as AD, kept as is
      { employeeId: 5, fullName: "Karim Fathy" },
    ],
    new Map([
      [4, "AD"],
      [9, "AH"],
    ]),
  )
  assert.deepEqual(plan.get(4), { initials: "AD", saved: true, clash: false })
  assert.deepEqual(plan.get(2), { initials: "AHS", saved: false, clash: false })
  assert.deepEqual(plan.get(3), { initials: "MHA", saved: false, clash: false })
  assert.deepEqual(plan.get(1), { initials: "AH", saved: false, clash: true })
  assert.deepEqual(plan.get(5), { initials: "KF", saved: false, clash: false })
  assert.ok(RESERVED_INITIALS.includes("MH"))
  for (const p of ["SO", "INV", "PO", "DP", "JOB", "PUR"]) assert.ok(RESERVED_INITIALS.includes(p), p)
  // a worker whose two letters are a document's letters gets a third one
  assert.equal(planInitials([{ employeeId: 6, fullName: "طارق رمضان سيد" }], new Map()).get(6)?.initials, "TRS")
})

const seed = () =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    departments: [
      { department_id: 1, department_name: "operations " },
      { department_id: 4, department_name: "OPERATIONS" },
      { department_id: 6, department_name: "Sales" },
    ],
    hr_employees: [
      { employee_id: 11, full_name: "أحمد حمدي", department_id: 4, employment_status: "active" },
      { employee_id: 12, full_name: "كريم فتحي", department_id: 1, employment_status: "active" },
      { employee_id: 13, full_name: "سامي نبيل", department_id: 4, employment_status: "terminated" },
      { employee_id: 14, full_name: "هاني رأفت", department_id: 6, employment_status: "active" },
    ],
    job_slip_booklets: [
      { id: 1, created_at: "2026-12-01T08:00:00Z", employee_id: 11, initials: "AH", booklet_no: 1, first_number: 1, last_number: 50 },
    ],
    job_order_visits: [
      { id: 1, job_id: 1, slip_number: "AH-0001" },
      { id: 2, job_id: 1, slip_number: "AH-0002" },
      { id: 3, job_id: 2, slip_number: "MH-0005" },
    ],
  }) as any

test("the list shows the active Operations workers only, with their initials, booklets, slips used and the next booklet", async () => {
  const r = await listWorkerBooklets(seed())
  assert.equal(r.ok, true)
  if (!r.ok) return
  assert.deepEqual(
    r.workers.map((w) => w.employeeId),
    [11, 12],
  )
  const ahmed = r.workers.find((w) => w.employeeId === 11)!
  assert.equal(ahmed.initials, "AH")
  assert.equal(ahmed.saved, true)
  assert.equal(ahmed.used, 2)
  assert.deepEqual(ahmed.booklets, [{ no: 1, from: 1, to: 50, firstNumber: "AH-0001", lastNumber: "AH-0050", createdAt: "2026-12-01T08:00:00Z" }])
  assert.deepEqual(ahmed.next, { no: 2, from: 51, to: 100, firstNumber: "AH-0051", lastNumber: "AH-0100" })
  const karim = r.workers.find((w) => w.employeeId === 12)!
  assert.equal(karim.initials, "KF")
  assert.equal(karim.saved, false)
  assert.deepEqual(karim.booklets, [])
  assert.equal(karim.used, 0)
  assert.deepEqual(karim.next, { no: 1, from: 1, to: 50, firstNumber: "KF-0001", lastNumber: "KF-0050" })
})

test("a new booklet carries on from the last one and keeps the worker's initials", async () => {
  const db = seed()
  const first = await issueBooklet(db, ACTOR, { employeeId: 12, initials: "kf" })
  assert.equal(first.ok, true)
  if (first.ok) assert.deepEqual(first.booklet, { no: 1, from: 1, to: 50, firstNumber: "KF-0001", lastNumber: "KF-0050" })
  const second = await issueBooklet(db, ACTOR, { employeeId: 11, initials: "AH" })
  assert.equal(second.ok, true)
  if (second.ok) assert.deepEqual(second.booklet, { no: 2, from: 51, to: 100, firstNumber: "AH-0051", lastNumber: "AH-0100" })
  const rows = db.tables.job_slip_booklets.filter((b: any) => b.employee_id === 11)
  assert.equal(rows.length, 2)
  assert.equal(rows[1].created_by, 7)
})

test("a booklet is refused for bad, kept, changed or someone else's initials, and for a worker not in Operations", async () => {
  const db = seed()
  const status = async (input: any) => {
    const r = await issueBooklet(db, ACTOR, input)
    return r.ok ? 200 : r.status
  }
  assert.equal(await status({ employeeId: 12, initials: "K1" }), 400)
  assert.equal(await status({ employeeId: 12, initials: "كف" }), 400)
  assert.equal(await status({ employeeId: 12, initials: "ABCDE" }), 400)
  assert.equal(await status({ employeeId: 12, initials: "MH" }), 400) // the shared booklet's letters
  assert.equal(await status({ employeeId: 12, initials: "AH" }), 409) // already another worker's
  assert.equal(await status({ employeeId: 11, initials: "AM" }), 409) // AH has a booklet: the letters stay
  assert.equal(await status({ employeeId: 13, initials: "SN" }), 404) // left the company
  assert.equal(await status({ employeeId: 14, initials: "HR" }), 404) // not a maintenance worker
  assert.equal(await status({ employeeId: "x", initials: "KF" }), 400)
  assert.equal(db.tables.job_slip_booklets.length, 1)
})

test("before the new list exists the screen says so instead of failing", async () => {
  const db = seed()
  db.failOn["job_slip_booklets:select"] = "relation does not exist"
  const r = await listWorkerBooklets(db)
  assert.equal(r.ok, false)
  if (!r.ok) assert.equal(r.status, 500)
})

const call = async (method: "GET" | "POST", roles: string | null, body?: unknown) => {
  const { GET, POST } = await import("../../app/api/job-orders/booklets/workers/route")
  const headers: Record<string, string> = { "content-type": "application/json" }
  if (roles !== null) headers["x-mm-roles"] = roles
  const req = new Request("http://test.local/api/job-orders/booklets/workers", { method, headers, body: body ? JSON.stringify(body) : undefined })
  return method === "GET" ? GET(req) : POST(req)
}

test("the route is for the CEO and admin only", async () => {
  const rule = ruleFor("/api/job-orders/booklets/workers")!
  for (const m of ["GET", "POST"]) {
    assert.ok(allows(rule, m, ["ceo"]), m)
    assert.ok(allows(rule, m, ["admin"]), m)
    assert.equal(allows(rule, m, ["accountant"]), false, m)
  }
  useDb(seed())
  assert.equal((await call("GET", "maintenance")).status, 403)
  assert.equal((await call("POST", "accountant", { employeeId: 12, initials: "KF" })).status, 403)
  const list = await call("GET", "ceo")
  assert.equal(list.status, 200)
  assert.equal((await list.json()).workers.length, 2)
  const made = await call("POST", "admin", { employeeId: 12, initials: "KF" })
  assert.equal(made.status, 200)
  assert.equal((await made.json()).booklet.firstNumber, "KF-0001")
  const refused = await call("POST", "ceo", { employeeId: 12, initials: "MH" })
  assert.equal(refused.status, 400)
  assert.ok((await refused.json()).errorAr)
})

test("the slip has no small print at the bottom, a follow-up box at the top, and the cut line stays", () => {
  const html = jobSlipBookletHtml({ from: 1, to: 1, logoDataUri: "", prefix: "AH" })
  assert.ok(!html.includes("لا تُكتب أسعار"))
  assert.ok(!html.includes("الكربون"))
  assert.ok(!html.includes('class="ft"'))
  assert.ok(html.includes("خط القطع"))
  assert.ok(html.includes('<div class="fu"><b>متابعة لتقرير رقم:</b><span class="l"></span></div>'))
  assert.ok(html.includes("AH-0001"))
  // the header reads company name (right), slip number (middle), follow-up box (left); no dummy code square
  const hd = html.slice(html.indexOf('<div class="hd">'))
  assert.ok(hd.indexOf('class="br"') < hd.indexOf('<span class="sn">AH-0001</span>'))
  assert.ok(hd.indexOf('<span class="sn">AH-0001</span>') < hd.indexOf('<div class="fu">'))
  assert.ok(!html.includes('class="q"'))
  // printed big on A3: the same design at twice the size (owner, 2026-12-24)
  assert.ok(html.includes("@page { size: A3; margin: 0; }"))
  assert.match(html, /\.a5\{width:148\.5mm;height:210mm;/)
  // twice the size only on paper; on screen it stays small so a phone keeps the page and the print button in view
  assert.ok(html.slice(html.indexOf("@media print")).includes(".a5 { margin: 0; box-shadow: none; zoom: 2; }"))
  assert.ok(!/\.a5\{[^}]*zoom/.test(html))
  // the bar with the print button is as wide as the page, with a big button
  assert.match(html, /\.toolbar \{[^}]*min-width: 148\.5mm;/)
  assert.match(html, /\.toolbar button \{ min-height: 48px;/)
  assert.ok(html.includes('<button onclick="window.print()">طباعة</button>'))
  assert.ok(html.includes("مقاس A3"))
})

test("the new list: one table, row security on, the same numbers can never be given twice, nothing else touched", () => {
  const sql = read("scripts/sql/2026-12-24-job-slip-booklets.sql")
  assert.ok(sql.includes("create table if not exists public.job_slip_booklets"))
  assert.ok(sql.includes("alter table public.job_slip_booklets enable row level security"))
  assert.ok(/unique \(initials, booklet_no\)/.test(sql))
  assert.ok(/unique \(employee_id, booklet_no\)/.test(sql))
  assert.ok(!/\bdrop\b|delete from|\btruncate\b|\bupdate\b/i.test(sql))
  assert.equal((sql.match(/alter table/gi) || []).length, 1)
})

test("the upload links page shows the worker booklets, which print through the existing slip print", () => {
  const ui = read("components/job-orders/worker-slip-booklets.tsx")
  assert.ok(ui.includes("/api/job-orders/booklets/workers"))
  assert.ok(ui.includes("/api/job-orders/booklets/print?from="))
  assert.ok(read("components/modules/maintenance-workers-module.tsx").includes("<WorkerSlipBooklets />"))
})
