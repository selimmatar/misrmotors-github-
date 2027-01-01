// Whether a sales-order line can go on a delivery permit now (owner report 2027-01-02: the accountant was asked for
// permits whose items had not arrived, and only found out from an error). A stock line can; an outsourced line can
// once some of it has been received (owner rule, 2026-11-12). Otherwise it waits for its purchase order, or has none.
import { receivedByItem } from "./po-edit"

export type LineReadiness = { ready: boolean; received: number; pos: string[] }

export async function lineReadiness(db: any, soItemIds: number[]): Promise<Map<number, LineReadiness>> {
  const out = new Map<number, LineReadiness>()
  const ids = [...new Set(soItemIds.filter((n) => Number.isInteger(n) && n > 0))]
  if (!ids.length) return out
  const { data: lines, error } = await db.from("sales_order_items").select("so_item_id, product_id, fulfilled_at").in("so_item_id", ids)
  if (error) throw error
  const outsourced = (lines || []).filter((l: any) => !l.product_id && !l.fulfilled_at).map((l: any) => Number(l.so_item_id))
  for (const l of lines || []) out.set(Number(l.so_item_id), { ready: true, received: 0, pos: [] })
  if (!outsourced.length) return out
  const { data: poLines, error: poError } = await db.from("purchase_order_items").select("po_item_id, po_id, source_so_item_id").in("source_so_item_id", outsourced)
  if (poError) throw poError
  const poIds = [...new Set((poLines || []).map((p: any) => Number(p.po_id)))]
  const { data: pos, error: posError } = poIds.length ? await db.from("purchase_orders").select("po_id, po_number, status").in("po_id", poIds) : { data: [], error: null }
  if (posError) throw posError
  const received = await receivedByItem(db, (poLines || []).map((p: any) => Number(p.po_item_id)))
  for (const id of outsourced) {
    const mine = (poLines || []).filter((p: any) => Number(p.source_so_item_id) === id)
    const got = mine.reduce((s: number, p: any) => s + (received.get(Number(p.po_item_id)) || 0), 0)
    const numbers = mine
      .map((p: any) => (pos || []).find((o: any) => Number(o.po_id) === Number(p.po_id)))
      .filter((o: any) => o && !["cancelled", "rejected"].includes(String(o.status || "").toLowerCase()))
      .map((o: any) => String(o.po_number))
    out.set(id, { ready: got > 0, received: got, pos: [...new Set<string>(numbers)] })
  }
  return out
}

/** "2 × Car Lift" for each outsourced line of the order that is on no purchase order yet (owner, 2027-01-02). */
export async function needsPurchaseOrder(db: any, soId: number): Promise<string[]> {
  const { data, error } = await db.from("sales_order_items").select("so_item_id, product_id, quantity, outsourced_name").eq("so_id", soId)
  if (error) throw error
  const outsourced = (data || []).filter((l: any) => !l.product_id)
  const ready = await lineReadiness(db, outsourced.map((l: any) => Number(l.so_item_id)))
  return outsourced
    .filter((l: any) => {
      const r = ready.get(Number(l.so_item_id))
      return !!r && !r.ready && r.pos.length === 0
    })
    .map((l: any) => `${Number(l.quantity) || 0} × ${l.outsourced_name || "item"}`)
}
