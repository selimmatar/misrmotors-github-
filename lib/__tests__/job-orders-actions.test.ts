// Maintenance job orders A1: open, assign, answer, needs attention.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { openJob, assignWorkers, answerAssignment, needsAttention } from "../job-orders/actions"

const actor = { id: 1, name: "Sara" }
const NOW = new Date("2026-11-29T12:00:00Z")
const ago = (ms: number) => new Date(NOW.getTime() - ms).toISOString()
const DAY = 86_400_000
const make = (seed: Record<string, any[]> = {}) =>
  new FakeDb({
    customers: [{ customer_id: 1 }, { customer_id: 2 }],
    hr_employees: [1, 2, 3, 4, 5].map((employee_id) => ({ employee_id })),
    ...seed,
  }) as any

test("open job creates the site and a JOB number", async () => {
  const db = make()
  const r: any = await openJob(db, actor, { customerId: 1, site: { name: "Factory", zone: "far" }, machine: "Pump" }, { now: NOW })
  assert.equal(r.ok, true)
  assert.equal(r.job.job_number, "JOB-2026-0001")
  assert.equal(r.job.status, "open")
  assert.equal(db.tables.customer_sites.length, 1)
  assert.equal(db.tables.customer_sites[0].zone, "far")
  assert.equal(r.job.site_id, db.tables.customer_sites[0].id)
  assert.deepEqual(db.tables.job_order_events.map((e: any) => e.action), ["opened"])
  const r2: any = await openJob(db, actor, { customerId: 1 }, { now: NOW })
  assert.equal(r2.job.job_number, "JOB-2026-0002")
})

test("site must belong to the customer", async () => {
  const db = make({ customer_sites: [{ id: 9, customer_id: 2, name: "X" }] })
  const bad: any = await openJob(db, actor, { customerId: 1, siteId: 9 }, { now: NOW })
  assert.equal(bad.ok, false)
  assert.equal(bad.status, 400)
  const good: any = await openJob(db, actor, { customerId: 2, siteId: 9 }, { now: NOW })
  assert.equal(good.ok, true)
  assert.equal((await openJob(db, actor, { customerId: 99 }, { now: NOW }) as any).status, 404)
})

test("repeat within 30 days is flagged", async () => {
  for (const [daysAgo, expected] of [[10, 7], [40, null]] as const) {
    const db = make({
      job_orders: [{ id: 7, job_number: "JOB-2026-0007", customer_id: 1, machine: "compressor #2", status: "closed", created_at: ago(90 * DAY), updated_at: ago(daysAgo * DAY) }],
    })
    const r: any = await openJob(db, actor, { customerId: 1, machine: " Compressor  #2" }, { now: NOW })
    assert.equal(r.job.repeat_of, expected)
  }
})

test("repeat window follows the job_repeat_days setting", async () => {
  const db = make({
    company_settings: [{ setting_key: "job_repeat_days", setting_value: "60" }],
    job_orders: [{ id: 7, job_number: "JOB-2026-0007", customer_id: 1, machine: "pump", status: "fixed", updated_at: ago(40 * DAY) }],
  })
  assert.equal(((await openJob(db, actor, { customerId: 1, machine: "Pump" }, { now: NOW })) as any).job.repeat_of, 7)
  db.tables.company_settings[0].setting_value = "abc"
  assert.equal(((await openJob(db, actor, { customerId: 1, machine: "Pump" }, { now: NOW })) as any).job.repeat_of, null)
})

test("assign takes 1 to 4 known workers", async () => {
  const db = make({
    job_orders: [
      { id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "open" },
      { id: 2, job_number: "JOB-2026-0002", customer_id: 1, status: "cancelled" },
    ],
  })
  const date = "2026-12-01"
  assert.equal(((await assignWorkers(db, actor, 1, { employeeIds: [1, 2, 3, 4, 5], visitDate: date })) as any).status, 400)
  assert.equal(((await assignWorkers(db, actor, 1, { employeeIds: [], visitDate: date })) as any).status, 400)
  assert.equal(((await assignWorkers(db, actor, 1, { employeeIds: [1, 1], visitDate: date })) as any).status, 400)
  assert.equal(((await assignWorkers(db, actor, 1, { employeeIds: [1, 77], visitDate: date })) as any).status, 400)
  assert.equal(((await assignWorkers(db, actor, 2, { employeeIds: [1], visitDate: date })) as any).status, 409)
  assert.equal((db.tables.job_order_assignments || []).length, 0)
  const ok: any = await assignWorkers(db, actor, 1, { employeeIds: [1, 2], visitDate: date })
  assert.equal(ok.ok, true)
  assert.equal(ok.assignments.length, 2)
  assert.equal(db.tables.job_orders[0].status, "assigned")
  assert.deepEqual(db.tables.job_order_events.map((e: any) => e.action), ["assigned"])
})

test("declining needs a reason", async () => {
  const db = make({
    job_orders: [{ id: 1, status: "assigned" }],
    job_order_assignments: [{ id: 5, job_id: 1, employee_id: 1, answer: "pending" }],
  })
  assert.equal(((await answerAssignment(db, actor, 5, "declined")) as any).status, 400)
  assert.equal(((await answerAssignment(db, actor, 5, "declined", "  ")) as any).status, 400)
  const r: any = await answerAssignment(db, actor, 5, "declined", "sick")
  assert.equal(r.ok, true)
  assert.equal(db.tables.job_order_assignments[0].decline_reason, "sick")
  const a: any = await answerAssignment(db, actor, 5, "accepted")
  assert.equal(a.assignment.answer, "accepted")
  assert.equal(a.assignment.decline_reason, null)
  assert.equal(((await answerAssignment(db, actor, 99, "accepted")) as any).status, 404)
})

test("needs attention lists jobs unassigned for over an hour", async () => {
  const db = make({
    job_orders: [
      { id: 1, status: "open", created_at: ago(61 * 60_000) },
      { id: 2, status: "open", created_at: ago(59 * 60_000) },
      { id: 3, status: "assigned", created_at: ago(5 * 3600_000) },
    ],
    job_order_slip_drafts: [{ id: 1, status: "to_check" }, { id: 2, status: "confirmed" }],
    job_order_assignments: [{ id: 1, answer: "declined" }, { id: 2, answer: "pending" }],
  })
  const r = await needsAttention(db, NOW)
  assert.deepEqual(r.unassigned.map((j) => j.id), [1])
  assert.equal(r.slipsToCheck, 1)
  assert.deepEqual(r.declined.map((a) => a.id), [1])
})

test("assign: a failed status update is an error and logs no event", async () => {
  const db = make({ job_orders: [{ id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "open" }] })
  db.failOn["job_orders:update"] = "boom"
  const r: any = await assignWorkers(db, actor, 1, { employeeIds: [1], visitDate: "2026-12-01" })
  assert.equal(r.ok, false)
  assert.equal(r.status, 500)
  assert.equal((db.tables.job_order_events || []).length, 0)
})

test("open job: a failed number read answers 500 and leaves no orphan site", async () => {
  const db = make()
  db.failOn["job_orders:select"] = "boom"
  const r: any = await openJob(db, actor, { customerId: 1, site: { name: "Factory" } }, { now: NOW })
  assert.equal(r.ok, false)
  assert.equal(r.status, 500)
  assert.equal(db.tables.customer_sites.length, 0)
  assert.equal((db.tables.job_order_events || []).length, 0)
})

test("needs attention: a decline stops counting when the job was reassigned or closed; otherwise it stays", async () => {
  const db = make({
    job_orders: [
      { id: 1, status: "assigned", created_at: ago(5 * 3600_000) }, // reassigned later (accepted)
      { id: 2, status: "assigned", created_at: ago(5 * 3600_000) }, // reassigned later (pending)
      { id: 3, status: "closed", created_at: ago(5 * 3600_000) },
      { id: 4, status: "cancelled", created_at: ago(5 * 3600_000) },
      { id: 5, status: "assigned", created_at: ago(5 * 3600_000) }, // still counted
      { id: 6, status: "assigned", created_at: ago(5 * 3600_000) }, // an accepted assignment came BEFORE the decline: still counted
    ],
    job_order_assignments: [
      { id: 1, job_id: 1, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
      { id: 2, job_id: 1, employee_id: 2, answer: "accepted", created_at: ago(3 * 3600_000) },
      { id: 3, job_id: 2, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
      { id: 4, job_id: 2, employee_id: 2, answer: "pending", created_at: ago(3 * 3600_000) },
      { id: 5, job_id: 3, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
      { id: 6, job_id: 4, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
      { id: 7, job_id: 5, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
      { id: 8, job_id: 6, employee_id: 2, answer: "accepted", created_at: ago(5 * 3600_000) },
      { id: 9, job_id: 6, employee_id: 1, answer: "declined", created_at: ago(4 * 3600_000) },
    ],
  })
  const r = await needsAttention(db, NOW)
  assert.deepEqual(r.declined.map((a) => a.id).sort(), [7, 9])
})

test("final fix 3: needs attention throws on any query error instead of showing nothing late", async () => {
  const seed = {
    job_orders: [{ id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "assigned", created_at: ago(2 * DAY) }],
    job_order_assignments: [{ id: 1, created_at: ago(DAY), job_id: 1, employee_id: 1, answer: "declined" }],
    job_order_slip_drafts: [{ id: 1, status: "to_check" }],
  }
  // job_orders is read twice (open list, then the declined jobs' status); job_order_assignments twice too
  const cases: [string, number][] = [
    ["job_orders:select", 0],
    ["job_order_slip_drafts:select", 0],
    ["job_order_assignments:select", 0],
    ["job_orders:select", 1],
    ["job_order_assignments:select", 1],
  ]
  for (const [key, after] of cases) {
    const db = make(seed)
    db.failOn[key] = "boom"
    db.failAfter[key] = after
    await assert.rejects(needsAttention(db, NOW), Error, `${key} after ${after}`)
  }
  assert.ok(await needsAttention(make(seed), NOW))
})

test("final fix 6: a database error is logged on the server, the person sees a generic message", async () => {
  const db = make({ job_orders: [{ id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "open" }] })
  db.failOn["job_orders:update"] = 'relation "secret_table" violates something'
  const logged: unknown[][] = []
  const orig = console.error
  console.error = (...a: unknown[]) => void logged.push(a)
  let r: any
  try {
    r = await assignWorkers(db, actor, 1, { employeeIds: [1], visitDate: "2026-12-01" })
  } finally {
    console.error = orig
  }
  assert.equal(r.ok, false)
  assert.equal(r.status, 500)
  assert.equal(r.error, "Could not save. Try again.")
  assert.equal(r.errorAr, "تعذر الحفظ. حاول مرة أخرى.")
  assert.ok(!JSON.stringify(r).includes("secret_table"), "no raw database text reaches the person")
  assert.ok(JSON.stringify(logged).includes("secret_table"), "the raw error is logged on the server")
  assert.deepEqual(Object.keys(r).sort(), ["error", "errorAr", "ok", "status"])
})

// ---- Owner decisions (2026-11-30): closing and cancelling ----

test("owner A: close or cancel needs a reason, records who/when/why and logs the event", async () => {
  const { closeJob } = await import("../job-orders/actions")
  for (const to of ["closed", "cancelled"] as const) {
    const db = make({ job_orders: [{ id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "waiting_parts" }] })
    assert.equal(((await closeJob(db, actor, 1, { to, reason: "   " })) as any).status, 400)
    assert.equal(db.tables.job_orders[0].status, "waiting_parts")
    const r: any = await closeJob(db, actor, 1, { to, reason: "  customer sold the machine " })
    assert.equal(r.ok, true, to)
    const job = db.tables.job_orders[0]
    assert.equal(job.status, to)
    assert.equal(job.closed_by, 1)
    assert.equal(job.close_reason, "customer sold the machine")
    assert.ok(!Number.isNaN(Date.parse(job.closed_at)))
    const ev = db.tables.job_order_events.at(-1)
    assert.equal(ev.action, to)
    assert.equal(ev.actor, 1)
    assert.equal(ev.actor_name, "Sara")
    assert.deepEqual(ev.details, { from: "waiting_parts", reason: "customer sold the machine" })
    // already closed or cancelled: refused, nothing changes
    for (const again of ["closed", "cancelled"] as const) {
      const twice: any = await closeJob(db, { id: 2, name: "Ali" }, 1, { to: again, reason: "again" })
      assert.equal(twice.status, 409)
    }
    assert.equal(db.tables.job_orders[0].status, to)
    assert.equal(db.tables.job_orders[0].closed_by, 1)
  }
  const db = make()
  assert.equal(((await closeJob(db, actor, 99, { to: "closed", reason: "x" })) as any).status, 404)
  assert.equal(((await closeJob(db, actor, 99, { to: "open" as any, reason: "x" })) as any).status, 400)
})

test("owner A: closed and cancelled jobs leave needs-follow-up and late", async () => {
  const { closeJob } = await import("../job-orders/actions")
  const { jobSummary } = await import("../job-orders/summary")
  for (const to of ["closed", "cancelled"] as const) {
    const db = make({
      job_orders: [
        { id: 1, job_number: "JOB-2026-0001", customer_id: 1, status: "open", created_at: ago(3 * 3_600_000) },
        { id: 2, job_number: "JOB-2026-0002", customer_id: 1, status: "assigned", created_at: ago(DAY) },
      ],
      job_order_assignments: [{ id: 1, created_at: ago(DAY), job_id: 2, employee_id: 1, visit_date: "2026-11-28", answer: "declined", decline_reason: "busy" }],
    })
    const before = await needsAttention(db, NOW)
    assert.deepEqual(before.unassigned.map((j) => j.id), [1])
    assert.deepEqual(before.declined.map((d) => d.job_id), [2])
    assert.equal((await jobSummary(db, NOW)).late, 2)
    assert.equal(((await closeJob(db, actor, 1, { to, reason: "duplicate" })) as any).ok, true)
    assert.equal(((await closeJob(db, actor, 2, { to, reason: "customer cancelled" })) as any).ok, true)
    const after = await needsAttention(db, NOW)
    assert.deepEqual(after.unassigned, [])
    assert.deepEqual(after.declined, [])
    assert.equal((await jobSummary(db, NOW)).late, 0)
  }
})
