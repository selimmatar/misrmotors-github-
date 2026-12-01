// Upload link kind (2026-12-01): the manager's link sends invoices only, a worker's link sends job slips only.
// Before the SQL is applied the `kind` column is missing (FakeDb.missingColumns): the link then behaves as "both".
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb, type Row } from "./fake-db"
import { useDb } from "./route-harness"
import { isMissingKindColumn } from "../upload-link-kind"
import { hashSecret } from "../maintenance-photos"
import * as uploadRoute from "../../app/api/worker-upload/[secret]/route"
import * as linksRoute from "../../app/api/maintenance/upload-links/route"
import * as numberRoute from "../../app/api/worker-upload/[secret]/number/route"
import * as sentRoute from "../../app/api/worker-upload/[secret]/sent/route"

const SECRET = "A".repeat(32)

function makeDb(kind?: string, opts: { noColumn?: boolean } = {}) {
  const link: Row = { id: 1, worker_name: "Ahmed", active: true, secret_hash: hashSecret(SECRET), created_at: "2026-11-01T00:00:00Z" }
  if (kind) link.kind = kind
  const db = new FakeDb({
    maintenance_upload_links: [link],
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
  })
  db.jitter = false
  if (opts.noColumn) db.missingColumns.maintenance_upload_links = ["kind"]
  return db
}
const rows = (db: FakeDb, table: string) => ((db as any).tables[table] ?? []) as Row[]

async function upload(db: FakeDb, kind?: string) {
  useDb(db)
  const form = new FormData()
  form.append("photo", new File([new Uint8Array([1, 2, 3, 4])], "p.jpg", { type: "image/jpeg" }), "p.jpg")
  if (kind) form.append("kind", kind)
  const res = await uploadRoute.POST(new Request("http://test.local/api/worker-upload/x", { method: "POST", body: form }), {
    params: Promise.resolve({ secret: SECRET }),
  })
  return { status: res.status, body: (await res.json()) as any }
}

test("an invoices link refuses a job slip", async () => {
  const db = makeDb("invoices")
  const r = await upload(db, "job-slip")
  assert.equal(r.status, 403)
  assert.equal(r.body.message, "هذا الرابط لإرسال الفواتير فقط")
  assert.equal(rows(db, "job_order_slip_drafts").length, 0)
})

test("an invoices link still takes an invoice", async () => {
  const db = makeDb("invoices")
  assert.equal((await upload(db)).status, 200)
  assert.equal(rows(db, "maintenance_photo_drafts").length, 1)
})

test("a slips link refuses an invoice", async () => {
  const db = makeDb("slips")
  const r = await upload(db)
  assert.equal(r.status, 403)
  assert.equal(r.body.message, "هذا الرابط لإرسال ورق الشغل فقط")
  assert.equal(rows(db, "maintenance_photo_drafts").length, 0)
})

test("a slips link takes a job slip", async () => {
  const db = makeDb("slips")
  const r = await upload(db, "job-slip")
  assert.equal(r.status, 200)
  assert.equal(rows(db, "job_order_slip_drafts").length, 1)
})

test("a missing kind column behaves as both", async () => {
  const slip = makeDb(undefined, { noColumn: true })
  assert.equal((await upload(slip, "job-slip")).status, 200)
  assert.equal(rows(slip, "job_order_slip_drafts").length, 1)
  const invoice = makeDb(undefined, { noColumn: true })
  assert.equal((await upload(invoice)).status, 200)
  assert.equal(rows(invoice, "maintenance_photo_drafts").length, 1)
})

async function createLink(db: FakeDb, body: Record<string, unknown>) {
  useDb(db)
  const res = await linksRoute.POST(new Request("http://test.local/api/maintenance/upload-links", { method: "POST", body: JSON.stringify(body) }))
  return { status: res.status, body: (await res.json()) as any }
}

test("creating a slips link stores the kind; invoices is the default", async () => {
  const db = makeDb("invoices")
  assert.equal((await createLink(db, { workerName: "Omar", kind: "slips" })).status, 200)
  assert.equal(rows(db, "maintenance_upload_links").find((l) => l.worker_name === "Omar")?.kind, "slips")
  assert.equal((await createLink(db, { workerName: "Mona" })).status, 200)
  assert.equal(rows(db, "maintenance_upload_links").find((l) => l.worker_name === "Mona")?.kind, "invoices")
  assert.equal((await createLink(db, { workerName: "Bad", kind: "x" })).status, 400)
})

test("creating a link when the column is missing sends no kind", async () => {
  const db = makeDb(undefined, { noColumn: true })
  const r = await createLink(db, { workerName: "Omar", kind: "slips" })
  assert.equal(r.status, 200)
  const made = rows(db, "maintenance_upload_links").find((l) => l.worker_name === "Omar")!
  assert.ok(made && !("kind" in made))
})

test("the list shows the kind, and says when it is not supported", async () => {
  const db = makeDb("slips")
  useDb(db)
  const ok = (await (await linksRoute.GET()).json()) as any
  assert.equal(ok.kindSupported, true)
  assert.equal(ok.links[0].kind, "slips")
  const old = makeDb(undefined, { noColumn: true })
  useDb(old)
  const res = (await (await linksRoute.GET()).json()) as any
  assert.equal(res.kindSupported, false)
  assert.equal(res.links.length, 1)
  assert.equal(res.links[0].kind, null)
})

test("number and sent refuse a slips link, and still serve the other kinds", async () => {
  for (const [kind, status] of [["slips", 403], ["invoices", 200], [undefined, 200]] as const) {
    const db = makeDb(kind)
    useDb(db)
    const params = { params: Promise.resolve({ secret: SECRET }) }
    const sent = await sentRoute.GET(new Request("http://test.local/x"), params)
    assert.equal(sent.status, status, `sent ${kind}`)
    if (status === 403) assert.equal(((await sent.json()) as any).message, "هذا الرابط لإرسال ورق الشغل فقط")
    const number = await numberRoute.POST(new Request("http://test.local/x", { method: "POST", body: JSON.stringify({ action: "take" }) }), params)
    if (status === 403) assert.equal(number.status, 403, "number slips")
    else assert.notEqual(number.status, 403, `number ${kind}`)
  }
})

test("an unrelated error mentioning kind is not taken for a missing column", async () => {
  const db = makeDb("invoices")
  db.failOn["maintenance_upload_links:select"] = "unknown kind of failure"
  const r = await upload(db)
  assert.equal(r.status, 500)
  const create = makeDb("invoices")
  create.failOn["maintenance_upload_links:insert"] = "kind of a broken insert"
  const made = await createLink(create, { workerName: "Omar", kind: "slips" })
  assert.equal(made.status, 500)
  assert.equal(create.calls["maintenance_upload_links:insert"], 1)
  assert.equal(isMissingKindColumn({ message: "column maintenance_upload_links.kind does not exist" }), true)
  assert.equal(isMissingKindColumn({ code: "PGRST204", message: "x" }), true)
  assert.equal(isMissingKindColumn({ message: "unknown kind of failure" }), false)
})
