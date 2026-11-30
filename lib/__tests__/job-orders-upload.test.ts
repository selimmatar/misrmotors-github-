// The worker's upload link with the «ورقة شغل» choice (job orders phase A1, task 5). No blob, no AI: the harness
// stubs put() and records after() instead of running it.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb, type Row } from "./fake-db"
import { afterCalls, blobCalls, useDb } from "./route-harness"
import { DAILY_PHOTO_LIMIT, hashSecret } from "../maintenance-photos"
import { isJobOrdersLive } from "../job-orders/access"
import * as uploadRoute from "../../app/api/worker-upload/[secret]/route"

const SECRET = "A".repeat(32)

function makeDb(opts: { live?: string; photos?: number; slips?: number } = {}) {
  const now = new Date().toISOString()
  const many = (n: number): Row[] => Array.from({ length: n }, () => ({ link_id: 1, created_at: now, status: "waiting" }))
  const db = new FakeDb({
    maintenance_upload_links: [{ id: 1, worker_name: "Ahmed", active: true, secret_hash: hashSecret(SECRET) }],
    maintenance_photo_drafts: many(opts.photos ?? 0),
    job_order_slip_drafts: many(opts.slips ?? 0),
    company_settings: opts.live === undefined ? [] : [{ setting_key: "job_orders_live", setting_value: opts.live }],
  })
  db.jitter = false
  return db
}

async function upload(db: FakeDb, kind?: string) {
  useDb(db)
  const form = new FormData()
  form.append("photo", new File([new Uint8Array([1, 2, 3, 4])], "p.jpg", { type: "image/jpeg" }), "p.jpg")
  if (kind !== undefined) form.append("kind", kind)
  const res = await uploadRoute.POST(new Request("http://test.local/api/worker-upload/x", { method: "POST", body: form }), {
    params: Promise.resolve({ secret: SECRET }),
  })
  return { status: res.status, body: (await res.json()) as any }
}
const rows = (db: FakeDb, table: string) => (db as any).tables[table] as Row[]

test("no kind still makes an invoice draft", async () => {
  const db = makeDb({ live: "true" })
  const r = await upload(db)
  assert.equal(r.status, 200)
  assert.equal(r.body.ok, true)
  assert.equal(rows(db, "maintenance_photo_drafts").length, 1)
  assert.equal(rows(db, "job_order_slip_drafts").length, 0)
  const invoice = await upload(makeDb(), "invoice")
  assert.equal(invoice.status, 200)
  // an unknown kind is an invoice, never a slip
  const odd = makeDb({ live: "true" })
  const r2 = await upload(odd, "foo")
  assert.equal(r2.status, 200)
  assert.equal(rows(odd, "maintenance_photo_drafts").length, 1)
  assert.equal(rows(odd, "job_order_slip_drafts").length, 0)
})

// Before the SQL is applied the slip table does not exist: the live invoice upload must not notice.
function withoutSlipTable(db: FakeDb): FakeDb {
  const realFrom = db.from.bind(db)
  const missing = { code: "42P01", message: "relation does not exist" }
  const failing: any = {
    select: () => failing,
    eq: () => failing,
    gte: () => failing,
    then: (resolve: any) => resolve({ data: null, count: null, error: missing }),
  }
  ;(db as any).from = (table: string) => (table === "job_order_slip_drafts" ? failing : realFrom(table))
  return db
}

test("a missing slip table never blocks or changes an invoice upload", async () => {
  const db = withoutSlipTable(makeDb())
  const r = await upload(db)
  assert.equal(r.status, 200)
  assert.equal(r.body.ok, true)
  assert.equal(rows(db, "maintenance_photo_drafts").length, 1)
  const nearLimit = withoutSlipTable(makeDb({ photos: DAILY_PHOTO_LIMIT - 1 }))
  const last = await upload(nearLimit)
  assert.equal(last.status, 200, "the 40th invoice of the day is still allowed")
  assert.equal(rows(nearLimit, "maintenance_photo_drafts").length, DAILY_PHOTO_LIMIT)
})

test("job-slip kind makes a slip draft when live", async () => {
  const db = makeDb({ live: "true" })
  const before = afterCalls.length
  const r = await upload(db, "job-slip")
  assert.equal(r.status, 200)
  assert.equal(rows(db, "job_order_slip_drafts").length, 1)
  assert.equal(rows(db, "maintenance_photo_drafts").length, 0)
  assert.ok(String(rows(db, "job_order_slip_drafts")[0].photo_path).startsWith("job-slips/"))
  assert.ok(blobCalls[blobCalls.length - 1].name.startsWith("job-slips/"))
  assert.equal(afterCalls.length, before + 1, "reading is queued for after the answer")
})

test("job-slip refused while not live", async () => {
  for (const live of [undefined, "false", "TRUE", ""]) {
    const db = makeDb(live === undefined ? {} : { live })
    const r = await upload(db, "job-slip")
    assert.equal(r.status, 404)
    assert.equal(r.body.error, "inactive")
    assert.equal(rows(db, "job_order_slip_drafts").length, 0)
    assert.equal(rows(db, "maintenance_photo_drafts").length, 0)
  }
})

test("slip upload answer has no job details", async () => {
  const r = await upload(makeDb({ live: "true" }), "job-slip")
  assert.deepEqual(Object.keys(r.body), ["ok"])
})

test("daily limit counts both kinds", async () => {
  const db = makeDb({ live: "true", photos: DAILY_PHOTO_LIMIT - 10, slips: 10 })
  for (const kind of [undefined, "job-slip"]) {
    const r = await upload(db, kind)
    assert.equal(r.status, 429)
    assert.equal(r.body.error, "limit")
  }
  assert.equal(rows(db, "job_order_slip_drafts").length, 10)
})

test("isJobOrdersLive is true only for the exact text true, and false on a read error", async () => {
  assert.equal(await isJobOrdersLive(makeDb({ live: "true" })), true)
  assert.equal(await isJobOrdersLive(makeDb({ live: "false" })), false)
  assert.equal(await isJobOrdersLive(makeDb()), false)
  assert.equal(await isJobOrdersLive({ from: () => { throw new Error("down") } }), false)
  assert.equal(await isJobOrdersLive({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: null, error: { message: "x" } }) }) }) }) }), false)
})
