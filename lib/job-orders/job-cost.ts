// What a job really cost and what it earned (job orders A2b, manager only): stock parts taken less returned (at the
// stock cost on the move), bought parts and transport from confirmed purchase records, against the approved quote.
// Purchases still «to check», «corrected» (replaced) records and bought parts put back in stock never count. Transport
// shows here and on the cost report only, never on anything the customer sees. Workers' pages never import this file
// (it carries costs).
import { readOptional } from "./a2-read"
import type { Advance, AdvanceJob, JobQuote, JobQuoteLine, JobStockMove, Purchase, PurchaseLine } from "./types"

export type JobCostWarning = "cost_above_quote" | "unconfirmed_purchases" | "open_advance"
export type JobCost = {
  stockParts: { name: string; quantity: number; unitCost: number; total: number }[]
  boughtParts: { purNumber: string; esNumber: string | null; name: string; quantity: number; unitPrice: number; total: number }[]
  transport: { purNumber: string; esNumber: string | null; name: string; total: number }[]
  cost: number
  quoted: number | null
  invoiced: number | null
  profit: number | null
  quotedProfit: number | null
  warnings: JobCostWarning[]
}

const must = <T>(r: { data: T[] | null; error: any }, what: string): T[] => {
  if (r.error) throw new Error(`job cost: could not read ${what}: ${r.error.message || "database error"}`)
  return r.data || []
}
const cents = (n: unknown) => Math.round(Number(n) * 100)
const money = (c: number) => c / 100
const lineCents = (l: { quantity: unknown; unit_price?: unknown; unit_cost?: unknown }, key: "unit_price" | "unit_cost") => Math.round(Number(l.quantity) * Number(l[key]) * 100)

export async function jobCost(db: any, jobId: number): Promise<JobCost> {
  const moves = (await readOptional<JobStockMove>(db.from("job_order_stock_moves").select("*").eq("job_id", jobId))).filter((m) => m.state === "confirmed")
  const productIds = [...new Set(moves.map((m) => Number(m.product_id)))]
  const names = new Map<number, string>()
  if (productIds.length) for (const p of must<any>(await db.from("products").select("product_id, product_name").in("product_id", productIds), "products")) names.set(Number(p.product_id), String(p.product_name ?? ""))

  // net quantity per product and unit cost: takes add, returns (at the cost of their take) subtract
  const stock = new Map<string, { productId: number; unitCost: number; quantity: number }>()
  for (const m of moves) {
    if (m.kind !== "take" && m.kind !== "return") continue
    const unitCost = Number(m.unit_cost) || 0
    const key = `${m.product_id}|${cents(unitCost)}`
    const row = stock.get(key) ?? { productId: Number(m.product_id), unitCost, quantity: 0 }
    row.quantity += (m.kind === "take" ? 1 : -1) * Number(m.quantity)
    stock.set(key, row)
  }
  const stockParts = [...stock.values()]
    .filter((s) => s.quantity > 0)
    .map((s) => ({ name: names.get(s.productId) ?? "", quantity: s.quantity, unitCost: s.unitCost, total: money(Math.round(s.quantity * cents(s.unitCost))) }))

  const purchases = await readOptional<Purchase>(db.from("job_order_purchases").select("*").eq("job_id", jobId))
  const confirmed = purchases.filter((p) => p.state === "confirmed").sort((a, b) => Number(a.id) - Number(b.id))
  const ids = confirmed.map((p) => Number(p.id))
  const lines = ids.length ? await readOptional<PurchaseLine>(db.from("job_order_purchase_lines").select("*").in("purchase_id", ids)) : []
  const advIds = [...new Set(confirmed.map((p) => p.advance_id).filter((x): x is number => x != null).map(Number))]
  const esOf = new Map<number, string>()
  if (advIds.length) for (const a of must<any>(await db.from("job_order_advances").select("id, es_number").in("id", advIds), "advances")) esOf.set(Number(a.id), String(a.es_number))
  const boughtParts: JobCost["boughtParts"] = []
  const transport: JobCost["transport"] = []
  for (const p of confirmed) {
    for (const l of lines.filter((x) => Number(x.purchase_id) === Number(p.id)).sort((a, b) => Number(a.id) - Number(b.id))) {
      const total = money(lineCents(l, "unit_price"))
      const esNumber = p.advance_id != null ? (esOf.get(Number(p.advance_id)) ?? null) : null
      if (l.kind === "transport") transport.push({ purNumber: p.pur_number, esNumber, name: l.name, total })
      // a part put back in stock (after a cancel) is company stock again, not job cost
      else if (l.put_in_stock_at) continue
      else boughtParts.push({ purNumber: p.pur_number, esNumber, name: l.name, quantity: Number(l.quantity), unitPrice: Number(l.unit_price), total })
    }
  }

  const partsCents = stockParts.reduce((s, p) => s + cents(p.total), 0) + boughtParts.reduce((s, p) => s + cents(p.total), 0)
  const costCents = partsCents + transport.reduce((s, p) => s + cents(p.total), 0)

  // the latest approved quote of the job (before VAT: the VAT is the customer's, not profit)
  const quotes = (await readOptional<JobQuote>(db.from("job_order_quotes").select("*").eq("job_id", jobId))).filter((q) => q.status === "approved")
  const approved = quotes.sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null
  let quotedCents: number | null = null
  let quotedCostCents = 0
  if (approved) {
    const qLines = await readOptional<JobQuoteLine>(db.from("job_order_quote_lines").select("*").eq("quote_id", approved.id))
    quotedCents = qLines.reduce((s, l) => s + lineCents(l, "unit_price"), 0)
    quotedCostCents = qLines.filter((l) => l.kind !== "labour").reduce((s, l) => s + lineCents(l, "unit_cost"), 0)
  }

  const warnings: JobCostWarning[] = []
  // parts against the quoted parts cost: transport is never quoted (it lowers quotedProfit instead)
  if (approved && partsCents > quotedCostCents) warnings.push("cost_above_quote")
  if (purchases.some((p) => p.state === "to_check")) warnings.push("unconfirmed_purchases")
  const links = await readOptional<AdvanceJob>(db.from("job_order_advance_jobs").select("*").eq("job_id", jobId))
  if (links.length) {
    const advances = await readOptional<Advance>(db.from("job_order_advances").select("*").in("id", [...new Set(links.map((l) => Number(l.advance_id)))]))
    if (advances.some((a) => a.state === "open")) warnings.push("open_advance")
  }

  return {
    stockParts,
    boughtParts,
    transport,
    cost: money(costCents),
    quoted: quotedCents === null ? null : money(quotedCents),
    invoiced: null, // jobs get their invoice link in A3; the field is here so A3 only fills it
    profit: null,
    quotedProfit: quotedCents === null ? null : money(quotedCents - costCents),
    warnings,
  }
}
