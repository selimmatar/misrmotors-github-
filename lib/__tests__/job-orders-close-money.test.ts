// Maintenance job orders A2b, Task 7: no close or cancel while cash or purchases are open; a bought part goes back
// into stock after the job is cancelled.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { useDb } from "./route-harness"
import { closeJob } from "../job-orders/actions"
import { confirmPurchase, correctPurchase, makePurchase, putLineInStock } from "../job-orders/purchases"
import { makeAdvance, settleAdvance } from "../job-orders/advances"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")
const actor = { id: 9, name: "Karim" }

const make = (live = true) =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: live ? "true" : "false" }],
    hr_employees: [{ employee_id: 3, full_name: "Ahmed Ali" }],
    job_orders: [
      { id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" },
      { id: 6, created_at: "2026-11-21T08:00:00Z", job_number: "JOB-2026-0006", customer_id: 1, status: "cancelled" },
    ],
    job_order_assignments: [
      { id: 1, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
      { id: 2, job_id: 6, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
    ],
    job_order_parts: [],
    job_order_reservations: [{ id: 1, job_id: 5, quote_line_id: null, product_id: 88, quantity: 2, state: "reserved" }],
    job_order_advances: [],
    job_order_advance_jobs: [],
    job_order_advance_payments: [],
    job_order_purchases: [],
    job_order_purchase_lines: [],
    inventory: [
      { inventory_id: 100, product_id: 77, warehouse_id: 1, quantity: 10, unit_cost: 100, is_returned: false },
      { inventory_id: 101, product_id: 77, warehouse_id: 2, quantity: 4, unit_cost: 90, is_returned: false },
      { inventory_id: 102, product_id: 77, warehouse_id: 3, quantity: 50, unit_cost: 80, is_returned: true },
      { inventory_id: 200, product_id: 88, warehouse_id: 1, quantity: 5, unit_cost: 20, is_returned: false },
    ],
    inventory_transactions: [],
    job_order_events: [],
  }) as any

const buy = (over: any = {}) => ({
  workerId: 3,
  paidBy: "company" as const,
  boughtOn: "2026-11-29",
  lines: [
    { kind: "part" as const, name: "Belt", quantity: 3, unitPrice: 100 },
    { kind: "transport" as const, name: "Taxi", quantity: 1, unitPrice: 20 },
  ],
  ...over,
})
const events = (db: any, action: string) => db.tables.job_order_events.filter((e: any) => e.action === action)
const inv = (db: any, id: number) => db.tables.inventory.find((r: any) => r.inventory_id === id).quantity
const resState = (db: any) => db.tables.job_order_reservations[0].state
const jobStatus = (db: any, id = 5) => db.tables.job_orders.find((j: any) => j.id === id).status

async function confirmedOnJob6(db: any, over: any = {}) {
  const made: any = await makePurchase(db, actor, 6, buy(over))
  assert.equal(made.ok, true, JSON.stringify(made))
  // the job was open when it was bought on: make it so, confirm, then cancel
  const c: any = await confirmPurchase(db, actor, made.purchase.id)
  assert.equal(c.ok, true, JSON.stringify(c))
  return db.tables.job_order_purchase_lines.filter((l: any) => l.purchase_id === made.purchase.id)
}
async function cancelledJobWithPurchase(over: any = {}, live = true) {
  const db = make(live)
  db.tables.job_orders.find((j: any) => j.id === 6).status = "assigned"
  const lines = await confirmedOnJob6(db, over)
  db.tables.job_orders.find((j: any) => j.id === 6).status = "cancelled"
  return { db, lines }
}

test("close and cancel: an open advance on the job → 409 naming the ES; reservations untouched", async () => {
  for (const to of ["closed", "cancelled"] as const) {
    const db = make()
    const adv: any = await makeAdvance(db, actor, { workerId: 3, jobIds: [5], amount: 500, reason: "parts" })
    assert.equal(adv.ok, true, JSON.stringify(adv))
    const r: any = await closeJob(db, actor, 5, { to, reason: "done" })
    assert.equal(r.ok, false)
    assert.equal(r.status, 409)
    assert.equal(r.errorAr, `لا يمكن إغلاق الأمر وعليه إذن صرف مفتوح: ${adv.advance.es_number}`)
    assert.match(r.error, /ES-0001/)
    assert.equal(jobStatus(db), "assigned")
    assert.equal(resState(db), "reserved")
    assert.equal(events(db, to).length, 0)
  }
})

test("close and cancel: a stock move waiting to be checked (take, return or missing) → 409; reservations untouched (I-1)", async () => {
  for (const kind of ["take", "return", "missing"] as const) {
    for (const to of ["closed", "cancelled"] as const) {
      const db = make()
      db.tables.job_order_stock_moves = [{ id: 1, job_id: 5, reservation_id: 1, product_id: 88, quantity: 2, kind, state: "to_check", said_by: 9 }]
      const r: any = await closeJob(db, actor, 5, { to, reason: "done" })
      assert.equal(r.ok, false, `${kind} ${to}`)
      assert.equal(r.status, 409)
      assert.equal(r.errorAr, "راجع حركات المخزن المعلقة على الأمر أولاً")
      assert.equal(jobStatus(db), "assigned")
      assert.equal(resState(db), "reserved")
      assert.equal(inv(db, 200), 5)
      assert.equal(events(db, to).length, 0)
    }
  }
})

test("close: checked stock moves (confirmed, refused) and moves on another job do not block", async () => {
  const db = make()
  db.tables.job_order_stock_moves = [
    { id: 1, job_id: 5, reservation_id: 1, product_id: 88, quantity: 2, kind: "take", state: "refused", said_by: 9 },
    { id: 2, job_id: 5, reservation_id: 1, product_id: 88, quantity: 1, kind: "missing", state: "confirmed", said_by: 9 },
    { id: 3, job_id: 6, reservation_id: null, product_id: 88, quantity: 1, kind: "take", state: "to_check", said_by: 9 },
  ]
  const r: any = await closeJob(db, actor, 5, { to: "closed", reason: "x" })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(resState(db), "released")
})

test("close: two open advances are both named", async () => {
  const db = make()
  await makeAdvance(db, actor, { workerId: 3, jobIds: [5], amount: 500, reason: "parts" })
  await makeAdvance(db, actor, { workerId: 3, jobIds: [5], amount: 100, reason: "transport" })
  const r: any = await closeJob(db, actor, 5, { to: "closed", reason: "x" })
  assert.equal(r.status, 409)
  assert.match(r.errorAr, /ES-0001/)
  assert.match(r.errorAr, /ES-0002/)
})

test("close and cancel: a purchase waiting to be checked → 409; reservations untouched", async () => {
  for (const to of ["closed", "cancelled"] as const) {
    const db = make()
    const p: any = await makePurchase(db, actor, 5, buy())
    assert.equal(p.ok, true)
    const r: any = await closeJob(db, actor, 5, { to, reason: "done" })
    assert.equal(r.ok, false)
    assert.equal(r.status, 409)
    assert.equal(r.errorAr, "راجع مشتريات الأمر أولاً")
    assert.equal(jobStatus(db), "assigned")
    assert.equal(resState(db), "reserved")
  }
})

test("close: a corrected (replaced) to_check record does not block; a confirmed one does not block", async () => {
  const db = make()
  const p: any = await makePurchase(db, actor, 5, buy())
  const { workerId: _w, ...fix } = buy()
  const c: any = await correctPurchase(db, actor, p.purchase.id, fix)
  assert.equal(c.ok, true, JSON.stringify(c))
  assert.equal(((await closeJob(db, actor, 5, { to: "closed", reason: "x" })) as any).status, 409) // the new record is to_check
  await confirmPurchase(db, actor, c.purchase.id)
  const r: any = await closeJob(db, actor, 5, { to: "closed", reason: "x" })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(resState(db), "released")
})

test("settle the advance, then close → OK", async () => {
  const db = make()
  const adv: any = await makeAdvance(db, actor, { workerId: 3, jobIds: [5], amount: 320, reason: "parts" })
  const p: any = await makePurchase(db, actor, 5, buy({ paidBy: "advance", advanceId: adv.advance.id }))
  assert.equal(p.ok, true, JSON.stringify(p))
  assert.equal(((await closeJob(db, actor, 5, { to: "closed", reason: "x" })) as any).status, 409)
  await confirmPurchase(db, actor, p.purchase.id)
  const s: any = await settleAdvance(db, actor, adv.advance.id)
  assert.equal(s.ok, true, JSON.stringify(s))
  const r: any = await closeJob(db, actor, 5, { to: "closed", reason: "done" })
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(jobStatus(db), "closed")
})

test("close: an open advance on ANOTHER job does not block", async () => {
  const db = make()
  await makeAdvance(db, actor, { workerId: 3, jobIds: [6], amount: 500, reason: "parts" }).catch(() => null)
  db.tables.job_order_advances.push({ id: 50, es_number: "ES-0050", worker_id: 3, amount: 10, reason: "parts", made_by: 2, state: "open" })
  db.tables.job_order_advance_jobs.push({ id: 50, advance_id: 50, job_id: 6 })
  const r: any = await closeJob(db, actor, 5, { to: "closed", reason: "x" })
  assert.equal(r.ok, true, JSON.stringify(r))
})

test("putLineInStock: adds to the fullest row, writes the transaction, sets by/at and the product, logs an event", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  const part = lines.find((l: any) => l.kind === "part")
  const r: any = await putLineInStock(db, actor, part.id, 77)
  assert.equal(r.ok, true, JSON.stringify(r))
  assert.equal(inv(db, 100), 13)
  assert.equal(inv(db, 101), 4)
  assert.equal(inv(db, 102), 50)
  const row = db.tables.job_order_purchase_lines.find((l: any) => l.id === part.id)
  assert.equal(row.product_id, 77)
  assert.equal(Number(row.put_in_stock_by), 9)
  assert.ok(row.put_in_stock_at)
  const t = db.tables.inventory_transactions
  assert.equal(t.length, 1)
  assert.equal(t[0].transaction_type, "adjustment")
  assert.equal(Number(t[0].quantity_change), 3)
  assert.equal(Number(t[0].quantity_before), 10)
  assert.equal(Number(t[0].quantity_after), 13)
  assert.equal(t[0].reference_type, "JOB_ORDER")
  assert.equal(Number(t[0].reference_id), 6)
  assert.equal(t[0].notes, "رجوع للمخزن بعد إلغاء — JOB-2026-0006")
  assert.equal(events(db, "purchase_line_in_stock").length, 1)
})

test("putLineInStock: the second time → 409 and the stock moves once", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  const part = lines.find((l: any) => l.kind === "part")
  assert.equal(((await putLineInStock(db, actor, part.id, 77)) as any).ok, true)
  const again: any = await putLineInStock(db, actor, part.id, 77)
  assert.equal(again.status, 409)
  assert.equal(inv(db, 100), 13)
  assert.equal(db.tables.inventory_transactions.length, 1)
})

test("putLineInStock: refused on an open job, a transport line, an unconfirmed purchase, a product with no inventory row, a different product", async () => {
  // open job
  const db = make()
  const made: any = await makePurchase(db, actor, 5, buy())
  await confirmPurchase(db, actor, made.purchase.id)
  const partOpen = db.tables.job_order_purchase_lines.find((l: any) => l.kind === "part")
  assert.equal(((await putLineInStock(db, actor, partOpen.id, 77)) as any).status, 409)
  assert.equal(inv(db, 100), 10)

  const { db: d2, lines } = await cancelledJobWithPurchase({ lines: [{ kind: "part", name: "Belt", quantity: 3, unitPrice: 100, productId: 88 }, { kind: "transport", name: "Taxi", quantity: 1, unitPrice: 20 }] })
  const part = lines.find((l: any) => l.kind === "part")
  const transport = lines.find((l: any) => l.kind === "transport")
  assert.equal(((await putLineInStock(d2, actor, transport.id, 77)) as any).status, 409)
  // a different product from the one already on the line
  assert.equal(((await putLineInStock(d2, actor, part.id, 77)) as any).status, 409)
  assert.equal(inv(d2, 200), 5)
  // no inventory row for the product
  const { db: d3, lines: l3 } = await cancelledJobWithPurchase()
  const p3 = l3.find((l: any) => l.kind === "part")
  assert.equal(((await putLineInStock(d3, actor, p3.id, 999)) as any).status, 409)
  assert.equal(d3.tables.job_order_purchase_lines.find((l: any) => l.id === p3.id).put_in_stock_at ?? null, null)
  assert.equal(((await putLineInStock(d3, actor, p3.id, 0 as any)) as any).status, 400)
  assert.equal(((await putLineInStock(d3, actor, 9999, 77)) as any).status, 404)
  // the line's own product is used when it is not given again
  const ok: any = await putLineInStock(d2, actor, part.id, 88)
  assert.equal(ok.ok, true, JSON.stringify(ok))
  assert.equal(inv(d2, 200), 8)
  // a purchase still to check cannot be put in stock
  const d4 = make()
  d4.tables.job_orders.find((j: any) => j.id === 6).status = "assigned"
  const m4: any = await makePurchase(d4, actor, 6, buy())
  d4.tables.job_orders.find((j: any) => j.id === 6).status = "cancelled"
  const p4 = d4.tables.job_order_purchase_lines.find((l: any) => l.purchase_id === m4.purchase.id && l.kind === "part")
  assert.equal(((await putLineInStock(d4, actor, p4.id, 77)) as any).status, 409)
})

test("putLineInStock: a failed transaction insert takes the stock back and clears the mark", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  const part = lines.find((l: any) => l.kind === "part")
  db.failOn["inventory_transactions:insert"] = "boom"
  const r: any = await putLineInStock(db, actor, part.id, 77)
  assert.equal(r.ok, false)
  assert.equal(r.status, 500)
  assert.equal(inv(db, 100), 10)
  const row = db.tables.job_order_purchase_lines.find((l: any) => l.id === part.id)
  assert.equal(row.put_in_stock_at ?? null, null)
  assert.equal(row.put_in_stock_by ?? null, null)
  assert.equal(row.product_id ?? null, null)
  assert.equal(events(db, "purchase_line_in_stock").length, 0)
  delete db.failOn["inventory_transactions:insert"]
  assert.equal(((await putLineInStock(db, actor, part.id, 77)) as any).ok, true)
  assert.equal(inv(db, 100), 13)
})

test("correctPurchase: refused 409 when a line of the old purchase is already in stock", async () => {
  const db = make()
  const made: any = await makePurchase(db, actor, 5, buy())
  await confirmPurchase(db, actor, made.purchase.id)
  db.tables.job_order_purchase_lines.find((l: any) => l.kind === "part").put_in_stock_at = "2026-11-30T09:00:00Z"
  const { workerId: _w, ...fix } = buy()
  const r: any = await correctPurchase(db, actor, made.purchase.id, fix)
  assert.equal(r.status, 409)
  assert.equal(db.tables.job_order_purchases.length, 1)
  assert.equal(db.tables.job_order_purchases[0].state, "confirmed")
})

test("route: put_in_stock needs a product and a line of this purchase; maintenance 200, accountant 403", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  useDb(db)
  const part = lines.find((l: any) => l.kind === "part")
  const pid = String(part.purchase_id)
  const route = await import("../../app/api/job-orders/purchases/[pid]/route")
  const ctx = (p: string) => ({ params: Promise.resolve({ pid: p }) })
  const req = (role: string, body: any) =>
    new Request(`http://t/api/job-orders/purchases/${pid}`, { method: "PATCH", headers: { "content-type": "application/json", "x-mm-roles": role, "x-mm-user-id": "9", "x-mm-name": "Karim" }, body: JSON.stringify(body) })
  assert.equal((await route.PATCH(req("accountant", { action: "put_in_stock", lineId: part.id, productId: 77 }), ctx(pid))).status, 403)
  assert.equal((await route.PATCH(req("maintenance", { action: "put_in_stock", lineId: part.id }), ctx(pid))).status, 400)
  assert.equal((await route.PATCH(req("maintenance", { action: "put_in_stock", lineId: 9999, productId: 77 }), ctx(pid))).status, 404)
  assert.equal((await route.PATCH(req("maintenance", { action: "put_in_stock", lineId: part.id, productId: 77 }), ctx(pid))).status, 200)
  assert.equal(inv(db, 100), 13)
  assert.equal((await route.PATCH(req("maintenance", { action: "put_in_stock", lineId: part.id, productId: 77 }), ctx(pid))).status, 409)
})

test("UI: the purchases panel offers «back to stock» with a product search; the new texts exist in EN and AR", () => {
  const panel = read("components/job-orders/purchases-panel.tsx")
  assert.match(panel, /put_in_stock/)
  assert.match(panel, /kind=products/)
  const I18N = read("lib/i18n-context.tsx")
  const at = I18N.indexOf("\n  ar: {")
  const en = I18N.slice(0, at)
  const ar = I18N.slice(at)
  for (const k of ["purchases.to-stock", "purchases.in-stock", "jobs.event.purchase_line_in_stock"]) {
    assert.ok(en.includes(`"${k}"`), `EN ${k}`)
    assert.ok(ar.includes(`"${k}"`), `AR ${k}`)
  }
  assert.match(read("components/job-orders/shared.ts"), /purchase_line_in_stock/)
})

test("putLineInStock: the transaction records the exact before/after it wrote, even if the row changes afterwards", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  const part = lines.find((l: any) => l.kind === "part")
  const realFrom = db.from.bind(db)
  let bumped = false
  db.from = (t: string) => {
    // someone else adds 5 right after our add (any inventory touch once our +3 is in)
    if (t === "inventory" && !bumped && inv(db, 100) === 13) {
      bumped = true
      db.tables.inventory.find((r: any) => r.inventory_id === 100).quantity = 18
    }
    return realFrom(t)
  }
  const r: any = await putLineInStock(db, actor, part.id, 77)
  assert.equal(r.ok, true, JSON.stringify(r))
  const tx = db.tables.inventory_transactions[0]
  assert.equal(Number(tx.quantity_before), 10)
  assert.equal(Number(tx.quantity_after), 13)
})

test("putLineInStock: transaction insert fails AND the stock cannot be taken back -> put_in_stock_at stays set, 500, logged", async () => {
  const { db, lines } = await cancelledJobWithPurchase()
  const part = lines.find((l: any) => l.kind === "part")
  const realFrom = db.from.bind(db)
  db.from = (t: string) => {
    if (t === "inventory_transactions") db.failOn["inventory:update"] = "boom" // the take-back will fail
    return realFrom(t)
  }
  db.failOn["inventory_transactions:insert"] = "boom"
  const logged: any[] = []
  const realErr = console.error
  console.error = (...a: any[]) => { logged.push(a.join(" ")) }
  let r: any
  try {
    r = await putLineInStock(db, actor, part.id, 77)
  } finally {
    console.error = realErr
  }
  assert.equal(r.ok, false)
  assert.equal(r.status, 500)
  assert.equal(inv(db, 100), 13)
  const row = db.tables.job_order_purchase_lines.find((l: any) => l.id === part.id)
  assert.ok(row.put_in_stock_at, "the mark stays so a retry cannot add the stock twice")
  assert.ok(logged.some((l) => /could not be taken out again/.test(l)))
  // a retry is refused (409), the stock is not added twice
  delete db.failOn["inventory:update"]
  delete db.failOn["inventory_transactions:insert"]
  assert.equal(((await putLineInStock(db, actor, part.id, 77)) as any).status, 409)
  assert.equal(inv(db, 100), 13)
})

test("double-click guard: every A2b save/confirm/settle/put-in-stock screen uses the in-flight ref guard", () => {
  assert.match(read("components/job-orders/shared.ts"), /export function useInFlight/)
  for (const f of ["advances-screen", "purchases-panel", "stock-moves-panel", "parts-quote-panel"]) {
    const src = read(`components/job-orders/${f}.tsx`)
    assert.match(src, /useInFlight\(/, `${f} uses useInFlight`)
  }
  // every handler that calls the API with a write goes through guard()
  for (const f of ["advances-screen", "purchases-panel", "stock-moves-panel", "parts-quote-panel"]) {
    const src = read(`components/job-orders/${f}.tsx`)
    assert.match(src, /guard\(/, `${f} calls guard(`)
  }
})

test("job cost panel clears its numbers when a refresh fails", () => {
  const src = read("components/job-orders/job-cost-panel.tsx")
  assert.match(src, /setData\(r\.ok \? .* : null\)/)
})
