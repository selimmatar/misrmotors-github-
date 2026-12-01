// Maintenance job orders A2a: pricing the needed parts of a job for the customer's quotation.
// The manager chooses the margin every time (owner, 2026-11-30: no default). Transport is never a line.
import type { Fail } from "./actions"
import { latestVisit } from "./status"
import { loadAvailability } from "../stock-hold"

export const MARGIN_CHOICES = [25, 15] as const
export const LABOUR_LINE_NAME = "مصنعية"

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const fail = (error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status: 400 })

export function unitPrice(cost: number, marginPct: number): number {
  return round2(Number(cost) * (1 + Number(marginPct) / 100))
}

export type PricingPart = {
  partId: number | null
  kind: "stock" | "buy"
  productId: number | null
  name: string
  quantity: number
  unitCost: number
  /** Optional margin for this part alone (an installed part given free uses 0); the quote's margin when left out. */
  marginPct?: number | null
}

export type QuoteLineDraft = {
  partId: number | null
  kind: "stock" | "buy" | "labour"
  productId: number | null
  name: string
  quantity: number
  unitCost: number
  unitPrice: number
}

export function buildQuoteLines(input: { marginPct: number; labour: number; parts: PricingPart[] }): { ok: true; lines: QuoteLineDraft[]; net: number } | Fail {
  const margin = input?.marginPct
  if (typeof margin !== "number" || !Number.isFinite(margin)) return fail("Choose the margin.", "اختر نسبة الربح.")
  if (margin < 0 || margin > 500) return fail("The margin must be between 0 and 500%.", "نسبة الربح يجب أن تكون بين 0 و 500%.")
  const labour = Number(input.labour ?? 0)
  if (!Number.isFinite(labour) || labour < 0) return fail("Labour cannot be negative.", "المصنعية لا يمكن أن تكون بالسالب.")
  const parts = Array.isArray(input.parts) ? input.parts : []
  if (parts.length === 0) return fail("There are no parts to price.", "لا توجد قطع غيار للتسعير.")
  const lines: QuoteLineDraft[] = []
  for (const p of parts) {
    const name = String(p?.name ?? "").trim()
    const quantity = Number(p?.quantity)
    const cost = Number(p?.unitCost)
    if (!name) return fail("Every part needs a name.", "كل قطعة يجب أن يكون لها اسم.")
    if (!Number.isFinite(quantity) || quantity <= 0) return fail(`Check the quantity of ${name}.`, `راجع كمية ${name}.`)
    if (!Number.isFinite(cost) || cost < 0) return fail(`Check the cost of ${name}.`, `راجع تكلفة ${name}.`)
    const own = p.marginPct == null ? margin : Number(p.marginPct)
    if (!Number.isFinite(own) || own < 0 || own > 500) return fail(`Check the margin of ${name}.`, `راجع نسبة ربح ${name}.`)
    if (p.kind === "stock") {
      if (p.productId == null || !Number.isInteger(Number(p.productId))) return fail(`Choose the stock item for ${name}.`, `اختر الصنف من المخزن لـ ${name}.`)
      if (!Number.isInteger(quantity)) return fail(`Stock quantity of ${name} must be a whole number.`, `كمية ${name} من المخزن يجب أن تكون عددًا صحيحًا.`)
    } else if (p.kind === "buy") {
      if (cost <= 0) return fail(`Enter the buying price of ${name}.`, `أدخل سعر شراء ${name}.`)
    } else return fail("Unknown part source.", "مصدر القطعة غير معروف.")
    lines.push({
      partId: p.partId ?? null,
      kind: p.kind,
      productId: p.kind === "stock" ? Number(p.productId) : null,
      name,
      quantity,
      unitCost: cost,
      unitPrice: unitPrice(cost, own),
    })
  }
  if (labour > 0) lines.push({ partId: null, kind: "labour", productId: null, name: LABOUR_LINE_NAME, quantity: 1, unitCost: 0, unitPrice: round2(labour) })
  const net = round2(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0))
  return { ok: true, lines, net }
}

const must = (r: { data: any; error: any }) => {
  if (r.error) throw new Error(r.error.message || "read failed")
  return (r.data || []) as any[]
}

export type JobPricingPart = { partId: number; name: string; quantity: number; productId: number | null; installed: boolean }

/**
 * The needed and installed («رُكِّبت») parts of the job's latest visit (the same order A1 uses: visit date, arrival
 * time, id; parts by id). Callers that want only needed parts filter on `installed === false`.
 */
export async function neededPartsForPricing(db: any, jobId: number): Promise<JobPricingPart[]> {
  const visits = must(await db.from("job_order_visits").select("id, visit_date, arrived_at, result").eq("job_id", jobId))
  const latest = latestVisit(visits as any[])
  if (!latest) return []
  const parts = must(await db.from("job_order_parts").select("id, name, quantity, state, product_id").eq("job_id", jobId).eq("visit_id", latest.id))
  return parts
    .filter((p) => p.state === "needed" || p.state === "installed")
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((p) => ({ partId: Number(p.id), name: String(p.name ?? ""), quantity: Number(p.quantity), productId: p.product_id == null ? null : Number(p.product_id), installed: p.state === "installed" }))
}

/** Free stock and cost per product: available after holds; cost = unit_cost of the non-returned row with the most stock. */
export async function stockFor(db: any, productIds: number[]): Promise<Map<number, { available: number; unitCost: number; inventoryId: number }>> {
  const ids = [...new Set(productIds.filter((id) => Number.isInteger(id)))]
  const out = new Map<number, { available: number; unitCost: number; inventoryId: number }>()
  if (ids.length === 0) return out
  const rows = must(await db.from("inventory").select("inventory_id, product_id, quantity, unit_cost").eq("is_returned", false).in("product_id", ids))
  const fullest = new Map<number, any>()
  for (const r of rows) {
    const pid = Number(r.product_id)
    const cur = fullest.get(pid)
    if (!cur || Number(r.quantity) > Number(cur.quantity)) fullest.set(pid, r)
  }
  const avail = await loadAvailability(db, ids)
  for (const [pid, r] of fullest) {
    out.set(pid, { available: avail.get(pid)?.available ?? 0, unitCost: Number(r.unit_cost) || 0, inventoryId: Number(r.inventory_id) })
  }
  return out
}
