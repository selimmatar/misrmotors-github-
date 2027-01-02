// Delivery cost on quotations and sales orders (owner approved 2026-12-14 / 2026-12-20; database 2027-01-01).
// A zone (or no delivery) gives an amount the person can change. «إضافة التوصيل إلى أسعار الأصناف» on: the amount is
// spread over the items by their value, so the customer sees only item prices. Off: prices stay; the amount is only
// our cost. There is never a delivery line on the printed papers or the e-invoice. The real cost is entered on the
// delivery permit by the accountant or the CEO; profit uses it when there is one, else the estimate.

export const MAX_DELIVERY_AMOUNT = 10_000_000

export type DeliveryZone = { id: number; nameAr: string; nameEn: string; defaultAmount: number; active: boolean; sortOrder: number }

/** What the person chose on a quotation / sales order. zoneId null = no delivery. */
export type DeliveryChoice = { zoneId: number | null; amount: number | null; inPrices: boolean }

export type DeliveryFields = { delivery_zone_id: number | null; delivery_cost: number | null; delivery_in_prices: boolean }

export const NO_DELIVERY: DeliveryChoice = { zoneId: null, amount: null, inPrices: false }

const round2 = (n: number) => Math.round(n * 100) / 100

export function zoneFromRow(r: any): DeliveryZone {
  return {
    id: Number(r.zone_id),
    nameAr: String(r.name_ar ?? "").trim(),
    nameEn: String(r.name_en ?? "").trim(),
    defaultAmount: Number(r.default_amount) || 0,
    active: r.is_active !== false,
    sortOrder: Number(r.sort_order) || 0,
  }
}

export function choiceFromRow(r: any): DeliveryChoice {
  const zoneId = r?.delivery_zone_id != null && Number(r.delivery_zone_id) > 0 ? Number(r.delivery_zone_id) : null
  if (zoneId === null) return NO_DELIVERY
  const amount = r?.delivery_cost != null && Number.isFinite(Number(r.delivery_cost)) ? Number(r.delivery_cost) : null
  return { zoneId, amount, inPrices: r?.delivery_in_prices === true && (amount ?? 0) > 0 }
}

/**
 * The delivery fields a save request sent, checked. `null` when the request sent none of them (an edit from a screen
 * that does not show delivery leaves the saved ones alone).
 */
export function cleanDelivery(body: any): { ok: true; fields: DeliveryFields | null } | { ok: false; error: string } {
  if (!body || !("delivery_zone_id" in body || "delivery_cost" in body || "delivery_in_prices" in body)) return { ok: true, fields: null }
  const rawZone = body.delivery_zone_id
  if (rawZone === null || rawZone === undefined || rawZone === "" || rawZone === 0 || rawZone === "0") {
    return { ok: true, fields: { delivery_zone_id: null, delivery_cost: null, delivery_in_prices: false } }
  }
  const zoneId = Number(rawZone)
  if (!Number.isInteger(zoneId) || zoneId <= 0) return { ok: false, error: "The delivery zone is not valid" }
  const rawAmount = body.delivery_cost
  const amount = rawAmount === null || rawAmount === undefined || rawAmount === "" ? 0 : Number(rawAmount)
  if (!Number.isFinite(amount) || amount < 0 || amount > MAX_DELIVERY_AMOUNT) return { ok: false, error: "The delivery amount is not valid" }
  return { ok: true, fields: { delivery_zone_id: zoneId, delivery_cost: round2(amount), delivery_in_prices: body.delivery_in_prices === true && amount > 0 } }
}

/** The columns a choice is saved as. */
export const deliveryFields = (c: DeliveryChoice): DeliveryFields =>
  c.zoneId === null
    ? { delivery_zone_id: null, delivery_cost: null, delivery_in_prices: false }
    : { delivery_zone_id: c.zoneId, delivery_cost: round2(Math.max(0, c.amount ?? 0)), delivery_in_prices: c.inPrices && (c.amount ?? 0) > 0 }

/** The part of the delivery amount that is inside the item prices. */
export const amountInPrices = (c: DeliveryChoice) => (c.zoneId !== null && c.inPrices ? Math.max(0, c.amount ?? 0) : 0)

/**
 * Item prices moved from carrying `fromAmount` of delivery to carrying `toAmount`, spread by each line's value (every
 * price is scaled by the same factor). Lines with no value, or an order with nothing left after the old amount is
 * taken out, stay as they are.
 */
export function rescalePrices(lines: { quantity: number; unitPrice: number }[], fromAmount: number, toAmount: number): number[] {
  const value = lines.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unitPrice) || 0), 0)
  const base = value - Math.max(0, fromAmount)
  if (!(value > 0) || !(base > 0) || fromAmount === toAmount) return lines.map((l) => Number(l.unitPrice) || 0)
  const factor = (base + Math.max(0, toAmount)) / value
  return lines.map((l) => round2((Number(l.unitPrice) || 0) * factor))
}

type PriceLine = { quantity: number; unitPrice: number }

/** Saved prices with the delivery taken out: what the approval / Edit windows show and edit (lib/delivery-cost.ts). */
export const basePrices = (stored: PriceLine[], choice: DeliveryChoice) => rescalePrices(stored, amountInPrices(choice), 0)

/**
 * The prices a window saves: the stored ones while no line and no delivery amount changed (so a save of other fields
 * never moves a price by rounding), else the base prices with the delivery spread in by value. A removed line or a new
 * quantity therefore keeps the whole delivery amount in the prices.
 */
export function pricesToSave(
  base: PriceLine[],
  choice: DeliveryChoice,
  start: { base: PriceLine[]; stored: number[]; choice: DeliveryChoice },
): number[] {
  const same =
    amountInPrices(choice) === amountInPrices(start.choice) &&
    base.length === start.base.length &&
    base.every((l, k) => Number(l.quantity) === Number(start.base[k].quantity) && Number(l.unitPrice) === Number(start.base[k].unitPrice))
  return same ? [...start.stored] : spreadPrices(base, amountInPrices(choice))
}

/** Prices with the delivery amount spread into them (from prices that carry none). */
export const spreadPrices = (lines: { quantity: number; unitPrice: number }[], amount: number) => rescalePrices(lines, 0, amount)

/** How much the item prices go up, as a share (0.05 = 5%), for the note under the switch. */
export function spreadShare(itemsValue: number, amount: number): number {
  return itemsValue > 0 && amount > 0 ? amount / itemsValue : 0
}

/**
 * The delivery cost that counts against an order's profit: the real costs entered on its delivery permits when any
 * is entered, else the estimate on the order.
 */
export function deliveryCostForProfit(order: { delivery_zone_id?: any; delivery_cost?: any } | null, permits: { actual_delivery_cost?: any }[] = []) {
  const actual = permits.filter((p) => p?.actual_delivery_cost != null && Number.isFinite(Number(p.actual_delivery_cost)))
  if (actual.length) return { amount: round2(actual.reduce((s, p) => s + Number(p.actual_delivery_cost), 0)), source: "actual" as const }
  const estimate = order && order.delivery_zone_id != null && order.delivery_cost != null ? Number(order.delivery_cost) : 0
  return estimate > 0 ? { amount: round2(estimate), source: "estimate" as const } : { amount: 0, source: "none" as const }
}

/** The zones list as sent by the Settings screen, checked. */
export function cleanZones(rows: any): { ok: true; zones: { zone_id: number | null; name_ar: string; name_en: string; default_amount: number; is_active: boolean; sort_order: number }[] } | { ok: false; error: string } {
  if (!Array.isArray(rows) || rows.length === 0 || rows.length > 30) return { ok: false, error: "Send between 1 and 30 zones" }
  const out = []
  for (const [i, r] of rows.entries()) {
    const nameAr = String(r?.nameAr ?? "").trim()
    const nameEn = String(r?.nameEn ?? "").trim()
    if (!nameAr && !nameEn) return { ok: false, error: `Zone ${i + 1} needs a name` }
    if (nameAr.length > 80 || nameEn.length > 80) return { ok: false, error: `Zone ${i + 1}: the name is too long` }
    const amount = r?.defaultAmount === "" || r?.defaultAmount == null ? 0 : Number(r.defaultAmount)
    if (!Number.isFinite(amount) || amount < 0 || amount > MAX_DELIVERY_AMOUNT) return { ok: false, error: `Zone ${i + 1}: the amount is not valid` }
    const id = r?.id == null ? null : Number(r.id)
    if (id !== null && (!Number.isInteger(id) || id <= 0)) return { ok: false, error: `Zone ${i + 1} is not valid` }
    out.push({ zone_id: id, name_ar: nameAr || nameEn, name_en: nameEn || nameAr, default_amount: round2(amount), is_active: r?.active !== false, sort_order: i + 1 })
  }
  return { ok: true, zones: out }
}

export type ZoneReportRow = {
  zoneId: number
  nameAr: string
  nameEn: string
  orders: number
  estimate: number
  /** orders with a real cost entered on at least one of their permits */
  withReal: number
  /** the estimate of those orders only, so it compares with `real` */
  estimateOfReal: number
  real: number
  /** real − estimate, over the orders that have a real cost */
  difference: number
}

/**
 * Estimate against real delivery cost, per zone (owner 2026-12-14). `orders`: the orders in the period that have a
 * zone; `permits`: their permits' real costs.
 */
export function zoneReport(
  orders: { so_id: any; delivery_zone_id: any; delivery_cost: any }[],
  permits: { sales_order_id: any; actual_delivery_cost: any }[],
  zones: DeliveryZone[],
): ZoneReportRow[] {
  const realBySo = new Map<number, number>()
  for (const p of permits) {
    if (p?.actual_delivery_cost == null || !Number.isFinite(Number(p.actual_delivery_cost))) continue
    const so = Number(p.sales_order_id)
    realBySo.set(so, (realBySo.get(so) || 0) + Number(p.actual_delivery_cost))
  }
  const byZone = new Map<number, ZoneReportRow>()
  for (const o of orders) {
    const zoneId = Number(o.delivery_zone_id)
    if (!(zoneId > 0)) continue
    const z = zones.find((x) => x.id === zoneId)
    const row =
      byZone.get(zoneId) ||
      ({ zoneId, nameAr: z?.nameAr || `#${zoneId}`, nameEn: z?.nameEn || `#${zoneId}`, orders: 0, estimate: 0, withReal: 0, estimateOfReal: 0, real: 0, difference: 0 } as ZoneReportRow)
    const est = Number(o.delivery_cost) || 0
    row.orders += 1
    row.estimate += est
    const real = realBySo.get(Number(o.so_id))
    if (real !== undefined) {
      row.withReal += 1
      row.estimateOfReal += est
      row.real += real
    }
    byZone.set(zoneId, row)
  }
  const order = (id: number) => zones.findIndex((z) => z.id === id)
  return [...byZone.values()]
    .map((r) => ({ ...r, estimate: round2(r.estimate), estimateOfReal: round2(r.estimateOfReal), real: round2(r.real), difference: round2(r.real - r.estimateOfReal) }))
    .sort((a, b) => (order(a.zoneId) < 0 ? 1e9 : order(a.zoneId)) - (order(b.zoneId) < 0 ? 1e9 : order(b.zoneId)) || a.zoneId - b.zoneId)
}
