// Delivery permit requests (owner-approved 2026-12-30, "B ok"): the CEO asks the accountant to make a delivery permit
// for some items of a sales order. The accountant sees it on their home page, opens the sales order's "Create
// delivery permit" window already filled in, may change it, and saving the permit closes the request. No e-mail.
// Table: dp_requests (scripts/sql/2026-12-30-blanket-orders-dp-requests.sql).

export const DP_REQUESTS = "dp_requests"
/** A permit can be made only for an order in one of these statuses (as the Create delivery permit window). */
export const DP_ORDER_STATUSES = ["accountant_approved", "delivered", "ready_for_delivery", "out_for_delivery", "shipped"]
export const DP_REQUEST_NOTE_MAX = 500

export interface DpRequestItem {
  soItemId: number
  name: string
  quantity: number
}

const num = (v: unknown) => Number(v) || 0
const lineName = (item: any) => String(item?.productName || item?.product_name || item?.outsourcedName || item?.outsourced_name || "")

/**
 * What is left to deliver on one sales-order line, given the order's permits that still count (not REJECTED, see
 * lib/dp-planned.ts). A permit line matches by product, else by name; its returned or refused quantity is free again.
 * An outsourced line not fully received can go out only up to what has arrived (owner rule, 2026-11-12).
 */
export function lineRemaining(item: any, permits: any[]) {
  const productId = item?.productId || item?.product_id
  const name = lineName(item)
  const planned = (permits || []).reduce((total, dp) => {
    if (!Array.isArray(dp?.items)) return total
    const dpItem = dp.items.find((d: any) => {
      if (productId && d.productId) return String(d.productId) === String(productId)
      const n = d.itemNameSnapshot || d.item_name_snapshot || ""
      return n !== "" && n === name
    })
    return total + (dpItem ? Math.max(0, num(dpItem.quantity) - num(dpItem.returnedQuantity)) : 0)
  }, 0)
  const ordered = num(item?.quantity)
  const outsourced = !productId
  const partlyReceived = outsourced && !item?.fulfilledAt
  const deliverable = partlyReceived ? Math.min(ordered, num(item?.receivedQuantity)) : ordered
  return {
    ordered,
    planned,
    /** what can go on a permit now */
    remaining: Math.max(0, deliverable - planned),
    /** what is still to be delivered, arrived or not (what the CEO may ask for) */
    open: Math.max(0, ordered - planned),
    outsourced,
    partlyReceived,
  }
}

const isDay = (v: unknown) => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return false
  const d = new Date(`${v}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v
}

export type DpRequestCheck =
  | { ok: true; items: DpRequestItem[]; note: string | null; wantedDate: string | null }
  | { ok: false; error: string; errorAr: string }

/**
 * Checks what the CEO asked for against the order's lines ({ so_item_id, quantity, name }): at least one line of this
 * order, each once, a whole quantity from 1 up to the line's quantity; a note of up to 500 characters; a real date or
 * none. The window offers only what is left to deliver; the permit itself is capped when it is made.
 */
export function checkDpRequest(raw: any, lines: { so_item_id: number; quantity: number; name: string }[]): DpRequestCheck {
  const bad = (error: string, errorAr: string): DpRequestCheck => ({ ok: false, error, errorAr })
  const asked = Array.isArray(raw?.items) ? raw.items : []
  const items: DpRequestItem[] = []
  for (const a of asked) {
    const soItemId = Number(a?.soItemId)
    const quantity = Number(a?.quantity)
    if (!quantity) continue
    const line = lines.find((l) => Number(l.so_item_id) === soItemId)
    if (!line) return bad("An item is not on this sales order.", "صنف غير موجود في أمر البيع هذا.")
    if (items.some((i) => i.soItemId === soItemId)) return bad("An item is listed twice.", "صنف مكرر في الطلب.")
    if (!Number.isInteger(quantity) || quantity < 1 || quantity > Number(line.quantity))
      return bad(`The quantity for ${line.name} is not valid.`, `الكمية المطلوبة من ${line.name} غير صحيحة.`)
    items.push({ soItemId, name: String(line.name || "").slice(0, 300), quantity })
  }
  if (!items.length) return bad("Choose at least one item and its quantity.", "اختر صنفًا واحدًا على الأقل وكميته.")
  const note = String(raw?.note ?? "").trim()
  if (note.length > DP_REQUEST_NOTE_MAX) return bad("The note is too long (500 characters at most).", "الملاحظة طويلة جدًا (500 حرف بحد أقصى).")
  const wanted = raw?.wantedDate == null || raw?.wantedDate === "" ? null : raw.wantedDate
  if (wanted !== null && !isDay(wanted)) return bad("The wanted date is not a real date.", "التاريخ المطلوب غير صحيح.")
  return { ok: true, items, note: note || null, wantedDate: wanted }
}

/** The "Create delivery permit" window's start quantity for a line: what was asked, never more than can go now. */
/**
 * What is still asked for once a permit made from the request is saved (owner 2027-01-02, "2 ok": a request keeps
 * waiting for the items that could not go yet). A permit line counts against the asked line of the same product, else
 * the same name (as lineRemaining); each permit unit counts once. Nothing left: the request is done.
 */
export function leftAfterPermit(
  asked: DpRequestItem[],
  soLines: { so_item_id: number; product_id?: number | null; name: string }[],
  permitItems: { productId?: unknown; name?: string; quantity?: unknown }[],
): DpRequestItem[] {
  const keyOfLine = (l: { product_id?: number | null; name: string } | undefined, fallback: string) =>
    l?.product_id ? `p:${l.product_id}` : `n:${l?.name || fallback}`
  const pool = new Map<string, number>()
  for (const p of permitItems || []) {
    const key = p?.productId ? `p:${Number(p.productId)}` : `n:${String(p?.name || "")}`
    pool.set(key, (pool.get(key) || 0) + Math.max(0, num(p?.quantity)))
  }
  const left: DpRequestItem[] = []
  for (const a of asked || []) {
    const key = keyOfLine(soLines.find((l) => Number(l.so_item_id) === Number(a.soItemId)), a.name)
    const take = Math.min(num(a.quantity), pool.get(key) || 0)
    pool.set(key, (pool.get(key) || 0) - take)
    if (num(a.quantity) - take > 0) left.push({ ...a, quantity: num(a.quantity) - take })
  }
  return left
}

export function requestedStart(request: { items?: DpRequestItem[] } | null | undefined, soItemId: unknown, remaining: number): number | null {
  if (!request) return null
  const asked = (request.items || []).find((i) => String(i.soItemId) === String(soItemId))
  return asked ? Math.max(0, Math.min(Number(asked.quantity) || 0, remaining)) : 0
}

/** Hand-off from the accountant's home card to the Sales Orders screen (sessionStorage; read once). */
export const DP_REQUEST_HANDOFF_KEY = "mm-dp-request"
