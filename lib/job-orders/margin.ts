// A part's own margin, derived from its stored quote line (unit_price against unit_cost), so re-opening a draft keeps
// a free part free. "" means the part follows the quote's margin. Pure; safe for the browser.
export function ownMarginFor(unitCost: number, unitPrice: number, quoteMargin: number): string {
  const cost = Number(unitCost)
  const price = Number(unitPrice)
  if (!Number.isFinite(cost) || !Number.isFinite(price) || cost <= 0) return ""
  const pct = Math.round((price / cost - 1) * 10000) / 100
  const rounded = Math.round(pct * 100) / 100
  // the line was priced at the quote's margin (to the cent): no own margin
  if (Math.round(cost * (1 + Number(quoteMargin) / 100) * 100) / 100 === Math.round(price * 100) / 100) return ""
  return String(rounded)
}
