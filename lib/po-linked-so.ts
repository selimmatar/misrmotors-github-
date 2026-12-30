// Which sales order(s) a purchase order was raised for, each with its customer ("SO-0012 · Customer"). Lines raised
// from Missing Items carry their SO; a PO made from a price request gets it from the PR. Shared by the purchase
// orders and goods receipt screens (owner 2026-12-30: "the sales order and customer name should be mentioned").
export function linkedSalesOrderLabels(order: any, salesOrders: any[]): string[] {
  const ids = [...new Set([...(order?.items || []).map((i: any) => i.sourceSoId ?? i.source_so_id), order?.poRequestSoId].filter(Boolean).map(String))]
  return ids
    .map((id) => {
      const so = (salesOrders || []).find((s: any) => s.id?.toString() === id || s.soId?.toString() === id)
      if (!so) return ""
      return [so.soNumber || so.so_number, so.customerName].filter(Boolean).join(" · ")
    })
    .filter(Boolean)
}
