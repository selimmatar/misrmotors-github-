// Stock hold (Batch 4E-stock). Decision: "after SO approval it should be ON HOLD, and after DP approval it should be
// DEDUCTED."
//
// The hold is DERIVED, never stored (inventory.pending_outbound is not used):
//   held(product) = sum over sales orders in HOLDING_SO_STATUSES of
//                   max(0, ordered qty of the order's STOCK lines of that product - qty already deducted)
//   deducted      = qty on SIGNED or APPROVED delivery permits of that order for that product (stock leaves at signing). Returns are NOT netted back
//                   in: a returned unit sits in an is_returned inventory row, which is already excluded from
//                   on-hand, so holding it again would subtract it twice. (If it is restocked it re-enters on-hand
//                   through the normal restock path and is simply available again.)
// Outsourced lines (no product_id / item_type 'outsourced') never hold or deduct stock.
//
// available = on-hand (non-returned inventory rows, all warehouses) - held. Returned-goods rows (is_returned) are
// never on-hand here, exactly like the existing availability checks.

//
// Quotation hold (owner request, 2026-10-28; only while isNewQuotationWorkflow()): a quotation that is waiting in
// "Approve quotations" (status sent/pending, not converted, not past order_date + validity_days) holds the stock of
// its non-outsourced lines too. It holds only what is free after the order holds: quotations are served oldest
// first (by id), so the newest quotation is the one that comes up short. A converted quotation holds nothing (its
// sales order holds instead), so nothing is counted twice.

import { isNewQuotationWorkflow } from "./workflow-switch"
import { readOptional } from "./job-orders/a2-read"

type Db = any // supabase-js client (or a test double)

/** Delivery-permit statuses whose stock has left: signed by the customer or approved (owner rule, 2026-11-12). */
export const STOCK_OUT_DP_STATUSES = ["SUBMITTED_SIGNED", "APPROVED"]

/** sales_orders.status values that put the order's undelivered stock on hold ('approved' = accountant approval). */
export const HOLDING_SO_STATUSES = ["accountant_approved", "ready_for_delivery", "shipped"]

export interface HoldOrder {
  so_id: number
  status: string
}
export interface HoldLine {
  so_id: number
  item_type?: string | null
  product_id: number | null
  quantity: number
}
export interface HoldPermit {
  permit_id: number
  sales_order_id: number
  status: string
}
export interface HoldPermitItem {
  permit_id: number
  product_id: number | null
  quantity: number
}

const num = (v: unknown) => Number(v) || 0

/** Max ids per `.in(...)` request so PostgREST URLs stay short. */
export const IN_CHUNK_SIZE = 100

/** Run `fetch` once per chunk of ids and concatenate the rows. An error in any chunk is thrown by the caller's `must`. */
export async function selectInChunks(ids: any[], fetch: (chunk: any[]) => PromiseLike<{ data?: any[] | null; error?: any }>, what: string): Promise<any[]> {
  const rows: any[] = []
  for (let i = 0; i < ids.length; i += IN_CHUNK_SIZE) {
    const result = await fetch(ids.slice(i, i + IN_CHUNK_SIZE))
    if (result.error) throw new Error(`${what}: ${result.error.message || result.error}`)
    rows.push(...(result.data || []))
  }
  return rows
}

/** Pure hold math. Inputs may contain rows of orders that do not hold; those are ignored. */
export function computeHeldByProduct(input: {
  orders: HoldOrder[]
  lines: HoldLine[]
  permits: HoldPermit[]
  permitItems: HoldPermitItem[]
  excludeSoId?: number
}): Map<number, number> {
  const holding = new Set(
    input.orders.filter((o) => HOLDING_SO_STATUSES.includes(o.status) && o.so_id !== input.excludeSoId).map((o) => o.so_id),
  )
  const held = new Map<number, number>()
  if (holding.size === 0) return held

  // ordered per (so, product): stock lines only
  const ordered = new Map<string, number>()
  for (const line of input.lines) {
    if (!holding.has(line.so_id) || !line.product_id) continue
    if (line.item_type && line.item_type !== "stock") continue
    const key = `${line.so_id}:${line.product_id}`
    ordered.set(key, (ordered.get(key) || 0) + num(line.quantity))
  }

  // deducted per (so, product): qty on permits whose stock has left (signed or approved; owner rule 2026-11-12)
  // (no return adjustment, see the header comment)
  const permitSo = new Map<number, number>()
  for (const p of input.permits) if (STOCK_OUT_DP_STATUSES.includes(p.status) && holding.has(p.sales_order_id)) permitSo.set(p.permit_id, p.sales_order_id)
  const approved = new Map<string, number>()
  for (const item of input.permitItems) {
    const soId = permitSo.get(item.permit_id)
    if (soId === undefined || !item.product_id) continue
    const key = `${soId}:${item.product_id}`
    approved.set(key, (approved.get(key) || 0) + num(item.quantity))
  }
  for (const [key, qty] of ordered) {
    const deducted = approved.get(key) || 0
    const hold = Math.max(0, qty - deducted)
    if (hold > 0) {
      const productId = Number(key.split(":")[1])
      held.set(productId, (held.get(productId) || 0) + hold)
    }
  }
  return held
}

/** sales_quotations.status values of a quotation that waits for the customer and so holds stock. */
export const HOLDING_QUOTATION_STATUSES = ["sent", "pending"]

export interface HoldQuotation {
  id: number
  status: string
  order_date?: string | null
  created_at?: string | null
  validity_days?: number | null
}
export interface HoldQuotationLine {
  quotation_id: number
  item_type?: string | null
  product_id: number | null
  quantity: number
}

/** Last day (YYYY-MM-DD) a quotation is valid: order_date (or created_at) + validity_days. null = no end date. */
export function quotationValidUntil(q: HoldQuotation): string | null {
  const start = q.order_date || q.created_at
  if (!start || q.validity_days === null || q.validity_days === undefined) return null
  const d = new Date(`${String(start).slice(0, 10)}T00:00:00Z`)
  if (Number.isNaN(d.getTime())) return null
  d.setUTCDate(d.getUTCDate() + Number(q.validity_days))
  return d.toISOString().slice(0, 10)
}

/** Sent, not converted and not expired on `today` (YYYY-MM-DD). */
export function isQuotationHolding(q: HoldQuotation, convertedIds: Set<number>, today: string): boolean {
  if (!HOLDING_QUOTATION_STATUSES.includes(q.status) || convertedIds.has(q.id)) return false
  const until = quotationValidUntil(q)
  return until === null || until >= today
}

export interface QuotationHolds {
  /** held per product, all holding quotations together */
  byProduct: Map<number, number>
  /** per quotation, per product: what it asks for and what it actually holds */
  byQuotation: Map<number, Map<number, { requested: number; held: number }>>
}

/** Pure quotation-hold math. `free` = per product, on-hand minus the order holds (never below 0). */
export function computeQuotationHolds(input: {
  quotations: HoldQuotation[]
  lines: HoldQuotationLine[]
  free: Map<number, number>
  convertedIds: Set<number>
  today: string
  excludeQuotationId?: number
}): QuotationHolds {
  const result: QuotationHolds = { byProduct: new Map(), byQuotation: new Map() }
  // excludeQuotationId (the quotation being checked or converted) still takes its turn in the line, so quotations
  // made after it cannot take its stock; only its own share is left out of byProduct.
  const holding = input.quotations
    .filter((q) => isQuotationHolding(q, input.convertedIds, input.today))
    .sort((a, b) => a.id - b.id)
  const left = new Map(input.free)
  for (const q of holding) {
    const wanted = new Map<number, number>()
    for (const line of input.lines) {
      if (line.quotation_id !== q.id || !line.product_id || line.item_type === "outsourced") continue
      wanted.set(Number(line.product_id), (wanted.get(Number(line.product_id)) || 0) + num(line.quantity))
    }
    const perProduct = new Map<number, { requested: number; held: number }>()
    for (const [productId, requested] of wanted) {
      const held = Math.max(0, Math.min(requested, left.get(productId) || 0))
      left.set(productId, (left.get(productId) || 0) - held)
      perProduct.set(productId, { requested, held })
      if (held > 0 && q.id !== input.excludeQuotationId) result.byProduct.set(productId, (result.byProduct.get(productId) || 0) + held)
    }
    result.byQuotation.set(q.id, perProduct)
  }
  return result
}

const must = (result: any, what: string): any[] => {
  if (result.error) throw new Error(`${what}: ${result.error.message || result.error}`)
  return result.data || []
}

/** Held quantity per product id across every holding sales order (optionally ignoring one order). Throws on query errors. */
export async function loadOrderHeldByProduct(db: Db, opts: { excludeSoId?: number } = {}): Promise<Map<number, number>> {
  const orders = must(await db.from("sales_orders").select("so_id, status").in("status", HOLDING_SO_STATUSES), "load holding orders") as HoldOrder[]
  const soIds = orders.map((o) => o.so_id).filter((id) => id !== opts.excludeSoId)
  if (soIds.length === 0) return new Map()
  const lines = (await selectInChunks(
    soIds,
    (chunk) => db.from("sales_order_items").select("so_id, item_type, product_id, quantity").in("so_id", chunk).eq("item_type", "stock"),
    "load order lines",
  )) as HoldLine[]
  const permits = (await selectInChunks(
    soIds,
    (chunk) => db.from("delivery_permits").select("permit_id, sales_order_id, status").in("sales_order_id", chunk).in("status", STOCK_OUT_DP_STATUSES),
    "load approved permits",
  )) as HoldPermit[]
  const permitIds = permits.map((p) => p.permit_id)
  const permitItems = (await selectInChunks(
    permitIds,
    (chunk) => db.from("delivery_permit_items").select("permit_id, product_id, quantity").in("permit_id", chunk),
    "load permit items",
  )) as HoldPermitItem[]
  return computeHeldByProduct({ orders, lines, permits, permitItems, excludeSoId: opts.excludeSoId })
}

const todayUtc = () => new Date().toISOString().slice(0, 10)

/** Quotation holds (see the header). `orderHeld` = loadOrderHeldByProduct; `onHand` = loadOnHandByProduct (all products). */
export async function loadQuotationHolds(
  db: Db,
  orderHeld: Map<number, number>,
  onHand: Map<number, number>,
  opts: { excludeQuotationId?: number; today?: string } = {},
): Promise<QuotationHolds> {
  const empty: QuotationHolds = { byProduct: new Map(), byQuotation: new Map() }
  if (!isNewQuotationWorkflow()) return empty
  const quotations = must(
    await db.from("sales_quotations").select("id, status, order_date, created_at, validity_days").in("status", HOLDING_QUOTATION_STATUSES),
    "load holding quotations",
  ) as HoldQuotation[]
  if (quotations.length === 0) return empty
  // A job order's quotation holds nothing: the job's reservation holds its stock instead (job orders A2a).
  const jobQuotations = new Set(
    (await readOptional<{ quotation_id: number }>(db.from("job_order_quotes").select("quotation_id"))).map((r) => Number(r.quotation_id)),
  )
  const ids = quotations.map((q) => q.id).filter((id) => !jobQuotations.has(Number(id)))
  if (ids.length === 0) return empty
  const converted = await selectInChunks(
    ids,
    (chunk) => db.from("sales_orders").select("parent_quotation_id").in("parent_quotation_id", chunk),
    "load converted quotations",
  )
  const convertedIds = new Set<number>(converted.map((r: any) => Number(r.parent_quotation_id)))
  const open = ids.filter((id) => !convertedIds.has(id))
  if (open.length === 0) return empty
  const lines = (await selectInChunks(
    open,
    (chunk) => db.from("sales_quotation_items").select("quotation_id, item_type, product_id, quantity").in("quotation_id", chunk),
    "load quotation lines",
  )) as HoldQuotationLine[]
  const free = new Map<number, number>()
  for (const [id, qty] of onHand) free.set(id, Math.max(0, qty - (orderHeld.get(id) || 0)))
  return computeQuotationHolds({ quotations, lines, free, convertedIds, today: opts.today || todayUtc(), excludeQuotationId: opts.excludeQuotationId })
}

export interface HoldOpts {
  excludeSoId?: number
  excludeQuotationId?: number
}

/** Held by orders and by quotations, per product. */
/**
 * Stock reserved for maintenance jobs (job orders A2a): Σ quantity of the `reserved` rows per product. `taken` and
 * `released` rows hold nothing. Before the job tables exist this is empty; any other read error throws.
 */
export async function loadJobHolds(db: Db): Promise<Map<number, number>> {
  const rows = await readOptional<{ product_id: number; quantity: number }>(
    db.from("job_order_reservations").select("product_id, quantity").eq("state", "reserved"),
  )
  const map = new Map<number, number>()
  for (const r of rows) if (r.product_id) map.set(Number(r.product_id), (map.get(Number(r.product_id)) || 0) + num(r.quantity))
  return map
}

export async function loadHoldSplit(
  db: Db,
  opts: HoldOpts = {},
): Promise<{ orders: Map<number, number>; quotations: QuotationHolds; jobs: Map<number, number>; total: Map<number, number> }> {
  const [orders, jobs] = await Promise.all([loadOrderHeldByProduct(db, { excludeSoId: opts.excludeSoId }), loadJobHolds(db)])
  // A job's reservation is as firm as an order: quotations only hold what is free after both.
  const firm = new Map(orders)
  for (const [id, qty] of jobs) firm.set(id, (firm.get(id) || 0) + qty)
  const quotations = isNewQuotationWorkflow()
    ? await loadQuotationHolds(db, firm, await loadOnHandByProduct(db), { excludeQuotationId: opts.excludeQuotationId })
    : { byProduct: new Map<number, number>(), byQuotation: new Map() }
  const total = new Map(firm)
  for (const [id, qty] of quotations.byProduct) total.set(id, (total.get(id) || 0) + qty)
  return { orders, quotations, jobs, total }
}

/** Held quantity per product id: holding sales orders plus (new workflow) holding quotations. Throws on query errors. */
export async function loadHeldByProduct(db: Db, opts: HoldOpts = {}): Promise<Map<number, number>> {
  return (await loadHoldSplit(db, opts)).total
}

/** Non-returned on-hand per product id (all warehouses). */
export async function loadOnHandByProduct(db: Db, productIds?: number[]): Promise<Map<number, number>> {
  const base = () => db.from("inventory").select("product_id, quantity").eq("is_returned", false)
  const rows = productIds ? await selectInChunks(productIds, (chunk) => base().in("product_id", chunk), "load inventory") : must(await base(), "load inventory")
  const map = new Map<number, number>()
  for (const r of rows) if (r.product_id) map.set(Number(r.product_id), (map.get(Number(r.product_id)) || 0) + num(r.quantity))
  return map
}

export interface Availability {
  onHand: number
  held: number
  available: number
}

/** onHand / held / available (never below 0) for the given products. */
export async function loadAvailability(db: Db, productIds: number[], opts: HoldOpts = {}): Promise<Map<number, Availability>> {
  const ids = [...new Set(productIds.filter((id) => Number.isInteger(id)))]
  const result = new Map<number, Availability>()
  if (ids.length === 0) return result
  const [onHand, held] = await Promise.all([loadOnHandByProduct(db, ids), loadHeldByProduct(db, opts)])
  for (const id of ids) {
    const o = onHand.get(id) || 0
    const h = held.get(id) || 0
    result.set(id, { onHand: o, held: h, available: Math.max(0, o - h) })
  }
  return result
}

export interface StockShortage {
  productId: number
  name: string
  needed: number
  available: number
}

const isStockItem = (item: any) => {
  const productId = item?.productId ?? item?.product_id
  if (productId === undefined || productId === null || productId === "") return false
  const type = item.itemType ?? item.item_type
  return item.itemCategory !== "OUTSOURCED" && type !== "outsourced"
}

/**
 * Stock the order would newly hold if this edit is saved, checked against what other orders leave free. Returns the
 * products that are short (empty = fine).
 * - An order becoming held (the accountant's approval) checks all of its undelivered stock lines.
 * - An order that already holds checks only the products whose undelivered quantity goes up, so a price or note
 *   edit on an order that is already short is never blocked.
 */
export async function checkSoStock(db: Db, soId: number, edit: { status?: string; items?: any[] }): Promise<StockShortage[]> {
  const so = must(await db.from("sales_orders").select("so_id, status").eq("so_id", soId).limit(1), "load sales order")[0]
  if (!so) return []
  const holdsNow = HOLDING_SO_STATUSES.includes(so.status)
  const holdsAfter = edit.status ? HOLDING_SO_STATUSES.includes(edit.status) : holdsNow
  if (!holdsAfter) return []

  const stored = must(
    await db.from("sales_order_items").select("product_id, quantity, item_type").eq("so_id", soId).eq("item_type", "stock"),
    "load order lines",
  ) as any[]
  const permits = must(await db.from("delivery_permits").select("permit_id").eq("sales_order_id", soId).in("status", STOCK_OUT_DP_STATUSES), "load permits whose stock left") as any[]
  const deducted = new Map<number, number>()
  if (permits.length) {
    const items = must(await db.from("delivery_permit_items").select("product_id, quantity").in("permit_id", permits.map((p) => p.permit_id)), "load permit items") as any[]
    for (const i of items) if (i.product_id) deducted.set(Number(i.product_id), (deducted.get(Number(i.product_id)) || 0) + num(i.quantity))
  }

  const sum = (lines: { product_id: any; quantity: any }[]) => {
    const m = new Map<number, number>()
    for (const l of lines) if (l.product_id) m.set(Number(l.product_id), (m.get(Number(l.product_id)) || 0) + num(l.quantity))
    return m
  }
  const before = sum(stored)
  const after = edit.items ? sum(edit.items.filter(isStockItem).map((i) => ({ product_id: i.productId ?? i.product_id, quantity: i.quantity }))) : before
  const undelivered = (m: Map<number, number>, id: number) => Math.max(0, (m.get(id) || 0) - (deducted.get(id) || 0))

  const toCheck = [...after.keys()].filter((id) => undelivered(after, id) > (holdsNow ? undelivered(before, id) : 0))
  if (toCheck.length === 0) return []
  const availability = await loadAvailability(db, toCheck, { excludeSoId: soId })
  const short = toCheck.filter((id) => undelivered(after, id) > (availability.get(id)?.available || 0))
  if (short.length === 0) return []
  const names = new Map<number, string>()
  for (const p of must(await db.from("products").select("product_id, product_name").in("product_id", short), "load products")) names.set(Number(p.product_id), p.product_name)
  return short.map((id) => ({ productId: id, name: names.get(id) || `#${id}`, needed: undelivered(after, id), available: availability.get(id)?.available || 0 }))
}
