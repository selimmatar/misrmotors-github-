// Maintenance job orders A2b, Task 2: إذن صرف — the accountant's numbered cash advance to a worker, and its A5 print.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { esNumber, nextEsNumber } from "../job-orders/numbers"
import { advanceBalance, listAdvances, makeAdvance } from "../job-orders/advances"
import { advancePrintHtml } from "../job-orders/advance-print-html"
import { advancesStatus } from "../job-orders/advance-access"
import { RULES, allows, ruleFor } from "../auth/permissions"
import { navItemsWithJobOrders } from "../auth/role-nav"
import { groupFor } from "../nav-groups"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")
const I18N = read("lib/i18n-context.tsx")
const AR_AT = I18N.indexOf("\n  ar: {")
const EN_SRC = I18N.slice(I18N.indexOf("\n  en: {"), AR_AT)
const AR_SRC = I18N.slice(AR_AT)

const actor = { id: 9, name: "Mona" }
const make = (live = true) =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: live ? "true" : "false" }],
    hr_employees: [
      { employee_id: 3, full_name: "Ahmed Ali" },
      { employee_id: 4, full_name: "Omar Hassan" },
    ],
    job_orders: [
      { id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" },
      { id: 6, created_at: "2026-11-21T08:00:00Z", job_number: "JOB-2026-0006", customer_id: 1, status: "waiting_parts" },
      { id: 7, created_at: "2026-11-22T08:00:00Z", job_number: "JOB-2026-0007", customer_id: 1, status: "closed" },
      { id: 8, created_at: "2026-11-23T08:00:00Z", job_number: "JOB-2026-0008", customer_id: 1, status: "assigned" },
      { id: 10, created_at: "2026-11-24T08:00:00Z", job_number: "JOB-2026-0010", customer_id: 1, status: "assigned" },
    ],
    job_order_assignments: [
      { id: 1, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
      { id: 2, job_id: 6, employee_id: 3, visit_date: "2026-11-28", answer: "pending" },
      { id: 3, job_id: 7, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
      { id: 4, job_id: 8, employee_id: 4, visit_date: "2026-11-28", answer: "accepted" },
      { id: 5, job_id: 10, employee_id: 3, visit_date: "2026-11-28", answer: "declined" },
    ],
    job_order_advances: [],
    job_order_advance_jobs: [],
    job_order_advance_payments: [],
    job_order_purchases: [],
    job_order_purchase_lines: [],
    job_order_events: [],
  }) as any

const good = { workerId: 3, jobIds: [5, 6], amount: 1500, reason: "parts" as const, note: "belts" }

test("ES numbers: four digits, one running series, no year", async () => {
  assert.equal(esNumber(1), "ES-0001")
  assert.equal(esNumber(42), "ES-0042")
  const db = new FakeDb({ job_order_advances: [{ id: 1, es_number: "ES-0007" }, { id: 2, es_number: "ES-0003" }, { id: 3, es_number: "OLD-99" }] }) as any
  assert.equal(await nextEsNumber(db), "ES-0008")
  assert.equal(await nextEsNumber(new FakeDb({ job_order_advances: [] }) as any), "ES-0001")
})

test("nextEsNumber still finds the top after 1000 advances (a read is capped at 1000 rows, like Supabase)", async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, es_number: esNumber(i + 1) }))
  const db = new FakeDb({ job_order_advances: rows }) as any
  // PostgREST max-rows: whatever the query asks, at most 1000 rows come back (in the order the query gives)
  const from = db.from.bind(db)
  db.from = (table: string) => {
    const q = from(table)
    const run = q.run.bind(q)
    q.run = async () => {
      const r = await run()
      return Array.isArray(r?.data) ? { ...r, data: r.data.slice(0, 1000) } : r
    }
    return q
  }
  assert.equal(await nextEsNumber(db), "ES-1201")
})

test("makeAdvance: worker 3 on jobs 5 and 6 → ES-0001, two link rows, two events", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, good)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.advance.es_number, "ES-0001")
  assert.equal(Number(r.advance.worker_id), 3)
  assert.equal(Number(r.advance.amount), 1500)
  assert.equal(r.advance.reason, "parts")
  assert.equal(r.advance.state, "open")
  assert.equal(Number(r.advance.made_by), 9)
  const links = db.tables.job_order_advance_jobs
  assert.deepEqual(links.map((l: any) => [Number(l.advance_id), Number(l.job_id)]).sort(), [[r.advance.id, 5], [r.advance.id, 6]])
  const events = db.tables.job_order_events.filter((e: any) => e.action === "advance_made")
  assert.deepEqual(events.map((e: any) => Number(e.job_id)).sort(), [5, 6])
  for (const e of events) assert.deepEqual(e.details, { es_number: "ES-0001", amount: 1500 })
  const again: any = await makeAdvance(db, actor, { ...good, jobIds: [5] })
  assert.equal(again.advance.es_number, "ES-0002")
})

test("makeAdvance refuses: closed job, job not assigned to the worker, amount 0, bad reason, no job", async () => {
  const db = make()
  const closed: any = await makeAdvance(db, actor, { ...good, jobIds: [5, 7] })
  assert.equal(closed.status, 409)
  const notHis: any = await makeAdvance(db, actor, { ...good, jobIds: [8] })
  assert.equal(notHis.status, 409)
  const declined: any = await makeAdvance(db, actor, { ...good, jobIds: [10] })
  assert.equal(declined.status, 409)
  assert.equal((await makeAdvance(db, actor, { ...good, amount: 0 }) as any).status, 400)
  assert.equal((await makeAdvance(db, actor, { ...good, amount: Number.NaN }) as any).status, 400)
  assert.equal((await makeAdvance(db, actor, { ...good, reason: "food" as any }) as any).status, 400)
  assert.equal((await makeAdvance(db, actor, { ...good, jobIds: [] }) as any).status, 400)
  assert.ok(closed.errorAr && notHis.errorAr)
  // nothing was written by a refused advance
  assert.equal(db.tables.job_order_advances.length, 0)
  assert.equal(db.tables.job_order_advance_jobs.length, 0)
})

test("advanceBalance: no purchases → nothing spent, all left", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, good)
  assert.deepEqual(await advanceBalance(db, r.advance.id), { amount: 1500, spent: 0, returned: 0, companyPaid: 0, left: 1500, owedToWorker: 0 })
})

test("listAdvances: worker name, job numbers and balance", async () => {
  const db = make()
  await makeAdvance(db, actor, good)
  const rows: any[] = await listAdvances(db, { state: "open" })
  assert.equal(rows.length, 1)
  assert.equal(rows[0].es_number, "ES-0001")
  assert.equal(rows[0].workerName, "Ahmed Ali")
  assert.deepEqual(rows[0].jobNumbers, ["JOB-2026-0005", "JOB-2026-0006"])
  assert.equal(rows[0].balance.left, 1500)
  assert.deepEqual(await listAdvances(db, { state: "settled" }), [])
})

const post = (roles: string, body: unknown = good) =>
  new Request("http://t/api/job-orders/advances", {
    method: "POST",
    headers: { "content-type": "application/json", "x-mm-roles": roles, "x-mm-user-id": "9", "x-mm-name": "Mona" },
    body: JSON.stringify(body),
  })
const get = (url: string, roles: string) => new Request(url, { headers: { "x-mm-roles": roles, "x-mm-user-id": "9" } })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

test("route POST: accountant 200, maintenance 403, sales-rep 403", async () => {
  useDb(make())
  const route = await import("../../app/api/job-orders/advances/route")
  const ok = await route.POST(post("accountant"))
  assert.equal(ok.status, 200)
  assert.equal((await ok.json()).advance.es_number, "ES-0001")
  assert.equal((await route.POST(post("maintenance"))).status, 403)
  assert.equal((await route.POST(post("sales-rep"))).status, 403)
})

test("route POST while dark: accountant 404, ceo 200; everyone else 404 while dark", async () => {
  useDb(make(false))
  const route = await import("../../app/api/job-orders/advances/route")
  assert.equal((await route.POST(post("accountant"))).status, 404)
  assert.equal((await route.POST(post("sales-rep"))).status, 404)
  assert.equal((await route.GET(get("http://t/api/job-orders/advances", "maintenance"))).status, 404)
  assert.equal((await route.GET(get("http://t/api/job-orders/advances", "accountant"))).status, 404)
  assert.equal((await route.POST(post("ceo"))).status, 200)
})

test("advancesStatus: no roles at all passes only while logins are off", async () => {
  const was = process.env.AUTH_MODE
  try {
    for (const mode of ["on", "test"]) {
      process.env.AUTH_MODE = mode
      assert.equal(await advancesStatus(make(true), [], "write"), 403, mode)
      assert.equal(await advancesStatus(make(false), [], "read"), 404, mode)
    }
    process.env.AUTH_MODE = "off"
    assert.equal(await advancesStatus(make(true), [], "write"), 200)
    assert.equal(await advancesStatus(make(false), [], "write"), 404)
  } finally {
    if (was === undefined) delete process.env.AUTH_MODE
    else process.env.AUTH_MODE = was
  }
})

test("route GET: the list for accountant and maintenance (read), refused for sales-rep; one advance and its print", async () => {
  const db = make()
  await makeAdvance(db, actor, good)
  useDb(db)
  const list = await import("../../app/api/job-orders/advances/route")
  for (const role of ["accountant", "maintenance", "ceo"]) {
    const r = await list.GET(get("http://t/api/job-orders/advances?state=open", role))
    assert.equal(r.status, 200, role)
    assert.equal((await r.json()).advances.length, 1)
  }
  assert.equal((await list.GET(get("http://t/api/job-orders/advances", "sales-rep"))).status, 403)
  // the pick list: each worker with the open jobs they are on (closed and declined jobs left out)
  const pick = await (await list.GET(get("http://t/api/job-orders/advances?view=pick", "accountant"))).json()
  const ahmed = pick.workers.find((w: any) => w.id === 3)
  assert.deepEqual(ahmed.jobs.map((j: any) => j.jobNumber), ["JOB-2026-0005", "JOB-2026-0006"])
  const live = await (await list.GET(get("http://t/api/job-orders/advances?view=live", "accountant"))).json()
  assert.equal(live.live, true)

  const one = await import("../../app/api/job-orders/advances/[id]/route")
  const r1 = await one.GET(get("http://t/api/job-orders/advances/1", "accountant"), ctx("1"))
  assert.equal(r1.status, 200)
  assert.equal((await r1.json()).advance.es_number, "ES-0001")
  assert.equal((await one.GET(get("http://t/api/job-orders/advances/99", "accountant"), ctx("99"))).status, 404)

  const pr = await import("../../app/api/job-orders/advances/[id]/print/route")
  const p = await pr.GET(get("http://t/api/job-orders/advances/1/print", "accountant"), ctx("1"))
  assert.equal(p.status, 200)
  assert.match(await p.text(), /ES-0001/)
  assert.equal((await pr.GET(get("http://t/api/job-orders/advances/1/print", "sales-rep"), ctx("1"))).status, 403)
})

test("permissions: the advances rule exists, comes before /api/job-orders, read accountant+maintenance, write accountant", () => {
  const at = RULES.findIndex((r) => r.prefix === "/api/job-orders/advances")
  const jobs = RULES.findIndex((r) => r.prefix === "/api/job-orders")
  assert.ok(at >= 0 && jobs >= 0 && at < jobs)
  const rule = ruleFor("/api/job-orders/advances/12/print")!
  assert.equal(rule.prefix, "/api/job-orders/advances")
  assert.ok(allows(rule, "GET", ["accountant"]))
  assert.ok(allows(rule, "GET", ["maintenance"]))
  assert.ok(allows(rule, "POST", ["accountant"]))
  assert.equal(allows(rule, "POST", ["maintenance"]), false)
  assert.equal(allows(rule, "GET", ["sales-rep"]), false)
  // the rest of job orders stays closed to the accountant
  assert.equal(allows(ruleFor("/api/job-orders/lookups")!, "GET", ["accountant"]), false)
})

test("print: إذن صرف ES-0001, amount, job numbers, worker, signature line, A5", () => {
  const html = advancePrintHtml({
    advance: { es_number: "ES-0001", amount: 1500, reason: "parts", note: "<b>belts</b>", created_at: "2026-11-30T09:00:00Z" },
    workerName: "Ahmed Ali",
    jobNumbers: ["JOB-2026-0005", "JOB-2026-0006"],
    madeByName: "Mona",
    logoDataUri: "",
  })
  for (const s of ["إذن صرف", "ES-0001", "1,500.00", "JOB-2026-0005", "JOB-2026-0006", "Ahmed Ali", "توقيع المستلم", "@page { size: A5"]) {
    assert.ok(html.includes(s), s)
  }
  assert.ok(!html.includes("<b>belts</b>"), "the note is escaped")
})

test("menu: the advances screen for ceo/admin always, accountant only when live, nobody else", () => {
  const ids = (roles: any[], live: boolean) => navItemsWithJobOrders(roles, live).map((i) => i.id)
  for (const live of [false, true]) {
    assert.ok(ids(["ceo"], live).includes("job-advances"))
    assert.ok(ids(["admin"], live).includes("job-advances"))
    for (const r of ["sales-rep", "warehouse-rep", "po-rep", "shipment", "maintenance"]) assert.equal(ids([r], live).includes("job-advances"), false, r)
  }
  assert.equal(ids(["accountant"], false).includes("job-advances"), false)
  assert.ok(ids(["accountant"], true).includes("job-advances"))
  assert.equal(ids(["accountant"], true).includes("job-orders"), false)
  assert.equal(groupFor("job-advances"), "finance")
  const dash = read("components/dashboard/dashboard.tsx")
  assert.match(dash, /\| "job-advances"/)
  assert.match(dash, /activeModule === "job-advances"/)
})

test("every t() in the advances screen has EN and AR keys; worker pages import nothing about advances", () => {
  const screen = read("components/job-orders/advances-screen.tsx")
  const keys = [...screen.matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1])
  assert.ok(keys.length > 10, "screen is translated")
  for (const k of [...keys, "module.job-advances", "jobs.event.advance_made", "advances.reason.parts", "advances.reason.transport", "advances.reason.other"]) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
  const files = ["app/m/[secret]/page.tsx", ...fs.readdirSync(path.join(REPO, "components/worker-upload")).map((f) => `components/worker-upload/${f}`)]
  for (const f of files) assert.doesNotMatch(read(f), /advances|advance-print/, f)
})
