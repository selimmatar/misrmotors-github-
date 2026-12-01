// Maintenance job orders A2b, Task 2: إذن صرف — the accountant's numbered cash advance to a worker, and its A5 print.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { esNumber, nextEsNumber } from "../job-orders/numbers"
import { advanceBalance, listAdvances, makeAdvance, recordAdvancePayment, settleAdvance, workersWithOpenJobs } from "../job-orders/advances"
import { confirmPurchase, correctPurchase, makePurchase } from "../job-orders/purchases"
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

test("makeAdvance refuses: closed job, job not assigned to the worker, amount 0, bad reason", async () => {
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
  assert.ok(closed.errorAr && notHis.errorAr)
  // nothing was written by a refused advance
  assert.equal(db.tables.job_order_advances.length, 0)
  assert.equal(db.tables.job_order_advance_jobs.length, 0)
})

test("advanceBalance: no purchases → nothing spent, all left", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, good)
  assert.deepEqual(await advanceBalance(db, r.advance.id), { amount: 1500, spent: 0, spentNoJob: 0, returned: 0, companyPaid: 0, left: 1500, owedToWorker: 0 })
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

// ---- Task 5: settling the advance (leftover returned, or owed to the worker) ----

const buy = (advanceId: number, price: number, jobId = 5) => ({
  workerId: 3,
  advanceId,
  paidBy: "advance" as const,
  shop: "Shop",
  boughtOn: "2026-11-29",
  lines: [{ kind: "part" as const, name: "belt", quantity: 1, unitPrice: price }],
})
/** A purchase made and confirmed through the real path; returns the purchase. */
const bought = async (db: any, advanceId: number, price: number) => {
  const p: any = await makePurchase(db, actor, 5, buy(advanceId, price))
  assert.equal(p.ok, true, JSON.stringify(p))
  const c: any = await confirmPurchase(db, actor, p.purchase.id)
  assert.equal(c.ok, true, JSON.stringify(c))
  return p.purchase
}
const advanceOf = async (db: any, amount: number) => {
  const r: any = await makeAdvance(db, actor, { ...good, amount })
  assert.equal(r.ok, true, JSON.stringify(r))
  return r.advance.id as number
}

test("settle: advance 1000, confirmed purchases 1150 → owed 150; company_paid 150 → owed 0 → settle OK", async () => {
  const db = make()
  const id = await advanceOf(db, 1000)
  await bought(db, id, 700)
  await bought(db, id, 450)
  const b = await advanceBalance(db, id)
  assert.equal(b.spent, 1150)
  assert.equal(b.left, 0)
  assert.equal(b.owedToWorker, 150)
  // the worker cannot return money he does not hold, the company cannot pay more than it owes
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 1 })) as any).status, 400)
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "company_paid", amount: 150.01 })) as any).status, 400)
  // not settled yet: the company still owes 150
  assert.equal(((await settleAdvance(db, actor, id)) as any).status, 409)
  const paid: any = await recordAdvancePayment(db, actor, id, { kind: "company_paid", amount: 150, note: "cash" })
  assert.equal(paid.ok, true, JSON.stringify(paid))
  const row = db.tables.job_order_advance_payments.at(-1)
  assert.equal(row.kind, "company_paid")
  assert.equal(Number(row.amount), 150)
  assert.equal(Number(row.made_by), 9)
  assert.equal(row.note, "cash")
  assert.deepEqual(await advanceBalance(db, id), { amount: 1000, spent: 1150, spentNoJob: 0, returned: 0, companyPaid: 150, left: 0, owedToWorker: 0 })
  const s: any = await settleAdvance(db, actor, id)
  assert.equal(s.ok, true, JSON.stringify(s))
  const adv = db.tables.job_order_advances.find((a: any) => a.id === id)
  assert.equal(adv.state, "settled")
  assert.equal(Number(adv.settled_by), 9)
  assert.ok(adv.settled_at)
  // one event per linked job (5 and 6), for the payment and for the settle
  for (const action of ["advance_payment", "advance_settled"]) {
    const ev = db.tables.job_order_events.filter((e: any) => e.action === action)
    assert.deepEqual(ev.map((e: any) => Number(e.job_id)).sort(), [5, 6], action)
  }
  // settled: no more payments, no second settle, no purchase paid from it
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "company_paid", amount: 1 })) as any).status, 409)
  assert.equal(((await settleAdvance(db, actor, id)) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 5, buy(id, 10))) as any).status, 409)
})

test("settle: advance 1000, spent 700 → left 300; worker_returned 400 → 400 «المبلغ أكبر من المتبقي مع الفني»; 300 → settle OK", async () => {
  const db = make()
  const id = await advanceOf(db, 1000)
  await bought(db, id, 700)
  const b = await advanceBalance(db, id)
  assert.equal(b.left, 300)
  assert.equal(b.owedToWorker, 0)
  const over: any = await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 400 })
  assert.equal(over.status, 400)
  assert.equal(over.errorAr, "المبلغ أكبر من المتبقي مع الفني")
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "company_paid", amount: 1 })) as any).status, 400)
  assert.equal(db.tables.job_order_advance_payments.length, 0)
  assert.equal(((await settleAdvance(db, actor, id)) as any).status, 409)
  // in two parts: 100 then 200
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 100 })) as any).ok, true)
  assert.equal((await advanceBalance(db, id)).left, 200)
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 200 })) as any).ok, true)
  assert.deepEqual(await advanceBalance(db, id), { amount: 1000, spent: 700, spentNoJob: 0, returned: 300, companyPaid: 0, left: 0, owedToWorker: 0 })
  assert.equal(((await settleAdvance(db, actor, id)) as any).ok, true)
})

test("settle is refused while a purchase on the advance is still to be checked", async () => {
  const db = make()
  const id = await advanceOf(db, 500)
  await bought(db, id, 500)
  const waiting: any = await makePurchase(db, actor, 5, buy(id, 80))
  assert.equal(waiting.ok, true)
  // the unchecked purchase does not count yet: nothing left, nothing owed, but settling must wait for it
  const b = await advanceBalance(db, id)
  assert.equal(b.left, 0)
  assert.equal(b.owedToWorker, 0)
  const r: any = await settleAdvance(db, actor, id)
  assert.equal(r.status, 409)
  assert.ok(r.errorAr)
  assert.equal(db.tables.job_order_advances.find((a: any) => a.id === id).state, "open")
  await confirmPurchase(db, actor, waiting.purchase.id)
  assert.equal((await advanceBalance(db, id)).owedToWorker, 80)
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "company_paid", amount: 80 })) as any).ok, true)
  assert.equal(((await settleAdvance(db, actor, id)) as any).ok, true)
})

test("a confirmed 200 purchase corrected to 150: spent drops to 0 until the correction is confirmed, then 150", async () => {
  const db = make()
  const id = await advanceOf(db, 1000)
  const p = await bought(db, id, 200)
  assert.equal((await advanceBalance(db, id)).spent, 200)
  const { workerId: _w, ...fix } = buy(id, 150)
  const c: any = await correctPurchase(db, actor, p.id, fix)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal((await advanceBalance(db, id)).spent, 0)
  assert.equal(((await settleAdvance(db, actor, id)) as any).status, 409)
  await confirmPurchase(db, actor, c.purchase.id)
  const b = await advanceBalance(db, id)
  assert.equal(b.spent, 150)
  assert.equal(b.left, 850)
})

test("payments and settle: bad input 400, no advance 404, no signed-in user 403", async () => {
  const db = make()
  const id = await advanceOf(db, 1000)
  for (const bad of [
    { kind: "refund", amount: 10 },
    { kind: "worker_returned", amount: 0 },
    { kind: "worker_returned", amount: -5 },
    { kind: "worker_returned", amount: Number.NaN },
    { kind: "worker_returned", amount: 10, note: "x".repeat(501) },
  ]) {
    assert.equal(((await recordAdvancePayment(db, actor, id, bad as any)) as any).status, 400, JSON.stringify(bad))
  }
  assert.equal(((await recordAdvancePayment(db, actor, 99, { kind: "worker_returned", amount: 10 })) as any).status, 404)
  assert.equal(((await settleAdvance(db, actor, 99)) as any).status, 404)
  const nobody = { id: null, name: "" } as any
  assert.equal(((await recordAdvancePayment(db, nobody, id, { kind: "worker_returned", amount: 10 })) as any).status, 403)
  assert.equal(db.tables.job_order_advance_payments.length, 0)
  assert.equal(((await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 1000 })) as any).ok, true)
  assert.equal(((await settleAdvance(db, nobody, id)) as any).status, 403)
  assert.equal(db.tables.job_order_advances.find((a: any) => a.id === id).state, "open")
})

test("settle that finds a payment landed in between puts the advance back to open (409)", async () => {
  const db = make()
  const id = await advanceOf(db, 100)
  await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 100 })
  // a purchase confirmed right after settle's first check (another request), seen by its re-check
  const from = db.from.bind(db)
  let sneaked = false
  db.from = (table: string) => {
    const q = from(table)
    if (table === "job_order_advances" && !sneaked) {
      const update = q.update.bind(q)
      q.update = (vals: any) => {
        if (vals?.state === "settled") {
          sneaked = true
          db.tables.job_order_purchases.push({ id: 900, pur_number: "PUR-X", job_id: 5, worker_id: 3, advance_id: id, paid_by: "advance", state: "to_check", made_by: 9 })
        }
        return update(vals)
      }
    }
    return q
  }
  const r: any = await settleAdvance(db, actor, id)
  assert.equal(sneaked, true)
  assert.equal(r.status, 409)
  assert.equal(db.tables.job_order_advances.find((a: any) => a.id === id).state, "open")
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "advance_settled").length, 0)
})

const patch = (roles: string, body: unknown) =>
  new Request("http://t/api/job-orders/advances/1", {
    method: "PATCH",
    headers: { "content-type": "application/json", "x-mm-roles": roles, "x-mm-user-id": "9", "x-mm-name": "Mona" },
    body: JSON.stringify(body),
  })

test("route PATCH: payment and settle for the accountant; maintenance 403; dark 404; unknown action 400", async () => {
  const db = make()
  await makeAdvance(db, actor, { ...good, amount: 300 })
  useDb(db)
  const one = await import("../../app/api/job-orders/advances/[id]/route")
  assert.equal((await one.PATCH(patch("maintenance", { action: "settle" }), ctx("1"))).status, 403)
  assert.equal((await one.PATCH(patch("accountant", { action: "nope" }), ctx("1"))).status, 400)
  assert.equal((await one.PATCH(patch("accountant", { action: "settle" }), ctx("1"))).status, 409)
  const pay = await one.PATCH(patch("accountant", { action: "payment", kind: "worker_returned", amount: 300 }), ctx("1"))
  assert.equal(pay.status, 200)
  assert.equal((await pay.json()).advance.balance.left, 0)
  const set = await one.PATCH(patch("accountant", { action: "settle" }), ctx("1"))
  assert.equal(set.status, 200)
  assert.equal((await set.json()).advance.state, "settled")
  assert.equal((await one.PATCH(patch("accountant", { action: "settle" }), ctx("99"))).status, 404)
  useDb(make(false))
  assert.equal((await one.PATCH(patch("accountant", { action: "settle" }), ctx("1"))).status, 404)
  // the middleware lets the accountant write here (PATCH), not the maintenance manager
  const rule = ruleFor("/api/job-orders/advances/1")!
  assert.ok(allows(rule, "PATCH", ["accountant"]))
  assert.equal(allows(rule, "PATCH", ["maintenance"]), false)
})

test("the settle screen: labels, buttons and the new events have EN and AR keys, in the brief's words", () => {
  const screen = read("components/job-orders/advances-screen.tsx")
  for (const k of ["advances.left-with-worker", "advances.owed-to-worker", "advances.take-back", "advances.pay-worker", "advances.settle"]) {
    assert.ok(screen.includes(`t("${k}"`), k)
  }
  for (const [k, ar] of [
    ["advances.left-with-worker", "متبقي مع الفني"],
    ["advances.owed-to-worker", "الشركة مدينة للفني"],
    ["advances.take-back", "استلام الباقي"],
    ["advances.pay-worker", "صرف للفني"],
    ["advances.settle", "تسوية"],
  ]) {
    assert.ok(AR_SRC.includes(`"${k}": "${ar}"`), `AR ${k}`)
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
  }
  for (const k of ["jobs.event.advance_payment", "jobs.event.advance_settled"]) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
  const shared = read("components/job-orders/shared.ts")
  assert.match(shared, /advance_payment: "jobs\.event\.advance_payment"/)
  assert.match(shared, /advance_settled: "jobs\.event\.advance_settled"/)
})

test("fix 1: a confirmed purchase on a settled advance cannot be corrected (not even to paid by the company)", async () => {
  const db = make()
  const id = await advanceOf(db, 200)
  const p = await bought(db, id, 200)
  assert.equal(((await settleAdvance(db, actor, id)) as any).ok, true)
  const { workerId: _w, advanceId: _a, ...rest } = buy(id, 150)
  for (const fix of [{ ...rest, paidBy: "company" as const, advanceId: null }, { ...rest, advanceId: id }]) {
    const r: any = await correctPurchase(db, actor, p.id, fix)
    assert.equal(r.status, 409, JSON.stringify(r))
    assert.ok(r.errorAr)
  }
  assert.equal(db.tables.job_order_purchases.find((x: any) => x.id === p.id).state, "confirmed")
  assert.equal(db.tables.job_order_purchases.length, 1)
  assert.deepEqual(await advanceBalance(db, id), { amount: 200, spent: 200, spentNoJob: 0, returned: 0, companyPaid: 0, left: 0, owedToWorker: 0 })
})

test("fix 2: settle re-check fails and the reopen update errors → 500 (state uncertain)", async () => {
  const db = make()
  const id = await advanceOf(db, 100)
  await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 100 })
  const from = db.from.bind(db)
  db.from = (table: string) => {
    const q = from(table)
    if (table === "job_order_advances") {
      const update = q.update.bind(q)
      q.update = (vals: any) => {
        if (vals?.state === "settled") {
          db.tables.job_order_purchases.push({ id: 901, pur_number: "PUR-Y", job_id: 5, worker_id: 3, advance_id: id, paid_by: "advance", state: "to_check", made_by: 9 })
        }
        if (vals?.state === "open" && vals?.settled_by === null) {
          const broken: any = { eq: () => broken, select: () => broken, then: (ok: any) => ok({ data: null, error: { message: "boom" } }) }
          return broken
        }
        return update(vals)
      }
    }
    return q
  }
  const r: any = await settleAdvance(db, actor, id)
  assert.equal(r.status, 500, JSON.stringify(r))
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "advance_settled").length, 0)
})

// ---- Owner 2026-12-01: an إذن صرف without a job, closed by «مصروف» with a note; reason «قطع غيار ومواصلات» ----

test("no job: makeAdvance with no jobs (or jobIds left out) → saved, no link rows, no job events; any worker", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, { workerId: 4, jobIds: [], amount: 300, reason: "other", note: "office" })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.advance.es_number, "ES-0001")
  const r2: any = await makeAdvance(db, actor, { workerId: 3, amount: 200, reason: "transport" } as any)
  assert.equal(r2.ok, true, JSON.stringify(r2))
  assert.equal(db.tables.job_order_advance_jobs.length, 0)
  assert.equal(db.tables.job_order_events.length, 0)
  const rows: any[] = await listAdvances(db, { state: "open" })
  assert.deepEqual(rows.map((x) => x.jobNumbers), [[], []])
})

test("reason «parts_transport» is accepted and prints as «قطع غيار ومواصلات»", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, { ...good, reason: "parts_transport" as any })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(r.advance.reason, "parts_transport")
  const html = advancePrintHtml({
    advance: { es_number: "ES-0001", amount: 100, reason: "parts_transport", note: null, created_at: null },
    workerName: "Ahmed Ali",
    jobNumbers: [],
    logoDataUri: "",
  })
  assert.ok(html.includes("قطع غيار ومواصلات"))
  assert.ok(html.includes("بدون أمر شغل"), "a slip with no job says so")
  for (const k of ["advances.reason.parts_transport", "advances.no-job", "advances.spend", "advances.spent-no-job", "advances.spend-note"]) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
  assert.ok(AR_SRC.includes(`"advances.reason.parts_transport": "قطع غيار ومواصلات"`))
})

test("no job: «spent» 600 with a note → left 900; spent needs a note and cannot pass what is left; then return 900 → settle OK", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, { workerId: 4, jobIds: [], amount: 1500, reason: "other" })
  const id = r.advance.id
  const noNote: any = await recordAdvancePayment(db, actor, id, { kind: "spent" as any, amount: 600 })
  assert.equal(noNote.status, 400)
  assert.ok(noNote.errorAr)
  const tooMuch: any = await recordAdvancePayment(db, actor, id, { kind: "spent" as any, amount: 1600, note: "x" })
  assert.equal(tooMuch.status, 400)
  const ok: any = await recordAdvancePayment(db, actor, id, { kind: "spent" as any, amount: 600, note: "office supplies" })
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.deepEqual(ok.balance, { amount: 1500, spent: 0, spentNoJob: 600, returned: 0, companyPaid: 0, left: 900, owedToWorker: 0 })
  assert.equal(db.tables.job_order_advance_payments[0].note, "office supplies")
  assert.equal((await settleAdvance(db, actor, id) as any).status, 409)
  assert.equal((await recordAdvancePayment(db, actor, id, { kind: "worker_returned", amount: 900 }) as any).ok, true)
  assert.equal((await settleAdvance(db, actor, id) as any).ok, true)
})

test("«spent» is refused on an advance linked to a job: that spending goes in as receipts on the job", async () => {
  const db = make()
  const r: any = await makeAdvance(db, actor, good)
  const res: any = await recordAdvancePayment(db, actor, r.advance.id, { kind: "spent" as any, amount: 100, note: "x" })
  assert.equal(res.status, 409)
  assert.ok(res.errorAr)
  assert.equal(db.tables.job_order_advance_payments.length, 0)
})

test("the form's worker list: every active field worker, even with no open job; workers on open jobs keep their jobs", async () => {
  const db = make()
  db.tables.departments = [{ department_id: 1, department_name: "Operations" }, { department_id: 2, department_name: "Sales" }]
  db.tables.hr_employees.push(
    { employee_id: 11, full_name: "Karim Field", department_id: 1, employment_status: "active" },
    { employee_id: 12, full_name: "Sara Sales", department_id: 2, employment_status: "active" },
    { employee_id: 13, full_name: "Old Field", department_id: 1, employment_status: "terminated" },
  )
  const list: any[] = await workersWithOpenJobs(db)
  const byId = new Map(list.map((w) => [w.id, w]))
  assert.deepEqual(byId.get(11)?.jobs, [])
  assert.equal(byId.has(12), false)
  assert.equal(byId.has(13), false)
  assert.deepEqual(byId.get(3)?.jobs.map((j: any) => j.id), [5, 6])
})

test("history: each advance lists its payments (kind, amount, note, date, who), oldest first; the screen shows them", async () => {
  const db = make()
  db.tables.users = [{ user_id: 9, full_name: "Mona Accountant" }]
  const r: any = await makeAdvance(db, actor, { workerId: 4, jobIds: [], amount: 1000, reason: "other", note: "office" })
  await recordAdvancePayment(db, actor, r.advance.id, { kind: "spent" as any, amount: 600, note: "printer ink" })
  await recordAdvancePayment(db, actor, r.advance.id, { kind: "worker_returned", amount: 400 })
  const [row]: any[] = await listAdvances(db, { state: "open" })
  assert.equal(row.note, "office")
  assert.deepEqual(
    row.history.map((h: any) => [h.kind, h.amount, h.note, h.byName]),
    [["spent", 600, "printer ink", "Mona Accountant"], ["worker_returned", 400, null, "Mona Accountant"]],
  )
  assert.ok(row.history.every((h: any) => typeof h.at === "string"))
  const screen = read("components/job-orders/advances-screen.tsx")
  assert.match(screen, /history/)
  // hidden until «التفاصيل» is pressed (owner 2026-12-01: the notes under every row crowded the list)
  assert.match(screen, /openDetails\.has\(a\.id\) && <HistoryRow/)
  for (const k of ["advances.history", "advances.details", "advances.kind.spent", "advances.kind.worker_returned", "advances.kind.company_paid"]) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
})
