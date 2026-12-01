// Maintenance job orders A2a: pricing of the needed parts.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { MARGIN_CHOICES, unitPrice, buildQuoteLines, neededPartsForPricing, stockFor } from "../job-orders/pricing"

const stock = (o: any = {}) => ({ partId: 1, kind: "stock" as const, productId: 7, name: "Belt", quantity: 2, unitCost: 100, ...o })
const buy = (o: any = {}) => ({ partId: 2, kind: "buy" as const, productId: null, name: "Valve", quantity: 1, unitCost: 50, ...o })

test("margin choices are 25 and 15 with no default", () => {
  assert.deepEqual([...MARGIN_CHOICES], [25, 15])
})

test("missing margin is refused", () => {
  const r: any = buildQuoteLines({ marginPct: undefined as any, labour: 0, parts: [stock()] })
  assert.equal(r.ok, false)
  assert.equal(r.status, 400)
})

test("25% on 100 is 125.00", () => {
  assert.equal(unitPrice(100, 25), 125)
})

test("rounds to 2 places (33.333 → 41.67 at 25%)", () => {
  assert.equal(unitPrice(33.333, 25), 41.67)
})

test("labour becomes one مصنعية line", () => {
  const r: any = buildQuoteLines({ marginPct: 25, labour: 300, parts: [stock(), buy()] })
  assert.equal(r.ok, true)
  const lab = r.lines.filter((l: any) => l.kind === "labour")
  assert.equal(lab.length, 1)
  assert.equal(lab[0].name, "مصنعية")
  assert.equal(lab[0].quantity, 1)
  assert.equal(lab[0].unitPrice, 300)
  assert.equal(lab[0].unitCost, 0)
  // 2 × 125 + 1 × 62.5 + 300
  assert.equal(r.net, 612.5)
  const none: any = buildQuoteLines({ marginPct: 15, labour: 0, parts: [stock()] })
  assert.equal(none.lines.some((l: any) => l.kind === "labour"), false)
})

test("stock quantity 1.5 is refused", () => {
  assert.equal((buildQuoteLines({ marginPct: 25, labour: 0, parts: [stock({ quantity: 1.5 })] }) as any).ok, false)
  assert.equal((buildQuoteLines({ marginPct: 25, labour: 0, parts: [stock({ productId: null })] }) as any).ok, false)
})

test("buy line without price is refused", () => {
  assert.equal((buildQuoteLines({ marginPct: 25, labour: 0, parts: [buy({ unitCost: 0 })] }) as any).ok, false)
  assert.equal((buildQuoteLines({ marginPct: 25, labour: -1, parts: [buy()] }) as any).ok, false)
  assert.equal((buildQuoteLines({ marginPct: 25, labour: 0, parts: [] }) as any).ok, false)
})

test("margin 600 refused", () => {
  assert.equal((buildQuoteLines({ marginPct: 600, labour: 0, parts: [stock()] }) as any).ok, false)
  assert.equal((buildQuoteLines({ marginPct: -5, labour: 0, parts: [stock()] }) as any).ok, false)
})

test("needed parts come from the latest visit only", async () => {
  const db = new FakeDb({
    job_order_visits: [
      { id: 1, job_id: 5, visit_date: "2026-11-20", arrived_at: "09:00" },
      { id: 2, job_id: 5, visit_date: "2026-11-25", arrived_at: "10:00" },
      { id: 3, job_id: 6, visit_date: "2026-11-28", arrived_at: "10:00" },
    ],
    job_order_parts: [
      { id: 10, job_id: 5, visit_id: 1, name: "Old belt", quantity: 1, state: "needed", product_id: null },
      { id: 11, job_id: 5, visit_id: 2, name: "Belt", quantity: 2, state: "needed", product_id: 7 },
      { id: 12, job_id: 5, visit_id: 2, name: "Fuse", quantity: 1, state: "installed", product_id: null },
      { id: 13, job_id: 6, visit_id: 3, name: "Other job", quantity: 1, state: "needed", product_id: null },
    ],
  }) as any
  const parts = await neededPartsForPricing(db, 5)
  assert.deepEqual(parts, [
    { partId: 11, name: "Belt", quantity: 2, productId: 7, installed: false },
    { partId: 12, name: "Fuse", quantity: 1, productId: null, installed: true },
  ])
  assert.deepEqual(await neededPartsForPricing(db, 99), [])
})

test("stock cost is the unit_cost of the fullest non-returned row", async () => {
  const db = new FakeDb({
    inventory: [
      { inventory_id: 1, product_id: 7, quantity: 2, unit_cost: 90, is_returned: false },
      { inventory_id: 2, product_id: 7, quantity: 5, unit_cost: 100, is_returned: false },
      { inventory_id: 3, product_id: 7, quantity: 50, unit_cost: 10, is_returned: true },
      { inventory_id: 4, product_id: 8, quantity: 0, unit_cost: 20, is_returned: false },
    ],
  }) as any
  const m = await stockFor(db, [7, 8, 9])
  assert.deepEqual(m.get(7), { available: 7, unitCost: 100, inventoryId: 2 })
  assert.equal(m.get(8)?.available, 0)
  assert.equal(m.has(9), false)
})
