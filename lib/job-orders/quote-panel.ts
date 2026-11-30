// Job orders A2a: what the order page's «قطع الغيار وعرض السعر» panel shows. Read-only; the live order-page loader
// (order-page.ts) is left as it is, so a missing A2 table only empties this panel.
import { readOptional } from "./a2-read"
import { neededPartsForPricing, stockFor } from "./pricing"
import type { JobQuote, JobQuoteLine, Reservation } from "./types"

export type PanelQuote = JobQuote & { quotation_number: string | null }
export type NameQty = { name: string; quantity: number }
export type QuotePanel = {
  neededParts: { partId: number; name: string; quantity: number; productId: number | null }[]
  stock: Record<number, { available: number; unitCost: number }>
  quote: PanelQuote | null
  lines: JobQuoteLine[]
  reserved: NameQty[]
  toBuy: NameQty[]
}

export async function quotePanel(db: any, jobId: number): Promise<QuotePanel> {
  const neededParts = await neededPartsForPricing(db, jobId)
  const quotes = await readOptional<JobQuote>(db.from("job_order_quotes").select("*").eq("job_id", jobId))
  const latest = [...quotes].sort((a, b) => Number(b.id) - Number(a.id))[0] ?? null

  let quote: PanelQuote | null = null
  let lines: JobQuoteLine[] = []
  let reservations: Reservation[] = []
  if (latest) {
    const sq = await db.from("sales_quotations").select("quotation_number").eq("id", latest.quotation_id)
    if (sq.error) throw sq.error
    quote = { ...latest, quotation_number: sq.data?.[0]?.quotation_number ?? null }
    lines = (await readOptional<JobQuoteLine>(db.from("job_order_quote_lines").select("*").eq("quote_id", latest.id))).sort((a, b) => Number(a.id) - Number(b.id))
    reservations = (await readOptional<Reservation>(db.from("job_order_reservations").select("*").eq("job_id", jobId))).filter((r) => r.state !== "released")
  }

  const productIds = [...neededParts.map((p) => p.productId), ...lines.map((l) => l.product_id)].filter((x): x is number => x != null)
  const stock: QuotePanel["stock"] = {}
  for (const [pid, s] of await stockFor(db, productIds)) stock[pid] = { available: s.available, unitCost: s.unitCost }

  const reserved: NameQty[] = []
  const toBuy: NameQty[] = []
  if (quote?.status === "approved") {
    const heldByLine = new Map<number, number>()
    for (const r of reservations) if (r.quote_line_id != null) heldByLine.set(Number(r.quote_line_id), (heldByLine.get(Number(r.quote_line_id)) ?? 0) + Number(r.quantity))
    for (const l of lines) {
      const qty = Number(l.quantity)
      if (l.kind === "buy") toBuy.push({ name: l.name, quantity: qty })
      if (l.kind !== "stock") continue
      const held = heldByLine.get(Number(l.id)) ?? 0
      if (held > 0) reserved.push({ name: l.name, quantity: held })
      if (qty > held) toBuy.push({ name: l.name, quantity: qty - held })
    }
  }
  return { neededParts, stock, quote, lines, reserved, toBuy }
}
