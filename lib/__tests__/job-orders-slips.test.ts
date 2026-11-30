// Maintenance job orders A1: slip reading and the manager's check.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { normalizeSlipRead, slipReadRequest, readSlipDraft } from "../job-orders/slip-read"
import { receiveSlipPhoto, confirmVisit, rejectSlip } from "../job-orders/actions"

const actor = { id: 1, name: "Sara" }
const make = (seed: Record<string, any[]> = {}) =>
  new FakeDb({
    customers: [{ customer_id: 1 }],
    hr_employees: [1, 2, 3, 4, 5].map((employee_id) => ({ employee_id })),
    customer_sites: [{ id: 1, customer_id: 1, name: "Factory", zone: null }],
    job_orders: [
      { id: 1, job_number: "JOB-2026-0001", customer_id: 1, site_id: 1, status: "assigned" },
      { id: 2, job_number: "JOB-2026-0002", customer_id: 1, site_id: null, status: "assigned" },
      { id: 3, job_number: "JOB-2026-0003", customer_id: 1, site_id: null, status: "cancelled" },
    ],
    job_order_slip_drafts: [
      { id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "MH-0123", job_number: "JOB-2026-0002", arrived_at: "09:10", finished_at: "13:15", visit_date: "2026-11-30", result: "needs_parts" } },
    ],
    ...seed,
  }) as any
const input = (over: Record<string, any> = {}): any => ({
  jobId: 1,
  slipNumber: "MH-0123",
  visitDate: "2026-11-30",
  arrived: "09:10",
  finished: "13:15",
  zone: null,
  found: "",
  workDone: "",
  customerSignedName: null,
  result: "needs_parts",
  workerIds: [1, 2],
  parts: [{ name: "Belt", quantity: 1, state: "needed" }],
  ...over,
})

test("request uses the slip tag and long wait", () => {
  const r = slipReadRequest("x", "image/jpeg")
  assert.equal(r.tag, "[job-slip]")
  assert.equal(r.claudeMs, 100_000)
})

test("normalize keeps only allowed values", () => {
  const r = normalizeSlipRead({
    slipNumber: " mh 0123 ",
    jobNumber: "job-2026-0118",
    zone: "بعيد",
    result: "x",
    arrived: "9:10",
    finished: "25:00",
    workers: ["a", "b", "c", "d", "e", "f", " "],
    parts: [{ name: "Belt", quantity: "٢" }, { name: "Oil", quantity: "" }, { name: "" }],
  })
  assert.equal(r.zone, null)
  assert.equal(r.result, null)
  assert.equal(r.arrived_at, "09:10")
  assert.equal(r.finished_at, null)
  assert.equal(r.worker_names?.length, 4)
  assert.equal(r.slip_number, "MH0123")
  assert.equal(r.job_number, "JOB-2026-0118")
  assert.deepEqual(r.parts?.map((p) => p.quantity), [2, 1])
  assert.equal(normalizeSlipRead({ zone: "far", result: "fixed" }).zone, "far")
  assert.equal(normalizeSlipRead(null).result, null)
})

test("receiving a photo makes a draft to check", async () => {
  const db = make()
  const r: any = await receiveSlipPhoto(db, { id: 5 }, { path: "p.jpg", type: "image/jpeg" })
  assert.equal(r.ok, true)
  const row = db.tables.job_order_slip_drafts.find((d: any) => d.id === r.draftId)
  assert.equal(row.status, "to_check")
  assert.equal(row.link_id, 5)
})

test("read job number is only a suggestion", async () => {
  const db = make() // the draft read says JOB-2026-0002
  const r: any = await confirmVisit(db, actor, 1, input({ jobId: 1 }))
  assert.equal(r.ok, true)
  assert.equal(r.visit.job_id, 1)
  assert.equal(db.tables.job_order_slip_drafts[0].job_id, 1)
  assert.equal(db.tables.job_order_parts[0].job_id, 1)
})

test("confirm refuses a slip without a chosen job", async () => {
  const db = make()
  assert.equal(((await confirmVisit(db, actor, 1, input({ jobId: undefined }))) as any).status, 400)
  assert.equal(((await confirmVisit(db, actor, 1, input({ jobId: 99 }))) as any).status, 400)
  assert.equal(((await confirmVisit(db, actor, 1, input({ jobId: 3 }))) as any).status, 409)
  assert.equal(db.tables.job_order_slip_drafts[0].status, "to_check")
  assert.equal((db.tables.job_order_visits || []).length, 0)
})

test("double confirm saves once", async () => {
  const db = make()
  const [a, b]: any[] = await Promise.all([confirmVisit(db, actor, 1, input()), confirmVisit(db, actor, 1, input())])
  assert.deepEqual([a.ok, b.ok].sort(), [false, true])
  assert.equal((a.ok ? b : a).status, 409)
  assert.equal(db.tables.job_order_visits.length, 1)
  assert.equal(db.tables.job_order_visit_workers.length, 2)
})

test("same slip number twice keeps one visit", async () => {
  const db = make({
    job_order_slip_drafts: [
      { id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: null },
      { id: 2, link_id: 1, photo_path: "b.jpg", status: "to_check", read_data: null },
    ],
  })
  assert.equal(((await confirmVisit(db, actor, 1, input())) as any).ok, true)
  const second: any = await confirmVisit(db, actor, 2, input({ jobId: 2, workerIds: [3] }))
  assert.equal(second.status, 409)
  assert.match(second.error, /JOB-2026-0001/)
  assert.equal(db.tables.job_order_visits.length, 1)
  assert.equal(db.tables.job_order_slip_drafts[1].status, "to_check")
  assert.equal(db.tables.job_order_slip_drafts[1].job_id, null)
  assert.equal(db.tables.job_orders[1].status, "assigned")
})

test("visit workers come from the confirmed slip", async () => {
  const db = make({
    job_order_assignments: [1, 2, 3].map((employee_id) => ({ id: employee_id, job_id: 1, employee_id })),
  })
  assert.equal(((await confirmVisit(db, actor, 1, input({ workerIds: [1, 3] }))) as any).ok, true)
  assert.deepEqual(db.tables.job_order_visit_workers.map((w: any) => w.employee_id), [1, 3])
})

test("confirm moves the job and remembers the zone", async () => {
  const db = make()
  const r: any = await confirmVisit(db, actor, 1, input({ arrived: "09:30", zone: "medium" }))
  assert.equal(r.ok, true)
  assert.equal(db.tables.job_orders[0].status, "waiting_parts")
  assert.equal(db.tables.customer_sites[0].zone, "medium")
  const ev = db.tables.job_order_events.find((e: any) => e.action === "visit_confirmed")
  assert.deepEqual([...ev.details.changed].sort(), ["arrived", "zone"])
  // a site that already has a zone keeps it
  const db2 = make({ customer_sites: [{ id: 1, customer_id: 1, name: "F", zone: "far" }] })
  await confirmVisit(db2, actor, 1, input({ zone: "near" }))
  assert.equal(db2.tables.customer_sites[0].zone, "far")
})

test("event lists only what the manager changed", async () => {
  const db = make()
  await confirmVisit(db, actor, 1, input({ arrived: "09:30" }))
  const ev = db.tables.job_order_events.find((e: any) => e.action === "visit_confirmed")
  assert.deepEqual(ev.details.changed, ["arrived"])
})

test("unknown worker blocks confirm", async () => {
  const db = make()
  assert.equal(((await confirmVisit(db, actor, 1, input({ workerIds: [1, 99] }))) as any).status, 400)
  assert.equal(((await confirmVisit(db, actor, 1, input({ workerIds: [] }))) as any).status, 400)
  assert.equal(db.tables.job_order_slip_drafts[0].status, "to_check")
})

test("a failure after the claim undoes everything", async () => {
  for (const key of ["job_order_visit_workers:insert", "job_order_parts:insert", "job_orders:update"]) {
    const db = make()
    db.failOn[key] = "boom"
    const r: any = await confirmVisit(db, actor, 1, input())
    assert.equal(r.ok, false, key)
    assert.equal(db.tables.job_order_slip_drafts[0].status, "to_check", key)
    assert.equal(db.tables.job_order_visits.length, 0, key)
    assert.equal(db.tables.job_order_visit_workers.length, 0, key)
    assert.equal(db.tables.job_order_parts.length, 0, key)
  }
})

test("reject needs a reason and works once", async () => {
  const db = make()
  assert.equal(((await rejectSlip(db, actor, 1, "  ")) as any).status, 400)
  const r: any = await rejectSlip(db, actor, 1, "x".repeat(400))
  assert.equal(r.ok, true)
  assert.equal(db.tables.job_order_slip_drafts[0].reject_reason.length, 300)
  assert.equal(((await rejectSlip(db, actor, 1, "again")) as any).status, 409)
  assert.equal(((await rejectSlip(db, actor, 77, "no")) as any).status, 404)
  assert.equal(((await confirmVisit(db, actor, 1, input())) as any).status, 409)
})

test("a written day/month becomes an ISO date and is not a change", async () => {
  assert.equal(normalizeSlipRead({ date: "30/11" }, 2026).visit_date, "2026-11-30")
  assert.equal(normalizeSlipRead({ date: "٣٠/١١/٢٦" }, 2025).visit_date, "2026-11-30")
  assert.equal(normalizeSlipRead({ date: "31/11" }, 2026).visit_date, null)
  assert.equal(normalizeSlipRead({ date: "soon" }, 2026).visit_date, null)
  const db = make()
  db.tables.job_order_slip_drafts[0].read_data.visit_date = "30/11" // an old unnormalized reading
  await confirmVisit(db, actor, 1, input())
  const ev = db.tables.job_order_events.find((e: any) => e.action === "visit_confirmed")
  assert.deepEqual(ev.details.changed, [])
  // a valid read date that differs is listed
  const db2 = make()
  db2.tables.job_order_slip_drafts[0].read_data.visit_date = "2026-11-29"
  await confirmVisit(db2, actor, 1, input())
  assert.deepEqual(db2.tables.job_order_events.find((e: any) => e.action === "visit_confirmed").details.changed, ["visitDate"])
})

test("the signed name is the confirmed one, not the reading", async () => {
  const db = make()
  db.tables.job_order_slip_drafts[0].read_data.customer_signed_name = "Ahmed"
  const r: any = await confirmVisit(db, actor, 1, input({ customerSignedName: "Ahmed M." }))
  assert.equal(r.visit.customer_signed_name, "Ahmed M.")
  assert.deepEqual(db.tables.job_order_events.find((e: any) => e.action === "visit_confirmed").details.changed, ["customerSignedName"])
  const db2 = make()
  db2.tables.job_order_slip_drafts[0].read_data.customer_signed_name = "Ahmed"
  const r2: any = await confirmVisit(db2, actor, 1, input())
  assert.equal(r2.visit.customer_signed_name, null)
})

test("a late reading does not overwrite a checked slip", async () => {
  const db = make({
    job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "confirmed", read_data: { slip_number: "KEEP" }, created_at: "2026-11-30T08:00:00Z" }],
  })
  // Never reach a real AI service: with no keys configured the reader fails at once (and the failure is saved as the reading).
  const KEYS = ["CLAUDE_API_KEY", "ANTHROPIC_API_KEY", "XAI_API_KEY", "GROQ_API_KEY", "grokAPI"]
  const saved = KEYS.map((k) => [k, process.env[k]] as const)
  for (const k of KEYS) delete process.env[k]
  const quiet = console.error
  console.error = () => {}
  try {
    await readSlipDraft(db, 1, "x", "image/heic")
  } finally {
    console.error = quiet
    for (const [k, v] of saved) if (v !== undefined) process.env[k] = v
  }
  assert.deepEqual(db.tables.job_order_slip_drafts[0].read_data, { slip_number: "KEEP" })
})

test("unsure: the reader's camelCase names come out as the stored field names, and the check form flags them", async () => {
  const { unsureFields } = await import("../job-orders/unsure")
  const read = normalizeSlipRead({ slipNumber: "MH-1", arrived: "09:10", unsure: ["arrived", "workDone", "workers", "date", "found"] } as any)
  assert.deepEqual(read.unsure, ["arrived_at", "work_done", "worker_names", "visit_date", "found"])
  assert.deepEqual(unsureFields(["arrived"]), ["arrived_at"])
  assert.deepEqual(unsureFields(["arrived_at"]), ["arrived_at"], "stored names pass through")
  const fs = await import("node:fs")
  const path = await import("node:path")
  const src = fs.readFileSync(path.join(process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", ".."), "components/job-orders/slip-check.tsx"), "utf8")
  assert.match(src, /new Set\(unsureFields\(read\.unsure\)\)/)
  assert.match(src, /hot\("arrived_at"\)/)
})

test("final fix 1: reject records who rejected the slip and when", async () => {
  const db = make()
  const r: any = await rejectSlip(db, { id: 7, name: "Mona" }, 1, "blurry")
  assert.equal(r.ok, true)
  const row = db.tables.job_order_slip_drafts[0]
  assert.equal(row.rejected_by, 7)
  assert.ok(!Number.isNaN(Date.parse(row.rejected_at)), "rejected_at is a timestamp")
  const r2: any = await rejectSlip(make(), { id: null, name: "" }, 1, "blurry")
  assert.equal(r2.ok, true)
  assert.equal(r2.draft.rejected_by, null)
})

test("final fix 5: a slip number typed with Arabic digits is saved and checked in Latin digits", async () => {
  const db = make()
  const r: any = await confirmVisit(db, actor, 1, input({ slipNumber: "mh-٠١٢٣" }))
  assert.equal(r.ok, true)
  assert.equal(r.visit.slip_number, "MH-0123")
  // the same number in Arabic digits collides with the one already saved
  const db2 = make({
    job_order_visits: [{ id: 5, job_id: 2, slip_number: "MH-0123" }],
  })
  const dup: any = await confirmVisit(db2, actor, 1, input({ slipNumber: "MH-٠١٢٣" }))
  assert.equal(dup.ok, false)
  assert.equal(dup.status, 409)
  assert.match(dup.error, /JOB-2026-0002/)
  // the length check still answers 400 (no silent cut)
  assert.equal(((await confirmVisit(make(), actor, 1, input({ slipNumber: "٠".repeat(51) }))) as any).status, 400)
})

// ---- Owner decisions (2026-11-30): the job status follows the latest visit by visit date ----

const slipDraft = (id: number) => ({ id, link_id: 1, photo_path: `${id}.jpg`, status: "to_check", read_data: null })

test("owner B: Tuesday fixed then Monday needs parts stays fixed; the reverse order also ends fixed", async () => {
  const tue = input({ slipNumber: "MH-0201", visitDate: "2026-12-01", result: "fixed", parts: [] })
  const mon = input({ slipNumber: "MH-0200", visitDate: "2026-11-30", result: "needs_parts" })
  for (const order of [[tue, mon], [mon, tue]]) {
    const db = make({ job_order_slip_drafts: [slipDraft(1), slipDraft(2)] })
    assert.equal(((await confirmVisit(db, actor, 1, order[0])) as any).ok, true)
    assert.equal(((await confirmVisit(db, actor, 2, order[1])) as any).ok, true)
    assert.equal(db.tables.job_orders[0].status, "fixed", order.map((o) => o.visitDate).join(" then "))
    // the order page's timeline ends on the same status
    const { orderPage } = await import("../job-orders/order-page")
    const page: any = await orderPage(db, 1)
    assert.equal(page.timeline.at(-1).status, "fixed")
  }
})

test("owner B: same visit date: the later arrival decides, then the visit id", async () => {
  const db = make({ job_order_slip_drafts: [slipDraft(1), slipDraft(2), slipDraft(3)] })
  const day = { visitDate: "2026-12-01", parts: [] }
  assert.equal(((await confirmVisit(db, actor, 1, input({ ...day, slipNumber: "MH-1", arrived: "14:00", result: "fixed" }))) as any).ok, true)
  assert.equal(((await confirmVisit(db, actor, 2, input({ ...day, slipNumber: "MH-2", arrived: "09:00", result: "needs_parts" }))) as any).ok, true)
  assert.equal(db.tables.job_orders[0].status, "fixed", "09:00 is before 14:00")
  assert.equal(((await confirmVisit(db, actor, 3, input({ ...day, slipNumber: "MH-3", arrived: "14:00", result: "another_visit" }))) as any).ok, true)
  assert.equal(db.tables.job_orders[0].status, "visited", "same date and time: the newer visit id wins")
})

test("owner B: a confirmed slip never reopens a closed or cancelled job", async () => {
  for (const status of ["closed", "cancelled"]) {
    const db = make({ job_order_slip_drafts: [slipDraft(1)] })
    db.tables.job_orders[0].status = status
    const r: any = await confirmVisit(db, actor, 1, input({ visitDate: "2026-12-05", result: "needs_parts" }))
    assert.equal(r.ok, false)
    assert.equal(r.status, 409)
    assert.equal(db.tables.job_orders[0].status, status)
    assert.equal((db.tables.job_order_visits || []).length, 0)
    assert.equal(db.tables.job_order_slip_drafts[0].status, "to_check")
  }
  // closed between the check and the status write: the claim is undone, the job stays closed
  const { closeJob } = await import("../job-orders/actions")
  const db = make({ job_order_slip_drafts: [slipDraft(1)] })
  const realFrom = db.from.bind(db)
  let closedMidway = false
  db.from = (t: string) => {
    if (t === "job_order_parts" && !closedMidway) {
      closedMidway = true
      return { insert: async (rows: any) => { await closeJob(db, actor, 1, { to: "closed", reason: "x" }); return realFrom(t).insert(rows) } }
    }
    return realFrom(t)
  }
  const r: any = await confirmVisit(db, actor, 1, input())
  assert.equal(r.status, 409)
  assert.equal(db.tables.job_orders[0].status, "closed")
  assert.equal(db.tables.job_order_visits.length, 0)
})
