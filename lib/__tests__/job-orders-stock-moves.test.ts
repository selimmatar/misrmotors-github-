// Maintenance job orders A2b, Task 4: stock take «خدته», return «رجعت» and not found «مش موجود», each confirmed by
// the manager. Stock moves only on confirm; a double confirm moves it once.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { confirmStockMove, markCountChecked, refuseStockMove, sayStockMove, stockMovesPanel } from "../job-orders/stock-moves"
import { closeJob, needsAttention } from "../job-orders/actions"
import { jobSummary } from "../job-orders/summary"

const NOW = new Date("2026-11-30T10:00:00Z")
const missingConfirmed = async (db: any, reservationId = 2) => {
  const said = await sayStockMove(db, actor, 5, { reservationId, kind: "missing", quantity: reservationId === 2 ? 2 : 3 })
  const c = await confirmStockMove(db, actor, (said as any).move.id)
  assert.equal(c.ok, true, JSON.stringify(c))
  return (said as any).move.id
}

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")

const actor = { id: 9, name: "Karim" }
const make = (live = true) =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: live ? "true" : "false" }],
    job_orders: [
      { id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" },
      { id: 6, created_at: "2026-11-21T08:00:00Z", job_number: "JOB-2026-0006", customer_id: 1, status: "assigned" },
    ],
    job_order_quote_lines: [{ id: 31, quote_id: 1, kind: "stock", name: "Belt", product_id: 77, quantity: 3, unit_price: 150 }],
    job_order_reservations: [
      { id: 1, job_id: 5, quote_line_id: 31, product_id: 77, quantity: 3, state: "reserved" },
      { id: 2, job_id: 5, quote_line_id: null, product_id: 88, quantity: 2, state: "reserved" },
      { id: 3, job_id: 6, quote_line_id: null, product_id: 77, quantity: 1, state: "reserved" },
    ],
    inventory: [
      { inventory_id: 100, product_id: 77, warehouse_id: 1, quantity: 10, unit_cost: 100, is_returned: false },
      { inventory_id: 101, product_id: 77, warehouse_id: 2, quantity: 4, unit_cost: 90, is_returned: false },
      { inventory_id: 102, product_id: 77, warehouse_id: 3, quantity: 50, unit_cost: 80, is_returned: true },
      { inventory_id: 200, product_id: 88, warehouse_id: 1, quantity: 5, unit_cost: 20, is_returned: false },
    ],
    inventory_transactions: [],
    job_order_stock_moves: [],
    job_order_events: [],
    job_order_slip_drafts: [],
    job_order_assignments: [],
  }) as any

const inv = (db: any, id: number) => db.tables.inventory.find((r: any) => r.inventory_id === id).quantity
const res = (db: any, id: number) => db.tables.job_order_reservations.find((r: any) => r.id === id).state
const moveRow = (db: any, id: number) => db.tables.job_order_stock_moves.find((r: any) => r.id === id)
const events = (db: any, action: string) => db.tables.job_order_events.filter((e: any) => e.action === action)

async function takenThree(db: any) {
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
  assert.equal(said.ok, true)
  const id = (said as any).move.id
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, true, JSON.stringify(c))
  return id
}

test("take 3 of a 3-reserved row, confirm: stock 10 -> 7, one JOB_ORDER transaction, reservation taken", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
  assert.equal(said.ok, true)
  const move = (said as any).move
  assert.equal(move.state, "to_check")
  assert.equal(move.product_id, 77)
  assert.equal(move.said_by, 9)
  assert.equal(inv(db, 100), 10, "nothing moves before the manager confirms")
  assert.equal(events(db, "stock_take_said").length, 1)
  // one open move per reservation
  const again = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "missing", quantity: 3 })
  assert.equal(again.ok, false)
  assert.equal((again as any).status, 409)

  const c = await confirmStockMove(db, actor, move.id)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(inv(db, 100), 7)
  assert.equal(inv(db, 101), 4)
  assert.equal(res(db, 1), "taken")
  const m = moveRow(db, move.id)
  assert.equal(m.state, "confirmed")
  assert.equal(m.inventory_id, 100)
  assert.equal(Number(m.unit_cost), 100)
  assert.equal(m.confirmed_by, 9)
  const tx = db.tables.inventory_transactions
  assert.equal(tx.length, 1)
  assert.equal(tx[0].quantity_change, -3)
  assert.equal(tx[0].quantity_before, 10)
  assert.equal(tx[0].quantity_after, 7)
  assert.equal(tx[0].transaction_type, "adjustment")
  assert.equal(tx[0].reference_type, "JOB_ORDER")
  assert.equal(tx[0].reference_id, 5)
  assert.equal(tx[0].reference_number, "JOB-2026-0005")
  assert.equal(tx[0].notes, "خدته — JOB-2026-0005")
  assert.equal(tx[0].product_id, 77)
  assert.equal(events(db, "stock_take_confirmed").length, 1)
  // a confirmed move cannot be confirmed or refused again
  assert.equal((await confirmStockMove(db, actor, move.id) as any).status, 409)
  assert.equal((await refuseStockMove(db, actor, move.id, "no") as any).status, 409)
})

test("say: checks the reservation, the job and the quantity", async () => {
  const db = make()
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 4 }) as any).status, 400)
  // take and missing are for the full reserved quantity; the rest comes back with «رجعت»
  const part = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 2 })
  assert.equal((part as any).status, 400)
  assert.match((part as any).errorAr, /رجعت/)
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 2, kind: "missing", quantity: 1 }) as any).status, 400)
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 0 }) as any).status, 400)
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "eat" as any, quantity: 1 }) as any).status, 400)
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 3, kind: "take", quantity: 1 }) as any).status, 404, "another job's reservation")
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 99, kind: "take", quantity: 1 }) as any).status, 404)
  assert.equal((await sayStockMove(db, { id: null, name: "" }, 5, { reservationId: 1, kind: "take", quantity: 1 }) as any).status, 403)
  // a return needs a confirmed take first
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 1 }) as any).status, 400)
  assert.equal(db.tables.job_order_stock_moves.length, 0)
})

test("(Review Focus 1) confirm twice in parallel: stock moves once, one transaction row", async () => {
  for (let round = 0; round < 5; round++) {
    const db = make()
    const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
    const id = (said as any).move.id
    const [a, b] = await Promise.all([confirmStockMove(db, actor, id), confirmStockMove(db, actor, id)])
    const oks = [a, b].filter((r) => r.ok)
    assert.equal(oks.length, 1, JSON.stringify([a, b]))
    assert.equal(([a, b].find((r) => !r.ok) as any).status, 409)
    assert.equal(inv(db, 100) + inv(db, 101), 11, "3 taken once in all")
    assert.equal(inv(db, 100), 7)
    assert.equal(db.tables.inventory_transactions.length, 1)
    assert.equal(db.tables.inventory_transactions[0].quantity_before, 10)
    assert.equal(db.tables.inventory_transactions[0].quantity_after, 7)
    assert.equal(res(db, 1), "taken")
    assert.equal(events(db, "stock_take_confirmed").length, 1)
  }
})

test("(Review Focus 2) not enough stock: 409 and nothing changes", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 2, kind: "take", quantity: 2 })
  const id = (said as any).move.id
  db.tables.inventory.find((r: any) => r.inventory_id === 200).quantity = 1
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, false)
  assert.equal((c as any).status, 409)
  assert.equal((c as any).errorAr, "الكمية في المخزن لا تكفي")
  assert.equal(inv(db, 200), 1)
  assert.equal(moveRow(db, id).state, "to_check")
  assert.equal(moveRow(db, id).confirmed_by ?? null, null)
  assert.equal(moveRow(db, id).inventory_id ?? null, null)
  assert.equal(res(db, 2), "reserved")
  assert.equal(events(db, "stock_take_confirmed").length, 0)
  assert.equal(db.tables.inventory_transactions.length, 0)
})

test("stock taken by someone else after the move is locked: 409, move back to check, nothing else changes", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 2, kind: "take", quantity: 2 })
  const id = (said as any).move.id
  const realUpdate = db.from.bind(db)
  let dropped = false
  db.from = (t: string) => {
    if (t === "inventory" && !dropped && db.tables.job_order_stock_moves.some((m: any) => m.id === id && m.state === "confirmed")) {
      dropped = true
      db.tables.inventory.find((r: any) => r.inventory_id === 200).quantity = 1
    }
    return realUpdate(t)
  }
  const c = await confirmStockMove(db, actor, id)
  assert.ok(dropped, "the stock changed after the lock")
  assert.equal((c as any).status, 409)
  assert.equal(inv(db, 200), 1)
  assert.equal(moveRow(db, id).state, "to_check")
  assert.equal(moveRow(db, id).inventory_id, null)
  assert.equal(res(db, 2), "reserved")
  assert.equal(db.tables.inventory_transactions.length, 0)
})

test("return 1 after a confirmed take: stock +1 to the same row, transaction +1; return 4 after take 3: 400", async () => {
  const db = make()
  await takenThree(db)
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 4 }) as any).status, 400)
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 1 })
  assert.equal(said.ok, true, JSON.stringify(said))
  const id = (said as any).move.id
  assert.equal(inv(db, 100), 7)
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(inv(db, 100), 8)
  const m = moveRow(db, id)
  assert.equal(m.state, "confirmed")
  assert.equal(m.inventory_id, 100)
  assert.equal(Number(m.unit_cost), 100)
  const tx = db.tables.inventory_transactions
  assert.equal(tx.length, 2)
  assert.equal(tx[1].quantity_change, 1)
  assert.equal(tx[1].reference_type, "JOB_ORDER")
  assert.equal(tx[1].notes, "رجعت — JOB-2026-0005")
  assert.equal(events(db, "stock_return_confirmed").length, 1)
  assert.equal(res(db, 1), "taken")
  // only 2 left to return
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 3 }) as any).status, 400)
  // a parallel double confirm of a return adds once
  const two = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 2 })
  const tid = (two as any).move.id
  const both = await Promise.all([confirmStockMove(db, actor, tid), confirmStockMove(db, actor, tid)])
  assert.equal(both.filter((r) => r.ok).length, 1)
  assert.equal(inv(db, 100), 10)
  assert.equal(db.tables.inventory_transactions.length, 3)
})

test("missing: reservation released, no stock change, in needsAttention until the count is checked", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 2, kind: "missing", quantity: 2 })
  const id = (said as any).move.id
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(res(db, 2), "released")
  assert.equal(inv(db, 200), 5)
  assert.equal(db.tables.inventory_transactions.length, 0)
  assert.equal(events(db, "stock_missing_confirmed").length, 1)
  const before = await needsAttention(db, new Date("2026-11-30T10:00:00Z"))
  assert.equal(before.stockCountToCheck.length, 1)
  assert.equal(before.stockCountToCheck[0].moveId, id)
  assert.equal(before.stockCountToCheck[0].jobNumber, "JOB-2026-0005")
  assert.equal(before.stockCountToCheck[0].quantity, 2)
  const checked = await markCountChecked(db, actor, id)
  assert.equal(checked.ok, true)
  assert.equal(moveRow(db, id).count_checked_by, 9)
  assert.equal(events(db, "stock_count_checked").length, 1)
  assert.equal((await markCountChecked(db, actor, id) as any).status, 409)
  const after = await needsAttention(db, new Date("2026-11-30T10:00:00Z"))
  assert.equal(after.stockCountToCheck.length, 0)
})

test("needsAttention without the A2b table reads as nothing to check", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 2, kind: "missing", quantity: 2 })
  assert.equal((await confirmStockMove(db, actor, (said as any).move.id)).ok, true)
  assert.equal((await needsAttention(db, new Date("2026-11-30T10:00:00Z"))).stockCountToCheck.length, 1)
  const before = db.calls["job_order_stock_moves:select"] || 0
  db.failOn["job_order_stock_moves:select"] = "relation does not exist"
  db.failCode["job_order_stock_moves:select"] = "42P01"
  const a = await needsAttention(db, new Date("2026-11-30T10:00:00Z"))
  assert.ok(db.calls["job_order_stock_moves:select"] > before, "the injected failure was hit")
  assert.deepEqual(a.stockCountToCheck, [])
})

test("take confirm: the reservation update fails after the stock moved -> stock put back, move to check again", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
  const id = (said as any).move.id
  db.failOn["job_order_reservations:update"] = "boom"
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, false)
  assert.equal(inv(db, 100), 10)
  const m = moveRow(db, id)
  assert.equal(m.state, "to_check")
  assert.equal(m.inventory_id, null)
  assert.equal(m.confirmed_by, null)
  assert.equal(res(db, 1), "reserved")
  assert.equal(db.tables.inventory_transactions.length, 0)
  assert.equal(events(db, "stock_take_confirmed").length, 0)
})

test("refuse: move refused, reservation untouched, reason in the event", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
  const id = (said as any).move.id
  const r = await refuseStockMove(db, actor, id, "worker did not take it")
  assert.equal(r.ok, true)
  assert.equal(moveRow(db, id).state, "refused")
  assert.equal(res(db, 1), "reserved")
  assert.equal(inv(db, 100), 10)
  const e = events(db, "stock_move_refused")
  assert.equal(e.length, 1)
  assert.match(JSON.stringify(e[0].details), /worker did not take it/)
  // after a refusal a new move may be said
  assert.equal((await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })).ok, true)
})

test("closing the job after a confirmed take leaves the taken reservation taken", async () => {
  const db = make()
  await takenThree(db)
  const closed = await closeJob(db, actor, 5, { to: "closed", reason: "done" })
  assert.equal(closed.ok, true, JSON.stringify(closed))
  assert.equal(res(db, 1), "taken")
  assert.equal(res(db, 2), "released")
  assert.equal(inv(db, 100), 7)
})

test("panel lists the job's reservations with names and its moves", async () => {
  const db = make()
  await takenThree(db)
  const p = await stockMovesPanel(db, 5)
  assert.deepEqual(p.reservations.map((r) => [r.id, r.state, r.name]), [
    [1, "taken", "Belt"],
    [2, "reserved", "#88"],
  ])
  assert.equal(p.reservations[0].returnable, 3)
  assert.equal(p.moves.length, 1)
  assert.equal(p.moves[0].name, "Belt")
  assert.equal("unit_cost" in p.moves[0], false, "the panel carries no cost")
})

test("take confirm: the transaction row cannot be written -> stock put back, reservation reserved, move to check", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "take", quantity: 3 })
  const id = (said as any).move.id
  db.failOn["inventory_transactions:insert"] = "boom"
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, false)
  assert.equal((c as any).status, 500)
  assert.equal(inv(db, 100), 10)
  assert.equal(res(db, 1), "reserved")
  assert.equal(moveRow(db, id).state, "to_check")
  assert.equal(moveRow(db, id).inventory_id, null)
  assert.equal(events(db, "stock_take_confirmed").length, 0)
  delete db.failOn["inventory_transactions:insert"]
  assert.equal((await confirmStockMove(db, actor, id)).ok, true, "can be confirmed again")
  assert.equal(inv(db, 100), 7)
})

test("return confirm: the transaction row cannot be written -> stock taken out again, move to check", async () => {
  const db = make()
  await takenThree(db)
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 1 })
  const id = (said as any).move.id
  db.failOn["inventory_transactions:insert"] = "boom"
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, false)
  assert.equal((c as any).status, 500)
  assert.equal(inv(db, 100), 7)
  assert.equal(moveRow(db, id).state, "to_check")
  assert.equal(db.tables.inventory_transactions.length, 1)
  assert.equal(events(db, "stock_return_confirmed").length, 0)
})

test("missing confirm: the reservation cannot be released -> error, move to check", async () => {
  const db = make()
  const said = await sayStockMove(db, actor, 5, { reservationId: 2, kind: "missing", quantity: 2 })
  const id = (said as any).move.id
  db.failOn["job_order_reservations:update"] = "boom"
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, false)
  assert.equal((c as any).status, 500)
  assert.equal(moveRow(db, id).state, "to_check")
  assert.equal(res(db, 2), "reserved")
  assert.equal(events(db, "stock_missing_confirmed").length, 0)
})

test("summary late: a count to check adds its job once; a closed job's count does not count", async () => {
  const db = make()
  const base = (await jobSummary(db, NOW)).late
  await missingConfirmed(db)
  assert.equal((await jobSummary(db, NOW)).late, base + 1)
  // another late reason on the same job (a declined assignment) does not count it twice
  db.tables.job_order_assignments.push({ id: 50, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "declined", created_at: "2026-11-28T08:00:00Z" })
  assert.equal((await jobSummary(db, NOW)).late, base + 1)
  db.tables.job_order_assignments.pop()
  // a closed job's count to check does not count
  db.tables.job_orders.find((j: any) => j.id === 5).status = "closed"
  assert.equal((await jobSummary(db, NOW)).late, base)
  // ...but it is a stock problem: it stays in «يحتاج انتباه» after the job is closed
  assert.equal((await needsAttention(db, NOW)).stockCountToCheck.length, 1)
  db.tables.job_orders.find((j: any) => j.id === 5).status = "cancelled"
  assert.equal((await jobSummary(db, NOW)).late, base)
  assert.equal((await needsAttention(db, NOW)).stockCountToCheck.length, 1)
})

test("stockCountsToCheck filters count_checked_at in the query", () => {
  const src = read("lib/job-orders/stock-moves.ts")
  const fn = src.slice(src.indexOf("export async function stockCountsToCheck"))
  assert.match(fn.slice(0, 600), /\.is\("count_checked_at", null\)/)
  assert.doesNotMatch(fn.slice(0, 600), /filter\(\(m\) => !m\.count_checked_at\)/)
})

const req = (url: string, method: string, roles: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", "x-mm-roles": roles, "x-mm-user-id": "9", "x-mm-name": "Karim" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const jobCtx = (id: string) => ({ params: Promise.resolve({ id }) })
const midCtx = (mid: string) => ({ params: Promise.resolve({ mid }) })

test("routes: maintenance 200; accountant 403", async () => {
  const db = make()
  useDb(db)
  const list = await import("../../app/api/job-orders/[id]/stock-moves/route")
  const one = await import("../../app/api/job-orders/stock-moves/[mid]/route")
  const body = { reservationId: 1, kind: "take", quantity: 3 }
  assert.equal((await list.POST(req("http://t/api/job-orders/5/stock-moves", "POST", "accountant", body), jobCtx("5"))).status, 403)
  const said = await list.POST(req("http://t/api/job-orders/5/stock-moves", "POST", "maintenance", body), jobCtx("5"))
  assert.equal(said.status, 200)
  const mid = String((await said.json()).move.id)
  assert.equal((await list.GET(req("http://t/api/job-orders/5/stock-moves", "GET", "accountant"), jobCtx("5"))).status, 403)
  const got = await list.GET(req("http://t/api/job-orders/5/stock-moves", "GET", "maintenance"), jobCtx("5"))
  assert.equal(got.status, 200)
  assert.equal((await got.json()).moves.length, 1)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/stock-moves/${mid}`, "PATCH", "accountant", { action: "confirm" }), midCtx(mid))).status, 403)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/stock-moves/${mid}`, "PATCH", "maintenance", { action: "confirm" }), midCtx(mid))).status, 200)
  assert.equal(inv(db, 100), 7)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/stock-moves/${mid}`, "PATCH", "maintenance", { action: "eat" }), midCtx(mid))).status, 400)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/stock-moves/x`, "PATCH", "maintenance", { action: "confirm" }), midCtx("x"))).status, 400)
  const miss = await list.POST(req("http://t/api/job-orders/5/stock-moves", "POST", "maintenance", { reservationId: 2, kind: "missing", quantity: 2 }), jobCtx("5"))
  const mid2 = String((await miss.json()).move.id)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/stock-moves/${mid2}`, "PATCH", "maintenance", { action: "refuse", reason: "found it" }), midCtx(mid2))).status, 200)
  assert.equal((one as any).DELETE, undefined)
  assert.equal((list as any).DELETE, undefined)
})

test("routes while dark: maintenance 404", async () => {
  useDb(make(false))
  const list = await import("../../app/api/job-orders/[id]/stock-moves/route")
  assert.equal((await list.POST(req("http://t/api/job-orders/5/stock-moves", "POST", "maintenance", { reservationId: 1, kind: "take", quantity: 1 }), jobCtx("5"))).status, 404)
})

test("UI: order page shows the panel, attention list shows the count check, events and i18n keys exist", () => {
  assert.match(read("components/job-orders/order-page.tsx"), /<StockMovesPanel /)
  assert.match(read("components/modules/job-orders-module.tsx"), /stockCountToCheck/)
  const shared = read("components/job-orders/shared.ts")
  const I18N = read("lib/i18n-context.tsx")
  const AR_AT = I18N.indexOf("\n  ar: {")
  const en = I18N.slice(I18N.indexOf("\n  en: {"), AR_AT)
  const ar = I18N.slice(AR_AT)
  for (const e of ["stock_take_said", "stock_take_confirmed", "stock_return_confirmed", "stock_missing_confirmed", "stock_move_refused", "stock_count_checked"]) {
    assert.match(shared, new RegExp(`${e}: "jobs\\.event\\.${e}"`))
    assert.ok(en.includes(`"jobs.event.${e}"`), e)
    assert.ok(ar.includes(`"jobs.event.${e}"`), e)
  }
  const panel = read("components/job-orders/stock-moves-panel.tsx")
  const keys = [...panel.matchAll(/t\("([^"]+)"\)/g)].map((m) => m[1])
  assert.ok(keys.length > 5)
  for (const k of new Set(keys)) {
    assert.ok(en.includes(`"${k}"`), `EN ${k}`)
    assert.ok(ar.includes(`"${k}"`), `AR ${k}`)
  }
  assert.ok(ar.includes("خدته") && ar.includes("رجعت") && ar.includes("مش موجود") && ar.includes("راجع عدّ المخزن"))
  // workers never import stock moves (they carry the unit cost)
  for (const dir of ["app/m", "components/worker-upload"]) {
    const walk = (d: string): string[] =>
      fs.existsSync(path.join(REPO, d))
        ? fs.readdirSync(path.join(REPO, d), { withFileTypes: true }).flatMap((f) => (f.isDirectory() ? walk(path.join(d, f.name)) : [path.join(d, f.name)]))
        : []
    for (const f of walk(dir)) assert.doesNotMatch(read(f), /stock-moves/, f)
  }
})

test("return confirm: the transaction records the exact before/after it wrote, even if the row changes afterwards", async () => {
  const db = make()
  await takenThree(db)
  const said = await sayStockMove(db, actor, 5, { reservationId: 1, kind: "return", quantity: 1 })
  const id = (said as any).move.id
  assert.equal(inv(db, 100), 7)
  const realFrom = db.from.bind(db)
  let bumped = false
  db.from = (t: string) => {
    if (t === "inventory" && !bumped && inv(db, 100) === 8) {
      bumped = true
      db.tables.inventory.find((r: any) => r.inventory_id === 100).quantity = 20
    }
    return realFrom(t)
  }
  const c = await confirmStockMove(db, actor, id)
  assert.equal(c.ok, true, JSON.stringify(c))
  const tx = db.tables.inventory_transactions[db.tables.inventory_transactions.length - 1]
  assert.equal(Number(tx.quantity_before), 7)
  assert.equal(Number(tx.quantity_after), 8)
})
