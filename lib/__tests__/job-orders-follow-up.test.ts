// Follow-up slips (owner, 2026-12-27): a slip that says «متابعة لتقرير رقم B-0004» is linked to that earlier slip.
// The reader copies the handwritten number, the manager can correct it, it is saved on the visit, the earlier slip's
// open job is suggested, and the job page shows the link. The old free-numbering print is gone from the page.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb, call } from "./route-harness"
import { fullSlipNumber, normalizeSlipRead, slipReadRequest } from "../job-orders/slip-read"
import { confirmVisit } from "../job-orders/actions"

const ROOT = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(ROOT, f), "utf8")
const actor = { id: 1, name: "Sample Manager" }
const make = (seed: Record<string, any[]> = {}) =>
  new FakeDb({
    // the job orders switch is on and logins are off in tests, so the route's gate lets the handler call through
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Sample Trading" }],
    hr_employees: [1, 2].map((employee_id) => ({ employee_id })),
    customer_sites: [],
    job_orders: [
      { id: 1, job_number: "JOB-2026-0001", customer_id: 1, site_id: null, status: "assigned" },
      { id: 2, job_number: "JOB-2026-0002", customer_id: 1, site_id: null, status: "waiting_parts" },
      { id: 3, job_number: "JOB-2026-0003", customer_id: 1, site_id: null, status: "closed" },
    ],
    job_order_visits: [
      { id: 10, job_id: 2, slip_number: "B-0004", visit_date: "2026-12-20", result: "needs_parts" },
      { id: 11, job_id: 3, slip_number: "B-0002", visit_date: "2026-12-01", result: "fixed" },
    ],
    job_order_slip_drafts: [
      { id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", created_at: "2026-12-27T08:00:00Z", read_data: { slip_number: "B-0015", follows_slip_number: "B-0004", visit_date: "2026-12-27", result: "fixed" } },
    ],
    ...seed,
  }) as any
const input = (over: Record<string, any> = {}): any => ({
  jobId: 2,
  slipNumber: "B-0015",
  followsSlipNumber: "B-0004",
  visitDate: "2026-12-27",
  arrived: null,
  finished: null,
  zone: null,
  found: "",
  workDone: "",
  customerSignedName: null,
  result: "fixed",
  workerIds: [1],
  parts: [],
  ...over,
})

test("the reader copies the handwritten follow-up number, cleaned like a slip number", () => {
  const r = normalizeSlipRead({ slipNumber: "B-0015", followsSlipNumber: " b-٠٠٠4 " })
  assert.equal(r.slip_number, "B-0015")
  assert.equal(r.follows_slip_number, "B-0004")
  assert.equal(normalizeSlipRead({ slipNumber: "B-0015" }).follows_slip_number, null)
  const req = slipReadRequest("x", "image/jpeg")
  assert.match(req.text, /followsSlipNumber/)
  assert.match(req.text, /«متابعة لتقرير رقم»/)
  assert.match(req.jsonShape!, /"followsSlipNumber":/)
})

test("a bare number takes this slip's letters: on B-0015, 4 is B-0004", () => {
  for (const w of ["4", "٤", "04", "B4", "b-4", "B-0004", " b 4 "]) assert.equal(fullSlipNumber(w, "B-0015"), "B-0004", w)
  assert.equal(fullSlipNumber("AK-12", "B-0015"), "AK-0012") // another worker's slip keeps its own letters
  assert.equal(fullSlipNumber("4", ""), "4") // this slip's number is unknown: kept as written
  assert.equal(fullSlipNumber("", "B-0015"), null)
  assert.equal(fullSlipNumber("JOB-2026-0118", "B-0015"), "JOB-2026-0118") // not a slip number shape: as written
  assert.equal(normalizeSlipRead({ slipNumber: "B-0015", followsSlipNumber: "٤" }).follows_slip_number, "B-0004")
})

test("through the real route: the confirmed visit carries the follow-up number, completed from a bare 4", async () => {
  const route = await import("../../app/api/job-orders/slips/[id]/route")
  const db = make()
  useDb(db)
  const res = await call((req: any) => route.POST(req, { params: Promise.resolve({ id: "1" }) }), "POST", input({ followsSlipNumber: "4" }))
  assert.equal(res.status, 201)
  assert.equal(res.body.visit.follows_slip_number, "B-0004")
  assert.equal(db.tables.job_order_visits.at(-1).follows_slip_number, "B-0004")
})

test("the slips list also completes a bare number before suggesting the earlier slip's job", async () => {
  const slips = await import("../../app/api/job-orders/slips/route")
  useDb(make({ job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "B-0015", follows_slip_number: "4" } }] }))
  const list = await call(slips.GET, "GET")
  assert.equal(list.body.slips[0].suggestedJob.id, 2)
  assert.equal(list.body.slips[0].suggestedBy, "follow_up")
})

test("confirm saves the follow-up number on the visit, in capitals and Latin digits", async () => {
  const db = make()
  const r: any = await confirmVisit(db, actor, 1, input({ followsSlipNumber: " b-٠٠٠4" }))
  assert.equal(r.ok, true)
  assert.equal(r.visit.follows_slip_number, "B-0004")
  // left empty: no link
  const db2 = make()
  const r2: any = await confirmVisit(db2, actor, 1, input({ followsSlipNumber: "  " }))
  assert.equal(r2.ok, true)
  assert.equal(r2.visit.follows_slip_number, null)
  const r3: any = await confirmVisit(make(), actor, 1, input({ followsSlipNumber: undefined }))
  assert.equal(r3.visit.follows_slip_number, null)
})

test("confirm refuses a slip that follows itself or a number that is too long", async () => {
  const same: any = await confirmVisit(make(), actor, 1, input({ followsSlipNumber: "b-0015" }))
  assert.equal(same.ok, false)
  assert.equal(same.status, 400)
  assert.match(same.errorAr, /متابعة/)
  const long: any = await confirmVisit(make(), actor, 1, input({ followsSlipNumber: "B".repeat(51) }))
  assert.equal(long.status, 400)
})

test("a follow-up number the manager changed is listed in the event", async () => {
  const db = make()
  await confirmVisit(db, actor, 1, input({ followsSlipNumber: "B-0003" }))
  const ev = db.tables.job_order_events.at(-1)
  assert.ok(ev.details.changed.includes("followsSlipNumber"))
  assert.equal(ev.details.follows_slip_number, "B-0003")
  const db2 = make()
  await confirmVisit(db2, actor, 1, input())
  assert.ok(!db2.tables.job_order_events.at(-1).details.changed.includes("followsSlipNumber"))
})

test("the slips list suggests the earlier slip's open job; a written job number still comes first", async () => {
  const slips = await import("../../app/api/job-orders/slips/route")
  useDb(make())
  let list = await call(slips.GET, "GET")
  assert.equal(list.body.slips[0].suggestedJob.id, 2)
  assert.equal(list.body.slips[0].suggestedBy, "follow_up")
  // the job number written on the slip wins
  useDb(make({ job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "B-0015", follows_slip_number: "B-0004", job_number: "JOB-2026-0001" } }] }))
  list = await call(slips.GET, "GET")
  assert.equal(list.body.slips[0].suggestedJob.id, 1)
  assert.equal(list.body.slips[0].suggestedBy, "number")
  // the earlier slip's job is closed: no follow-up suggestion; the customer's single open job is not guessed either
  // because there are two open jobs for that customer
  useDb(make({ job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "B-0015", follows_slip_number: "B-0002", customer_name: "Sample Trading" } }] }))
  list = await call(slips.GET, "GET")
  assert.equal(list.body.slips[0].suggestedJob, null)
  // an earlier slip that is not in the system: nothing suggested, nothing breaks
  useDb(make({ job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "B-0015", follows_slip_number: "B-0999" } }] }))
  list = await call(slips.GET, "GET")
  assert.equal(list.body.slips[0].suggestedJob, null)
})

test("screens: the check form has the follow-up box and sends it; the job page shows the link", () => {
  const check = read("components/job-orders/slip-check.tsx")
  assert.ok(check.includes("followsSlipNumber"))
  assert.ok(check.includes('t("jobs.follows-slip")'))
  assert.ok(check.includes('t("jobs.suggested-by-follow-up")'))
  const page = read("components/job-orders/order-page.tsx")
  assert.ok(page.includes("v.follows_slip_number"))
  assert.ok(page.includes('t("jobs.follows-slip")'))
  const i18n = read("lib/i18n-context.tsx")
  assert.ok(i18n.includes('"jobs.follows-slip": "Follow-up to slip no."'))
  assert.ok(i18n.includes('"jobs.follows-slip": "متابعة لتقرير رقم"'))
  assert.equal((i18n.match(/"jobs\.suggested-by-follow-up":/g) || []).length, 2)
})

test("the database change only adds one empty column", () => {
  const sql = read("scripts/sql/2026-12-27-job-visit-follow-up.sql")
  assert.ok(sql.includes("alter table public.job_order_visits add column if not exists follows_slip_number varchar(50);"))
  assert.equal((sql.match(/alter table/gi) || []).length, 1)
  for (const bad of [/drop /i, /delete from/i, /truncate/i, /update /i, /not null/i]) assert.ok(!bad.test(sql), String(bad))
})

test("the free-numbering job-slip print is gone; the per-worker booklets and the purchase-slip print stay", () => {
  const mod = read("components/modules/maintenance-workers-module.tsx")
  assert.ok(mod.includes("<WorkerSlipBooklets />"))
  assert.ok(mod.includes("<BookletPrint />"))
  const form = read("components/job-orders/booklet-print.tsx")
  assert.ok(!form.includes("/api/job-orders/booklets/print"))
  assert.ok(!form.includes("booklet-kind.slip"))
  assert.ok(form.includes("/api/job-orders/booklets/purchase?from="))
  assert.ok(form.includes('t("jobs.booklet-print-purchase")'))
})
