// Blanket orders (owner 2026-12-30: "label blanket orders, make sure they can be filtered in sales orders"): a yes/no
// label on a sales order (sales_orders.is_blanket). It changes nothing else.
export type BlanketFilter = "ALL" | "BLANKET" | "NOT_BLANKET"

export function matchesBlanket(order: { isBlanket?: boolean | null } | null | undefined, filter: BlanketFilter): boolean {
  if (filter === "ALL") return true
  const blanket = order?.isBlanket === true
  return filter === "BLANKET" ? blanket : !blanket
}
