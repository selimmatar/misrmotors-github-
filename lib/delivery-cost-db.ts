// The real delivery cost of a delivery permit (owner 2026-12-14): entered by the accountant, the CEO or admin
// (lib/auth/permissions.ts /api/delivery-permits/delivery-cost). The order's estimate is shown next to it; profit uses
// the real costs once any is entered (lib/delivery-cost.ts deliveryCostForProfit).
import { MAX_DELIVERY_AMOUNT, choiceFromRow, deliveryCostForProfit, zoneFromRow, zoneReport } from "./delivery-cost"

type Db = any
const round2 = (n: number) => Math.round(n * 100) / 100

/** The amount typed for a permit: null clears it; otherwise 0 to the limit, two decimals. */
export function cleanActualCost(raw: unknown): { ok: true; value: number | null } | { ok: false; error: string } {
  if (raw === null || raw === undefined || raw === "") return { ok: true, value: null }
  const n = Number(raw)
  if (!Number.isFinite(n) || n < 0 || n > MAX_DELIVERY_AMOUNT) return { ok: false, error: "The delivery cost is not valid" }
  return { ok: true, value: round2(n) }
}

export type PermitDeliveryCost = {
  permitId: number
  soId: number | null
  actual: number | null
  actualAt: string | null
  /** the order's delivery choice; zoneId null = no delivery on the order */
  zoneId: number | null
  zoneNameAr: string
  zoneNameEn: string
  estimate: number | null
  inPrices: boolean
  /** what counts against the order's profit now, over all its permits */
  orderCost: { amount: number; source: "actual" | "estimate" | "none" }
}

export async function readPermitDeliveryCost(db: Db, permitId: number): Promise<PermitDeliveryCost | null> {
  const { data: permit, error } = await db
    .from("delivery_permits")
    .select("permit_id, sales_order_id, actual_delivery_cost, actual_delivery_cost_at")
    .eq("permit_id", permitId)
    .maybeSingle()
  if (error) throw error
  if (!permit) return null
  const soId = permit.sales_order_id != null ? Number(permit.sales_order_id) : null
  let order: any = null
  let siblings: any[] = [permit]
  if (soId) {
    const { data } = await db.from("sales_orders").select("so_id, delivery_zone_id, delivery_cost, delivery_in_prices").eq("so_id", soId).maybeSingle()
    order = data || null
    const { data: permits } = await db.from("delivery_permits").select("permit_id, actual_delivery_cost, status").eq("sales_order_id", soId)
    siblings = (permits || []).filter((p: any) => String(p.status || "").toLowerCase() !== "cancelled")
  }
  const choice = choiceFromRow(order)
  let zone = null
  if (choice.zoneId !== null) {
    const { data } = await db.from("delivery_zones").select("*").eq("zone_id", choice.zoneId).maybeSingle()
    zone = data ? zoneFromRow(data) : null
  }
  return {
    permitId,
    soId,
    actual: permit.actual_delivery_cost != null ? Number(permit.actual_delivery_cost) : null,
    actualAt: permit.actual_delivery_cost_at || null,
    zoneId: choice.zoneId,
    zoneNameAr: zone?.nameAr || "",
    zoneNameEn: zone?.nameEn || "",
    estimate: choice.zoneId !== null ? choice.amount ?? 0 : null,
    inPrices: choice.inPrices,
    orderCost: deliveryCostForProfit(order, siblings),
  }
}

export async function savePermitDeliveryCost(db: Db, permitId: number, raw: unknown, userId: number | null) {
  const clean = cleanActualCost(raw)
  if (!clean.ok) return { ok: false as const, status: 400, error: clean.error }
  const { data: permit, error } = await db.from("delivery_permits").select("permit_id").eq("permit_id", permitId).maybeSingle()
  if (error) throw error
  if (!permit) return { ok: false as const, status: 404, error: "Delivery permit not found" }
  const { error: upErr } = await db
    .from("delivery_permits")
    .update({
      actual_delivery_cost: clean.value,
      actual_delivery_cost_by: clean.value === null ? null : userId,
      actual_delivery_cost_at: clean.value === null ? null : new Date().toISOString(),
    })
    .eq("permit_id", permitId)
  if (upErr) throw upErr
  return { ok: true as const, view: await readPermitDeliveryCost(db, permitId) }
}

const CLOSED_ORDER = new Set(["cancelled", "rejected", "rejected_quotation"])

/** The estimate-against-real report for orders dated from..to (YYYY-MM-DD, both included). */
export async function loadZoneReport(db: Db, from: string, to: string) {
  const { data: orders, error } = await db
    .from("sales_orders")
    .select("so_id, order_date, status, delivery_zone_id, delivery_cost")
    .not("delivery_zone_id", "is", null)
    .gte("order_date", from)
    .lte("order_date", to)
  if (error) throw error
  const live = (orders || []).filter((o: any) => !CLOSED_ORDER.has(String(o.status || "").toLowerCase()))
  const ids = live.map((o: any) => Number(o.so_id))
  let permits: any[] = []
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error: pErr } = await db
      .from("delivery_permits")
      .select("sales_order_id, actual_delivery_cost")
      .in("sales_order_id", ids.slice(i, i + 200))
      .not("actual_delivery_cost", "is", null)
    if (pErr) throw pErr
    permits = permits.concat(data || [])
  }
  const { data: zoneRows, error: zErr } = await db.from("delivery_zones").select("*").order("sort_order", { ascending: true })
  if (zErr) throw zErr
  return zoneReport(live, permits, (zoneRows || []).map(zoneFromRow))
}
