// Maintenance job orders A1: the website routes (handlers called directly; permission gating is wired elsewhere).
import test from "node:test"
import assert from "node:assert/strict"
import { useDb, call } from "./route-harness"
import { FakeDb } from "./fake-db"
import { ruleFor, allows } from "../auth/permissions"

const make = () =>
  new FakeDb({
    // the switch is on and AUTH_MODE is unset ("off"), so the gate lets these handler calls (no login headers) through;
    // with logins on a request without roles gets 403 (job-orders-access tests the gate)
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    hr_employees: [1, 2, 3].map((employee_id) => ({ employee_id })),
    customer_sites: [{ id: 1, customer_id: 1, name: "Factory", zone: null }],
    job_orders: [
      { id: 1, created_at: "2026-11-01T08:00:00Z", job_number: "JOB-2026-0001", customer_id: 1, site_id: 1, machine: "Press", problem: "Noise", status: "assigned" },
      { id: 2, created_at: "2026-11-02T08:00:00Z", job_number: "JOB-2026-0002", customer_id: 1, site_id: null, machine: "Lathe", problem: "Leak", status: "open" },
    ],
    job_order_assignments: [{ id: 1, created_at: "2026-11-01T09:00:00Z", job_id: 1, employee_id: 1, visit_date: "2026-11-30", answer: "pending" }],
    job_order_events: [
      { id: 1, created_at: "2026-11-01T08:00:00Z", job_id: 1, action: "opened", details: {} },
      { id: 2, created_at: "2026-11-01T09:00:00Z", job_id: 1, action: "assigned", details: {} },
    ],
    job_order_slip_drafts: [
      { id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "MH-1", job_number: "JOB-2026-0001" } },
    ],
  }) as any

const ctx = (id: string) => ({ params: Promise.resolve({ id }) })
const withCtx = (h: any, id: string) => (req: any) => h(req, ctx(id))

async function load() {
  const list = await import("../../app/api/job-orders/route")
  const one = await import("../../app/api/job-orders/[id]/route")
  const assign = await import("../../app/api/job-orders/[id]/assign/route")
  const answer = await import("../../app/api/job-orders/assignments/[id]/route")
  const slips = await import("../../app/api/job-orders/slips/route")
  const slip = await import("../../app/api/job-orders/slips/[id]/route")
  const photo = await import("../../app/api/job-orders/slips/[id]/photo/route")
  const attention = await import("../../app/api/job-orders/attention/route")
  return { list, one, assign, answer, slips, slip, photo, attention }
}

test("POST creates a job (201)", async () => {
  const db = make()
  useDb(db)
  const r = await load()
  const res = await call(r.list.POST, "POST", { customerId: 1, machine: "Pump", problem: "Stuck" })
  assert.equal(res.status, 201)
  assert.equal(res.body.job.status, "open")
  assert.equal((await call(r.list.POST, "POST", { customerId: 99 })).status, 404)
  assert.equal((await call(r.list.POST, "POST", {})).status, 400)
})

test("GET list filters by status and q", async () => {
  useDb(make())
  const r = await load()
  const all = await call(r.list.GET, "GET", undefined, "http://t/api/job-orders")
  assert.equal(all.body.jobs.length, 2)
  const open = await call(r.list.GET, "GET", undefined, "http://t/api/job-orders?status=open")
  assert.deepEqual(open.body.jobs.map((j: any) => j.id), [2])
  const q = await call(r.list.GET, "GET", undefined, "http://t/api/job-orders?q=press")
  assert.deepEqual(q.body.jobs.map((j: any) => j.id), [1])
})

test("GET order page: events newest first, timeline", async () => {
  useDb(make())
  const r = await load()
  const res = await call(withCtx(r.one.GET, "1"), "GET")
  assert.equal(res.status, 200)
  assert.deepEqual(res.body.events.map((e: any) => e.id), [2, 1])
  assert.deepEqual(res.body.timeline.map((t: any) => t.status), ["open", "assigned"])
  assert.equal(res.body.customer.customer_name, "Acme")
  assert.equal(res.body.site.name, "Factory")
  assert.equal(res.body.assignments.length, 1)
})

test("PATCH logs an edited event with before and after", async () => {
  const db = make()
  useDb(db)
  const r = await load()
  const res = await call(withCtx(r.one.PATCH, "1"), "PATCH", { machine: "Press 2", problem: "Noise" })
  assert.equal(res.status, 200)
  assert.equal(res.body.job.machine, "Press 2")
  const ev = db.tables.job_order_events.find((e: any) => e.action === "edited")
  assert.deepEqual(ev.details.before, { machine: "Press" })
  assert.deepEqual(ev.details.after, { machine: "Press 2" })
  assert.equal((await call(withCtx(r.one.PATCH, "1"), "PATCH", { status: "closed" })).status, 400)
})

test("assign and answer routes", async () => {
  useDb(make())
  const r = await load()
  const a = await call(withCtx(r.assign.POST, "2"), "POST", { employeeIds: [1, 2], visitDate: "2026-12-01" })
  assert.equal(a.status, 201)
  const ans = await call(withCtx(r.answer.PATCH, "1"), "PATCH", { answer: "declined", reason: "sick" })
  assert.equal(ans.status, 200)
  assert.equal((await call(withCtx(r.answer.PATCH, "1"), "PATCH", { answer: "declined" })).status, 400)
})

test("slips list, confirm twice gives 409, reject", async () => {
  const db = make()
  useDb(db)
  const r = await load()
  const list = await call(r.slips.GET, "GET")
  assert.equal(list.body.slips.length, 1)
  assert.equal(list.body.slips[0].photoUrl, "/api/job-orders/slips/1/photo")
  assert.equal(list.body.slips[0].suggestedJob.id, 1)
  const body = { jobId: 1, slipNumber: "MH-1", visitDate: "2026-11-30", arrived: null, finished: null, zone: null, found: "", workDone: "", customerSignedName: null, result: "fixed", workerIds: [1], parts: [] }
  assert.equal((await call(withCtx(r.slip.POST, "1"), "POST", body)).status, 201)
  assert.equal((await call(withCtx(r.slip.POST, "1"), "POST", body)).status, 409)
  assert.equal((await call(withCtx(r.slip.DELETE, "1"), "DELETE", { reason: "blurry" })).status, 409)
})

test("reject a slip", async () => {
  useDb(make())
  const r = await load()
  assert.equal((await call(withCtx(r.slip.DELETE, "1"), "DELETE", { reason: "blurry" })).status, 200)
})

test("attention", async () => {
  useDb(make())
  const r = await load()
  const res = await call(r.attention.GET, "GET")
  assert.equal(res.status, 200)
  assert.equal(res.body.slipsToCheck, 1)
})

test("unknown id 404, non-numeric id 400", async () => {
  useDb(make())
  const r = await load()
  const cases: [string, any, string, any?][] = [
    ["one.GET", r.one.GET, "GET"],
    ["one.PATCH", r.one.PATCH, "PATCH", { machine: "x" }],
    ["assign", r.assign.POST, "POST", { employeeIds: [1], visitDate: "2026-12-01" }],
    ["answer", r.answer.PATCH, "PATCH", { answer: "accepted" }],
    ["slip.POST", r.slip.POST, "POST", { jobId: 1, slipNumber: "Z-1", visitDate: "2026-11-30", arrived: null, finished: null, zone: null, found: "", workDone: "", customerSignedName: null, result: "fixed", workerIds: [1], parts: [] }],
    ["slip.DELETE", r.slip.DELETE, "DELETE", { reason: "x" }],
  ]
  for (const [name, h, method, body] of cases) {
    assert.equal((await call(withCtx(h, "999"), method, body)).status, 404, `${name} 404`)
    assert.equal((await call(withCtx(h, "abc"), method, body)).status, 400, `${name} 400`)
  }
  const p404 = await r.photo.GET(new Request("http://t/x"), ctx("999"))
  assert.equal(p404.status, 404)
  const p400 = await r.photo.GET(new Request("http://t/x"), ctx("abc"))
  assert.equal(p400.status, 400)
})

test("permissions: maintenance reads and writes job orders; accountant and sales-rep cannot", () => {
  const rule = ruleFor("/api/job-orders/slips/5/photo")!
  assert.ok(rule)
  assert.equal(allows(rule, "GET", ["maintenance"]), true)
  assert.equal(allows(rule, "POST", ["maintenance"]), true)
  for (const role of ["accountant", "sales-rep"] as const) {
    assert.equal(allows(rule, "GET", [role]), false)
    assert.equal(allows(rule, "POST", [role]), false)
  }
  assert.equal(allows(rule, "POST", ["ceo"]), true)
  assert.equal(allows(rule, "DELETE", ["admin"]), true)
})

test("q searches all jobs, not just the newest 500", async () => {
  const db = make()
  db.tables.job_orders = Array.from({ length: 501 }, (_, i) => ({
    id: i + 1,
    created_at: new Date(Date.UTC(2026, 0, 1) + i * 60_000).toISOString(),
    job_number: `JOB-2026-${String(i + 1).padStart(4, "0")}`,
    customer_id: 1,
    machine: "M",
    problem: "P",
    status: "open",
  }))
  useDb(db)
  const r = await load()
  const res = await call(r.list.GET, "GET", undefined, "http://t/api/job-orders?q=JOB-2026-0001")
  assert.deepEqual(res.body.jobs.map((j: any) => j.id), [1])
  // characters that would break the filter are harmless
  const odd = await call(r.list.GET, "GET", undefined, "http://t/api/job-orders?q=" + encodeURIComponent("a,b(c)%"))
  assert.equal(odd.status, 200)
})

test("PATCH ids: only numbers or numeric strings; sales order must exist", async () => {
  const db = make()
  db.tables.sales_orders = [{ so_id: 7 }]
  useDb(db)
  const r = await load()
  const patch = (body: any) => call(withCtx(r.one.PATCH, "1"), "PATCH", body)
  assert.equal((await patch({ siteId: true })).status, 400)
  assert.equal((await patch({ siteId: "1abc" })).status, 400)
  assert.equal((await patch({ salesOrderId: true })).status, 400)
  assert.equal((await patch({ salesOrderId: 99 })).status, 400)
  const ok = await patch({ salesOrderId: "7", siteId: 1 })
  assert.equal(ok.status, 200)
  assert.equal(ok.body.job.sales_order_id, 7)
  const cleared = await patch({ salesOrderId: null })
  assert.equal(cleared.body.job.sales_order_id, null)
})

test("owner A: POST /api/job-orders/[id]/close closes or cancels with a reason", async () => {
  const db = make()
  useDb(db)
  const { POST } = await import("../../app/api/job-orders/[id]/close/route")
  assert.equal((await call(withCtx(POST, "2"), "POST", { to: "cancelled" })).status, 400)
  assert.equal((await call(withCtx(POST, "2"), "POST", { to: "cancelled", reason: "duplicate" })).status, 200)
  assert.equal(db.tables.job_orders.find((j: any) => j.id === 2).status, "cancelled")
  assert.equal((await call(withCtx(POST, "2"), "POST", { to: "closed", reason: "again" })).status, 409)
  assert.equal((await call(withCtx(POST, "77"), "POST", { to: "closed", reason: "x" })).status, 404)
  assert.equal((await call(withCtx(POST, "x"), "POST", { to: "closed", reason: "x" })).status, 400)
  // covered by the /api/job-orders rule: maintenance may, accountant may not
  const rule = ruleFor("/api/job-orders/1/close")
  assert.ok(rule)
  assert.equal(allows(rule!, "POST", ["maintenance"]), true)
  assert.equal(allows(rule!, "POST", ["accountant"]), false)
})

test("owner A: the order page has Close job and Cancel job, each with a required reason and a confirm step", () => {
  const fs = require("node:fs") as typeof import("node:fs")
  const path = require("node:path") as typeof import("node:path")
  const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
  const src = fs.readFileSync(path.join(REPO, "components/job-orders/order-page.tsx"), "utf8")
  assert.match(src, /t\("jobs\.close-job"\)/)
  assert.match(src, /t\("jobs\.cancel-job"\)/)
  assert.match(src, /\/api\/job-orders\/\$\{jobId\}\/close/)
  assert.match(src, /AlertDialog/, "confirm step")
  assert.match(src, /reason\.trim\(\)/, "the confirm button needs a reason")
})

test("job page: the office can record a worker's answer (accepted / can't go with a reason) without WhatsApp", async () => {
  const fs = await import("node:fs")
  const src = fs.readFileSync(`${process.env.REPO_ROOT}/components/job-orders/order-page.tsx`, "utf8")
  assert.ok(src.includes("/api/job-orders/assignments/${assignmentId}"))
  assert.ok(/method: "PATCH", body: \{ answer, reason/.test(src))
  assert.ok(src.includes('answer === "declined" && !declineWhy.trim()'), "no decline without a reason")
  assert.ok(src.includes("!ended && a.answer"), "hidden on closed / cancelled jobs")
  useDb(make())
  const r = await load()
  const answer = withCtx(r.answer.PATCH, "1")
  assert.equal((await call(answer, "PATCH", { answer: "declined" })).status, 400)
  assert.equal((await call(answer, "PATCH", { answer: "accepted" })).status, 200)
})
