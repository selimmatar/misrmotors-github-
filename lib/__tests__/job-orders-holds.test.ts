// Maintenance job orders A2a: stock reserved for a job joins the derived stock hold.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { loadJobHolds, loadHoldSplit, loadAvailability } from "../stock-hold"

const base = (seed: Record<string, any[]> = {}) =>
  new FakeDb({
    inventory: [{ inventory_id: 1, product_id: 7, quantity: 10, unit_cost: 100, is_returned: false }],
    sales_orders: [{ so_id: 1, status: "accountant_approved" }],
    sales_order_items: [{ so_id: 1, item_type: "stock", product_id: 7, quantity: 3 }],
    ...seed,
  }) as any

test("job quotation holds nothing; reservation holds once", async () => {
  const db = base({
    sales_quotations: [{ id: 50, status: "sent", order_date: "2026-11-29", created_at: "2026-11-29T00:00:00Z", validity_days: 30 }],
    sales_quotation_items: [{ quotation_id: 50, item_type: "inventory", product_id: 7, quantity: 2 }],
    job_order_quotes: [{ id: 1, job_id: 5, quotation_id: 50, status: "approved" }],
    job_order_reservations: [{ id: 1, job_id: 5, product_id: 7, quantity: 2, state: "reserved" }],
  })
  const split = await loadHoldSplit(db)
  assert.equal(split.jobs.get(7), 2)
  assert.equal(split.quotations.byProduct.get(7) ?? 0, 0)
  assert.equal(split.total.get(7), 5) // 3 order + 2 job
})

test("released and taken rows hold nothing", async () => {
  const db = base({
    job_order_reservations: [
      { id: 1, job_id: 5, product_id: 7, quantity: 2, state: "released" },
      { id: 2, job_id: 5, product_id: 7, quantity: 4, state: "taken" },
      { id: 3, job_id: 6, product_id: 7, quantity: 1, state: "reserved" },
    ],
  })
  assert.deepEqual([...(await loadJobHolds(db))], [[7, 1]])
})

test("availability = on-hand − orders − quotations − jobs, never below 0", async () => {
  const db = base({ job_order_reservations: [{ id: 1, job_id: 5, product_id: 7, quantity: 4, state: "reserved" }] })
  assert.deepEqual((await loadAvailability(db, [7])).get(7), { onHand: 10, held: 7, available: 3 })
  const over = base({ job_order_reservations: [{ id: 1, job_id: 5, product_id: 7, quantity: 40, state: "reserved" }] })
  assert.equal((await loadAvailability(over, [7])).get(7)?.available, 0)
})

test("missing reservations table holds nothing", async () => {
  const db = base()
  db.failOn["job_order_reservations:select"] = "relation does not exist"
  db.failCode["job_order_reservations:select"] = "42P01"
  assert.equal((await loadJobHolds(db)).size, 0)
  assert.equal((await loadHoldSplit(db)).total.get(7), 3)
  db.failCode["job_order_reservations:select"] = "XX000"
  await assert.rejects(loadJobHolds(db))
})
