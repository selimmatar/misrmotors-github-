// Maintenance job orders A2b, Task 8: parts marked «رُكِّبت» go on the quotation as stock lines; a slip without a job
// number suggests the customer's open job.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb, call } from "./route-harness"
import { neededPartsForPricing } from "../job-orders/pricing"
import { makeJobQuote, sendJobQuote, answerJobQuote } from "../job-orders/quote-actions"
import { confirmStockMove } from "../job-orders/stock-moves"
import { closeJob } from "../job-orders/actions"
import { quotePanel } from "../job-orders/quote-panel"
import { editJobQuote } from "../job-orders/quote-actions"
import { ownMarginFor } from "../job-orders/margin"

const actor = { id: 1, name: "Sara" }
const make = (stockQty = 10) => {
  const db = new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [{ customer_id: 1, customer_name: "Acme" }],
    job_orders: [{ id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "waiting_parts" }],
    job_order_visits: [
      { id: 1, job_id: 5, visit_date: "2026-11-20", arrived_at: "09:00", result: "needs_parts" },
      { id: 2, job_id: 5, visit_date: "2026-11-28", arrived_at: "09:00", result: "needs_parts" },
    ],
    job_order_parts: [
      { id: 10, job_id: 5, visit_id: 1, name: "Old", quantity: 1, state: "installed", product_id: 7 },
      { id: 11, job_id: 5, visit_id: 2, name: "Belt", quantity: 4, state: "needed", product_id: 7 },
      { id: 12, job_id: 5, visit_id: 2, name: "Fuse", quantity: 2, state: "installed", product_id: 8 },
    ],
    inventory: [
      { inventory_id: 1, product_id: 7, quantity: stockQty, unit_cost: 100, is_returned: false },
      { inventory_id: 2, product_id: 8, quantity: 5, unit_cost: 20, is_returned: false },
    ],
    job_order_reservations: [],
    job_order_stock_moves: [],
    inventory_transactions: [],
    job_order_events: [],
  }) as any
  db.rpcHandlers.generate_quotation_number = () => `QT-${db.tables.sales_quotations?.length ?? 0}`
  return db
}
const belt = { partId: 11, kind: "stock", productId: 7, name: "Belt", quantity: 4, unitCost: 0 }
const fuse = { partId: 12, kind: "stock", productId: 8, name: "Fuse", quantity: 2, unitCost: 0 }
async function sent(db: any, parts: any[], marginPct = 15) {
  const m: any = await makeJobQuote(db, actor, 5, { marginPct, labour: 0, parts } as any)
  assert.equal(m.ok, true, JSON.stringify(m))
  await sendJobQuote(db, actor, m.quote.id)
  return m.quote.id as number
}

test("latest visit with needed and installed parts: both come back, flagged", async () => {
  const parts = await neededPartsForPricing(make(), 5)
  assert.deepEqual(parts, [
    { partId: 11, name: "Belt", quantity: 4, productId: 7, installed: false },
    { partId: 12, name: "Fuse", quantity: 2, productId: 8, installed: true },
  ])
})

test("installed part is a stock line at cost x margin; the panel lists it", async () => {
  const db = make()
  const id = await sent(db, [belt, fuse])
  const fuseLine = db.tables.job_order_quote_lines.find((l: any) => l.part_id === 12)
  assert.equal(fuseLine.kind, "stock")
  assert.equal(fuseLine.unit_cost, 20)
  assert.equal(fuseLine.unit_price, 23)
  assert.ok(id)
  const panel = await quotePanel(db, 5)
  assert.equal(panel.neededParts.find((p) => p.partId === 12)?.installed, true)
})

test("a per-part margin of 0 gives the part free (price = cost)", async () => {
  const db = make()
  await sent(db, [belt, { ...fuse, marginPct: 0 }])
  assert.equal(db.tables.job_order_quote_lines.find((l: any) => l.part_id === 12).unit_price, 20)
  assert.equal(db.tables.job_order_quote_lines.find((l: any) => l.part_id === 11).unit_price, 115)
})

test("approve: installed part reserved and one to_check take move; stock only changes on confirm", async () => {
  const db = make()
  const id = await sent(db, [belt, fuse])
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(r.ok, true, JSON.stringify(r))
  const fuseRes = db.tables.job_order_reservations.find((x: any) => x.product_id === 8)
  assert.equal(fuseRes.quantity, 2)
  assert.equal(db.tables.job_order_stock_moves.length, 1, "no move for the needed Belt")
  const mv = db.tables.job_order_stock_moves[0]
  assert.deepEqual([mv.kind, mv.state, mv.reservation_id, mv.product_id, mv.quantity, mv.said_by], ["take", "to_check", fuseRes.id, 8, 2, 1])
  assert.equal(db.tables.inventory.find((i: any) => i.inventory_id === 2).quantity, 5)
  const c: any = await confirmStockMove(db, actor, mv.id)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(db.tables.inventory.find((i: any) => i.inventory_id === 2).quantity, 3)
})

test("short reservation: the take move is for what was reserved only", async () => {
  const db = make()
  db.tables.inventory.find((i: any) => i.inventory_id === 2).quantity = 1
  const id = await sent(db, [fuse])
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(db.tables.job_order_stock_moves.length, 1)
  assert.equal(db.tables.job_order_stock_moves[0].quantity, 1)
  assert.deepEqual(r.toBuy, [{ name: "Fuse", quantity: 1 }])
})

test("installed part left off the quote: no reservation, no move", async () => {
  const db = make()
  const id = await sent(db, [belt])
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(r.ok, true)
  assert.equal(db.tables.job_order_reservations.filter((x: any) => x.product_id === 8).length, 0)
  assert.equal(db.tables.job_order_stock_moves.length, 0)
})

test("installed part without a product cannot go on the quote as stock", async () => {
  const db = make()
  const r: any = await makeJobQuote(db, actor, 5, { marginPct: 15, labour: 0, parts: [{ ...fuse, productId: null }] } as any)
  assert.equal(r.ok, false)
  assert.equal(r.status, 400)
})

test("ownMarginFor: derives a part's own margin from its stored line", () => {
  assert.equal(ownMarginFor(20, 20, 15), "0")
  assert.equal(ownMarginFor(20, 23, 15), "")
  assert.equal(ownMarginFor(20, 25, 15), "25")
  assert.equal(ownMarginFor(0, 0, 15), "")
  assert.equal(ownMarginFor(20, 23.4, 15), "17")
})

test("round trip: a free installed part stays free after re-opening and saving the draft", async () => {
  const db = make()
  const m: any = await makeJobQuote(db, actor, 5, { marginPct: 15, labour: 0, parts: [belt, { ...fuse, marginPct: 0 }] } as any)
  assert.equal(m.ok, true)
  const line = db.tables.job_order_quote_lines.find((l: any) => l.part_id === 12)
  const own = ownMarginFor(Number(line.unit_cost), Number(line.unit_price), 15)
  // the re-opened form sends the part's own margin back only when it has one (as the editor does)
  const fuseAgain: { marginPct?: number } = { ...fuse, ...(own !== "" ? { marginPct: Number(own) } : {}) }
  assert.equal(own, "0")
  assert.equal(fuseAgain.marginPct, 0)
  const e: any = await editJobQuote(db, actor, m.quote.id, { marginPct: 15, labour: 0, parts: [belt, fuseAgain] } as any)
  assert.equal(e.ok, true, JSON.stringify(e))
  const again = db.tables.job_order_quote_lines.find((l: any) => l.part_id === 12)
  assert.equal(again.unit_price, again.unit_cost)
})

test("a failed take move for an installed part writes a job event naming the part", async () => {
  const db = make()
  db.tables.job_order_stock_moves.push({ id: 99, job_id: 5, reservation_id: 1, product_id: 8, quantity: 2, kind: "take", state: "to_check" })
  const id = await sent(db, [fuse])
  const r: any = await answerJobQuote(db, actor, id, "approved")
  assert.equal(r.ok, true)
  const ev = db.tables.job_order_events.filter((e: any) => e.action === "installed_take_failed")
  assert.equal(ev.length, 1)
  assert.equal(ev[0].details.name, "Fuse")
})

test("worker files import nothing new from pricing, quotes or stock moves", () => {
  const root = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
  const walk = (dir: string): string[] =>
    !fs.existsSync(dir) ? [] : fs.readdirSync(dir).flatMap((f) => (fs.statSync(path.join(dir, f)).isDirectory() ? walk(path.join(dir, f)) : [path.join(dir, f)]))
  const files = [...walk(path.join(root, "components/worker-upload")), ...walk(path.join(root, "app/m/[secret]"))]
  assert.ok(files.length > 0)
  for (const f of files) {
    if (!fs.statSync(f).isFile()) continue
    assert.doesNotMatch(fs.readFileSync(f, "utf8"), /job-orders\/(pricing|quote|stock-moves|job-cost|advances|purchases)/, f)
  }
})

// --- slips: the customer's open job ---
const slipDb = (jobs: any[], customerName: string | null, jobNumber = "") =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }],
    customers: [
      { customer_id: 1, customer_name: "شركه الامل" },
      { customer_id: 2, customer_name: "Other Co" },
    ],
    job_orders: jobs,
    job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: { slip_number: "MH-1", job_number: jobNumber, customer_name: customerName } }],
  }) as any
const job = (id: number, customer_id: number, status: string) => ({ id, created_at: "2026-11-01T08:00:00Z", job_number: `JOB-2026-000${id}`, customer_id, status })
const suggest = async (db: any) => {
  useDb(db)
  const r = await import("../../app/api/job-orders/slips/route")
  const res = await call(r.GET, "GET")
  return res.body.slips[0]
}

test("no job number, one open job for the customer name (letter variants): suggested by customer", async () => {
  const s = await suggest(slipDb([job(1, 1, "assigned"), job(2, 2, "open")], "  شركة الأمل "))
  assert.deepEqual(s.suggestedJob, { id: 1, job_number: "JOB-2026-0001" })
  assert.equal(s.suggestedBy, "customer")
})

test("two open jobs for the customer: no suggestion", async () => {
  const s = await suggest(slipDb([job(1, 1, "assigned"), job(2, 1, "open")], "شركة الأمل"))
  assert.equal(s.suggestedJob, null)
})

test("only a closed job: no suggestion", async () => {
  const s = await suggest(slipDb([job(1, 1, "closed"), job(2, 1, "cancelled")], "شركة الأمل"))
  assert.equal(s.suggestedJob, null)
})

test("a job number on the slip keeps the old behaviour", async () => {
  const s = await suggest(slipDb([job(1, 1, "assigned"), job(2, 2, "open")], "Other Co", "JOB-2026-0001"))
  assert.deepEqual(s.suggestedJob, { id: 1, job_number: "JOB-2026-0001" })
  assert.equal(s.suggestedBy, "number")
})

test("approve with an installed part, then close or cancel before its take is checked → 409, reservation still reserved (I-1)", async () => {
  for (const to of ["closed", "cancelled"] as const) {
    const db = make()
    const id = await sent(db, [belt, fuse])
    assert.equal(((await answerJobQuote(db, actor, id, "approved")) as any).ok, true)
    const take = db.tables.job_order_stock_moves.find((m: any) => m.kind === "take" && m.state === "to_check")
    assert.ok(take, "approval made a to_check take")
    const r: any = await closeJob(db, actor, 5, { to, reason: "x" })
    assert.equal(r.status, 409)
    assert.equal(r.errorAr, "راجع حركات المخزن المعلقة على الأمر أولاً")
    assert.ok(db.tables.job_order_reservations.every((x: any) => x.state === "reserved"))
    // once the take is confirmed the job closes, and the part has left stock
    assert.equal(((await confirmStockMove(db, actor, take.id)) as any).ok, true)
    const ok: any = await closeJob(db, actor, 5, { to, reason: "x" })
    assert.equal(ok.ok, true, JSON.stringify(ok))
    assert.equal(db.tables.inventory.find((i: any) => i.product_id === 8).quantity, 3)
  }
})
