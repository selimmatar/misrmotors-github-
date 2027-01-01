// Tools for the accountant assistant (the accountant's own chat, next to the CEO chat).
// - Lookups and proposals reuse the CEO tool objects by name (lib/ai/ceo-tools.ts); the accountant sees cost and profit too (owner, 2026-12-13).
// - New lookups: delivery permits. New proposals: a delivery permit, a permit approval, an invoice from delivered
//   permits, several supplier bills at once. A proposal only builds a card; nothing is written until the person confirms.
// - Left out on purpose: purchase orders, quotations, notes.
import { LOOKUP_TOOLS, PROPOSAL_TOOLS, runTool } from "./ceo-tools"
import type { ChatTools } from "./chat-engine"
import { CLOSED_BILL_STATUSES, lastMethodBySupplier, permitsAwaitingInvoice } from "../accountant-home/cards"
import { excludeReplaced } from "../ar-live"
import { AP_PAYMENT_METHODS } from "../ap-payments"
import { readAll } from "../reports/views"
import { lateInvoices, type LateInvoice } from "../email/payment-reminder"
import { emailList, MAX_RECIPIENTS } from "../eta/invoice-email"
import { matches } from "./ceo-tools"
import { invoicesIssued, partyStatement, paymentsReport } from "./accountant-reports"
import { cleanManualNumber } from "../doc-number"
import { lineKey, loadReturnLines, netLineQuantities, returnedByKey } from "../return-lines"
import { typedNames, unclearParty } from "./party-lookup"
import { matchParty } from "../party-match"

type Db = any
type ApMethod = (typeof AP_PAYMENT_METHODS)[number]

export type AccountantProposal =
  | { kind: "delivery_permit"; title: string; key: string; soId: number; soNumber: string; customerId: number; customer: string; recipientName: string; recipientPhone: string; deliveryAddress: string; items: { product_id: number | null; so_item_id?: number; name: string; quantity: number; warehouse_id: number | null }[]; notArrived?: string[]; number?: string }
  | { kind: "permit_approve"; title: string; permitId: number; number: string; customer: string }
  | { kind: "invoice_from_delivery"; title: string; soNumber: string; permitIds: number[]; permitNumbers: string[]; total: number }
  | { kind: "payment_reminder"; title: string; key: string; customerId: number; customer: string; to: string[]; invoices: LateInvoice[]; total: number; only?: number[]; upcoming?: true }
  | { kind: "supplier_bills"; title: string; method: ApMethod; bills: { invoiceId: number; invoiceNumber: string; amount: number; paidBefore: number; key: string }[]; total: number }

const num = (v: unknown) => Number(v) || 0
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const EPS = 0.005
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase()
const cardKey = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const STRING = { type: "string" }

/** One row whose `col` equals the number, or ends with it when that is unambiguous. */
function oneByNumber(rows: any[], col: string, number: string): { row: any } | { error: string } {
  const n = norm(number)
  if (!n) return { error: "Give the document number" }
  const exact = rows.filter((r) => norm(r[col]) === n)
  const hits = exact.length ? exact : rows.filter((r) => norm(r[col]).endsWith(n))
  if (hits.length === 1) return { row: hits[0] }
  if (!hits.length) return { error: `No document numbered ${number}` }
  return { error: `More than one document matches ${number} (${hits.slice(0, 5).map((r) => r[col]).join(", ")}). Ask which one, with its full number.` }
}

const customerNames = async (db: Db) => new Map<number, string>((await readAll(db, "customers", "customer_id, customer_name", "customer_id")).map((c) => [Number(c.customer_id), String(c.customer_name ?? "")]))

// ---------------------------------------------------------------- lookups
const PERMIT_COLUMNS = "permit_id, permit_no, status, sales_order_id, customer_id, recipient_name, submitted_signed_at, created_at"

async function permitRows(db: Db, narrow?: (q: any) => any) {
  const [permits, orders, names] = await Promise.all([
    readAll(db, "delivery_permits", PERMIT_COLUMNS, "permit_id", narrow),
    readAll(db, "sales_orders", "so_id, so_number", "so_id"),
    customerNames(db),
  ])
  const so = new Map<number, string>(orders.map((o) => [Number(o.so_id), String(o.so_number ?? "")]))
  return permits.map((p) => ({ number: String(p.permit_no ?? ""), status: String(p.status ?? ""), so_number: so.get(Number(p.sales_order_id)) || "", customer: names.get(Number(p.customer_id)) || "", recipient: p.recipient_name ?? null, signed_at: p.submitted_signed_at ?? null, created: String(p.created_at ?? "").slice(0, 10) }))
}

async function findDeliveryPermits(db: Db, args: any) {
  const number = norm(args?.number)
  const so = norm(args?.so_number)
  const customer = norm(args?.customer)
  if (!number && !so && !customer) return { error: "Give a permit number, a sales order number or a customer name" }
  const rows = await permitRows(db)
  return rows
    .filter((r) => (!number || norm(r.number).includes(number)) && (!so || norm(r.so_number).includes(so)) && (!customer || norm(r.customer).includes(customer)))
    .sort((a, b) => b.created.localeCompare(a.created) || b.number.localeCompare(a.number))
    .slice(0, 15)
}

async function signedPermitsWaiting(db: Db) {
  const rows = await permitRows(db, (q) => q.eq("status", "SUBMITTED_SIGNED"))
  return rows.filter((r) => r.status === "SUBMITTED_SIGNED").sort((a, b) => String(a.signed_at ?? "").localeCompare(String(b.signed_at ?? "")))
}

// ---------------------------------------------------------------- proposals
async function salesOrderByNumber(db: Db, soNumber: unknown) {
  const rows = await readAll(db, "sales_orders", "so_id, so_number, customer_id, delivery_contact_name, delivery_contact_phone, delivery_address", "so_id")
  return oneByNumber(rows, "so_number", String(soNumber || ""))
}

export type DeliverableLine = { product_id: number | null; so_item_id: number | null; name: string; quantity: number; unitPrice: number; supplierName: string | null; warehouse_id: number | null }

/**
 * What can still go on a delivery permit for a sales order, by the permit screen's rules:
 * - a stock line: what is left of the order line (POST /api/delivery-permits caps it again);
 * - an outside-bought line: only what has been received so far (its PO lines' goods receipts), or all of it once
 *   the line is marked fulfilled (owner rule 2026-11-12: the accountant makes permits only from received goods).
 * `notArrived` names the outside-bought lines with nothing received yet. Shared with the confirm route.
 */
export async function deliverableLines(db: Db, soId: number): Promise<{ lines: DeliverableLine[]; notArrived: string[] }> {
  const all = await readAll(db, "sales_order_items", "so_item_id, product_id, quantity, unit_price, outsourced_name, outsourced_description, fulfilled_at", "so_item_id", (q) => q.eq("so_id", soId))
  const permits = (await readAll(db, "delivery_permits", "permit_id, status", "permit_id", (q) => q.eq("sales_order_id", soId))).filter((p) => p.status !== "REJECTED")
  const used = new Map<string, number>()
  if (permits.length) {
    const ids = permits.map((p) => Number(p.permit_id))
    const items = await readAll(db, "delivery_permit_items", "item_id, permit_id, product_id, item_name_snapshot, quantity", "item_id", (q) => q.in("permit_id", ids))
    for (const it of items) {
      const k = lineKey(it.product_id ? Number(it.product_id) : null, it.item_name_snapshot)
      used.set(k, (used.get(k) || 0) + num(it.quantity))
    }
    // a returned quantity is not with the customer: it may go out again
    for (const [k, qty] of returnedByKey(await loadReturnLines(db, ids))) if (used.has(k)) used.set(k, Math.max(0, (used.get(k) || 0) - qty))
  }
  const take = (k: string, want: number) => {
    const free = Math.max(0, want - (used.get(k) || 0))
    used.set(k, Math.max(0, (used.get(k) || 0) - want))
    return money(free)
  }
  const lines: DeliverableLine[] = []
  const notArrived: string[] = []

  // stock lines, one per product
  const stockLines = all.filter((l) => l.product_id)
  const ordered = new Map<number, { qty: number; prices: Set<number> }>()
  for (const l of stockLines) {
    const cur = ordered.get(Number(l.product_id)) || { qty: 0, prices: new Set<number>() }
    cur.qty += num(l.quantity)
    cur.prices.add(money(num(l.unit_price)))
    ordered.set(Number(l.product_id), cur)
  }
  const productIds = [...ordered.keys()]
  const products = productIds.length ? await readAll(db, "products", "product_id, product_name", "product_id", (q) => q.in("product_id", productIds)) : []
  const stock = productIds.length ? await readAll(db, "inventory", "inventory_id, product_id, warehouse_id, quantity, is_returned", "inventory_id", (q) => q.in("product_id", productIds)) : []
  const productName = new Map<number, string>(products.map((p) => [Number(p.product_id), String(p.product_name ?? "")]))
  for (const [productId, { qty, prices }] of ordered) {
    const remaining = take(lineKey(productId, null), qty)
    if (remaining <= EPS) continue
    // the warehouse with the most of this product on hand; none when it is not in stock anywhere
    const best = stock.filter((s) => Number(s.product_id) === productId && !s.is_returned && num(s.quantity) > 0).sort((a, b) => num(b.quantity) - num(a.quantity))[0]
    lines.push({ product_id: productId, so_item_id: null, name: productName.get(productId) || `Product ${productId}`, quantity: remaining, unitPrice: prices.size === 1 ? [...prices][0] : NaN, supplierName: null, warehouse_id: best ? Number(best.warehouse_id) : null })
  }

  // outside-bought lines: received so far through their PO lines
  const outsourced = all.filter((l) => !l.product_id)
  const received = new Map<number, number>()
  if (outsourced.length) {
    const poLines = await readAll(db, "purchase_order_items", "po_item_id, source_so_item_id", "po_item_id", (q) => q.in("source_so_item_id", outsourced.map((l) => Number(l.so_item_id))))
    const soItemOf = new Map<number, number>(poLines.map((l) => [Number(l.po_item_id), Number(l.source_so_item_id)]))
    if (soItemOf.size) {
      const got = await readAll(db, "goods_receipt_lines", "line_id, po_item_id, quantity_received", "line_id", (q) => q.in("po_item_id", [...soItemOf.keys()]))
      for (const r of got) {
        const so = soItemOf.get(Number(r.po_item_id))
        if (so) received.set(so, (received.get(so) || 0) + num(r.quantity_received))
      }
    }
  }
  for (const l of outsourced) {
    const name = String(l.outsourced_name || "").trim()
    const arrived = received.get(Number(l.so_item_id)) || 0
    if (!l.fulfilled_at && arrived <= EPS) { notArrived.push(name); continue }
    const remaining = take(lineKey(null, name), l.fulfilled_at ? num(l.quantity) : Math.min(num(l.quantity), arrived))
    if (remaining <= EPS) continue
    const supplier = String(l.outsourced_description || "").match(/Supplier:\s*([^|]+)/)
    lines.push({ product_id: null, so_item_id: Number(l.so_item_id), name, quantity: remaining, unitPrice: money(num(l.unit_price)), supplierName: supplier ? supplier[1].trim() : null, warehouse_id: null })
  }
  return { lines, notArrived }
}

/** Arabic spellings that differ only in hamza, taa marbuta or alef maqsura count as the same word. */
const fold = (s: unknown) => norm(s).replace(/[أإآ]/g, "ا").replace(/ة/g, "ه").replace(/ى/g, "ي").replace(/[\u064B-\u0652\u0640]/g, "").replace(/\s+/g, " ")
const MAX_ADDRESS = 300

/** The lines the user asked for, at the quantities asked, never more than can go out now. */
function pickLines(lines: DeliverableLine[], asked: unknown): DeliverableLine[] | { error: string } {
  const wanted = Array.isArray(asked) ? asked : []
  if (!wanted.length) return lines
  const can = () => lines.map((l) => `${l.name} (${l.quantity})`).join(", ")
  const picked = new Map<DeliverableLine, number>()
  for (const w of wanted) {
    const name = String(w?.name ?? "").trim()
    const qty = Number(w?.quantity)
    if (!name) return { error: "Each line needs the item name as written on the order" }
    if (!(qty > 0)) return { error: `How many of ${name}? Give a quantity above zero.` }
    const words = fold(name).split(" ").filter(Boolean)
    let hits = lines.filter((l) => words.every((x) => fold(l.name).includes(x)))
    const exact = hits.filter((l) => fold(l.name) === fold(name))
    if (hits.length > 1 && exact.length === 1) hits = exact
    if (!hits.length) return { error: `No line matching "${name}" can go out now. What can go out: ${can() || "nothing"}` }
    if (hits.length > 1) return { error: `More than one line matches "${name}". Ask which one: ${can()}` }
    const line = hits[0]
    const total = (picked.get(line) || 0) + qty
    if (total > line.quantity + EPS) return { error: `Only ${line.quantity} of ${line.name} can go out now (received and not on a permit yet); asked for ${total}.` }
    picked.set(line, money(total))
  }
  return lines.filter((l) => picked.has(l)).map((l) => ({ ...l, quantity: picked.get(l)! }))
}

/** A permit card for what can go out now: stock lines left, and outside-bought goods already received. */
async function proposeDeliveryPermit(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const found = await salesOrderByNumber(db, args?.so_number)
  if ("error" in found) return { error: `${found.error} among the sales orders` }
  const so = found.row
  const soId = Number(so.so_id)
  const { lines: open, notArrived } = await deliverableLines(db, soId)
  if (!open.length && notArrived.length) return { error: `Nothing on ${so.so_number} can go out: these have not been received yet: ${notArrived.join(", ")}` }
  if (!open.length) return { error: `Everything on ${so.so_number} is already on a delivery permit` }
  const lines = pickLines(open, args?.items)
  if ("error" in lines) return lines
  const address = String(args?.delivery_address ?? "").trim().slice(0, MAX_ADDRESS)
  // the number from the paper permit book when the user gives one (owner, 2026-12-13); else the next automatic number
  const number = permitNumber(args?.permit_number)
  if (number && typeof number === "object") return number
  if (number) {
    // the screen saves a typed book number as written ("3566"), the assistant as "DP-3566": the same permit either way
    const same = (v: unknown) => String(v ?? "").trim().toUpperCase().replace(/^DP-(?=\d{1,9}$)/, "")
    const taken = (await readAll(db, "delivery_permits", "permit_id, permit_no", "permit_id")).find((r) => same(r.permit_no) === same(number))
    if (taken) return { error: `Delivery permit number ${number} is already used. Ask for another number, or leave it out for the next automatic one.` }
  }
  const items = lines.map((l) => ({ product_id: l.product_id, ...(l.so_item_id ? { so_item_id: l.so_item_id } : {}), name: l.name, quantity: l.quantity, warehouse_id: l.warehouse_id }))
  const customer = (await customerNames(db)).get(Number(so.customer_id)) || ""
  // lines the user chose to leave off are not "not arrived": that note is only for a permit of everything
  const asked = Array.isArray(args?.items) && args.items.length > 0
  return {
    kind: "delivery_permit",
    key: cardKey(),
    title: `New delivery permit for ${so.so_number}${customer ? ` (${customer})` : ""}`,
    soId,
    soNumber: String(so.so_number),
    customerId: Number(so.customer_id),
    customer,
    recipientName: String(so.delivery_contact_name || customer || ""),
    recipientPhone: String(so.delivery_contact_phone || ""),
    deliveryAddress: address || String(so.delivery_address || ""),
    items,
    ...(notArrived.length && !asked ? { notArrived } : {}),
    ...(number ? { number } : {}),
  }
}

/** A typed permit number: digits alone follow the book's shape (3566 → DP-3566). */
export function permitNumber(raw: unknown): string | null | { error: string } {
  const clean = cleanManualNumber(typeof raw === "number" ? String(raw) : raw)
  if (!clean.ok) return { error: clean.error }
  if (!clean.value) return null
  return /^\d{1,9}$/.test(clean.value) ? `DP-${clean.value}` : clean.value
}

async function proposePermitApprove(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const rows = await readAll(db, "delivery_permits", "permit_id, permit_no, status, customer_id", "permit_id")
  const found = oneByNumber(rows, "permit_no", String(args?.number || ""))
  if ("error" in found) return { error: `${found.error} among the delivery permits` }
  const p = found.row
  if (p.status !== "SUBMITTED_SIGNED") return { error: `${p.permit_no} is "${p.status}"; only a permit that is SUBMITTED_SIGNED (signed copy handed in) can be approved.` }
  const customer = (await customerNames(db)).get(Number(p.customer_id)) || ""
  return { kind: "permit_approve", title: `Approve delivery permit ${p.permit_no}${customer ? ` (${customer})` : ""}`, permitId: Number(p.permit_id), number: String(p.permit_no), customer }
}

async function proposeInvoiceFromDelivery(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const found = await salesOrderByNumber(db, args?.so_number)
  if ("error" in found) return { error: `${found.error} among the sales orders` }
  const so = found.row
  const soId = Number(so.so_id)
  const [permits, links, receivable] = await Promise.all([
    readAll(db, "delivery_permits", "permit_id, permit_no, status, sales_order_id, invoice_id", "permit_id", (q) => q.eq("sales_order_id", soId)),
    readAll(db, "invoice_delivery_permits", "invoice_id, permit_id", "permit_id"),
    readAll(db, "accounts_receivable", "invoice_id, so_id, status", "invoice_id", (q) => excludeReplaced(q.eq("so_id", soId))),
  ])
  // the same "already invoiced" rule as the home cards (lib/accountant-home/cards.ts)
  const waiting = (permitsAwaitingInvoice(permits, links, receivable).get(soId) || []).sort((a, b) => Number(a.permit_id) - Number(b.permit_id))
  if (!waiting.length) return { error: `Nothing on ${so.so_number} is waiting for an invoice: no approved permit without one.` }
  const ids = waiting.map((p) => Number(p.permit_id))
  const items = await readAll(db, "delivery_permit_items", "item_id, permit_id, product_id, item_name_snapshot, quantity, unit_price, total", "item_id", (q) => q.in("permit_id", ids))
  const returns = await loadReturnLines(db, ids)
  let total = 0
  for (const id of ids) {
    const mine = items.filter((i) => Number(i.permit_id) === id)
    const net = netLineQuantities(mine.map((i) => ({ key: lineKey(i.product_id ? Number(i.product_id) : null, i.item_name_snapshot), quantity: num(i.quantity) })), returnedByKey(returns, { permitId: id }))
    mine.forEach((i, idx) => {
      const unit = num(i.unit_price) || (num(i.quantity) ? num(i.total) / num(i.quantity) : 0)
      total += unit * net[idx]
    })
  }
  const numbers = waiting.map((p) => String(p.permit_no))
  return { kind: "invoice_from_delivery", title: `Invoice ${so.so_number} for delivery permit${numbers.length > 1 ? "s" : ""} ${numbers.join(", ")}`, soNumber: String(so.so_number), permitIds: ids, permitNumbers: numbers, total: money(total) }
}

async function proposeSupplierBills(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const wanted: string[] = (Array.isArray(args?.invoice_numbers) ? args.invoice_numbers : []).map((n: unknown) => String(n).trim()).filter(Boolean)
  if (!wanted.length) return { error: "Give the numbers of the supplier bills to pay (supplier_balance lists the open ones)" }
  // one bill per payment, each with its own receipt (owner, 2026-12-12)
  if (new Set(wanted.map(norm)).size > 1) return { error: "Supplier bills are paid one bill at a time, each with its own receipt. Ask which bill to pay first." }
  if (args?.method && !(AP_PAYMENT_METHODS as readonly string[]).includes(String(args.method))) return { error: `method must be one of: ${AP_PAYMENT_METHODS.join(", ")}` }
  const rows = await readAll(db, "accounts_payable", "invoice_id, invoice_number, supplier_id, amount, paid_amount, status", "invoice_id")
  const bills: { invoiceId: number; invoiceNumber: string; amount: number; paidBefore: number; key: string }[] = []
  const suppliers = new Set<number>()
  for (const number of wanted) {
    const found = oneByNumber(rows, "invoice_number", number)
    if ("error" in found) return { error: `${found.error} among the supplier bills` }
    const b = found.row
    if (bills.some((x) => x.invoiceId === Number(b.invoice_id))) continue
    if (CLOSED_BILL_STATUSES.includes(String(b.status))) return { error: `${b.invoice_number} is "${b.status}"; no payment can be recorded on it.` }
    if (b.paid_amount === null || b.paid_amount === undefined) return { error: `${b.invoice_number} cannot take a payment from the chat; use Accounts Payable.` }
    const left = money(num(b.amount) - num(b.paid_amount))
    if (left <= EPS) return { error: `${b.invoice_number} is already fully paid.` }
    bills.push({ invoiceId: Number(b.invoice_id), invoiceNumber: String(b.invoice_number), amount: left, paidBefore: money(num(b.paid_amount)), key: cardKey() })
    suppliers.add(Number(b.supplier_id))
  }
  let method = args?.method as ApMethod | undefined
  if (!method) {
    // the last way each supplier was paid; when they differ (or none yet) a bank transfer
    const paid = await readAll(db, "supplier_payments", "payment_id, supplier_id, payment_method, payment_date", "payment_id", (q) => q.in("supplier_id", [...suppliers]))
    const lastBy = lastMethodBySupplier(paid)
    const last = [...suppliers].map((id) => lastBy.get(id))
    const same = last.every((m) => m && m === last[0]) ? String(last[0]) : ""
    method = (AP_PAYMENT_METHODS as readonly string[]).includes(same) ? (same as ApMethod) : "bank_transfer"
  }
  const total = money(bills.reduce((s, b) => s + b.amount, 0))
  return { kind: "supplier_bills", title: `Pay ${bills.length} supplier bill${bills.length > 1 ? "s" : ""} (${bills.map((b) => b.invoiceNumber).join(", ")}) by ${method}`, method, bills, total }
}

/** A payment reminder e-mail to one customer with invoices past their due date; with invoice_numbers, about those
 *  late invoices only (owner, 2026-12-13: "for this late invoice, send a reminder to the customer"). */
async function proposePaymentReminder(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const asked = [...new Set((Array.isArray(args?.invoice_numbers) ? args.invoice_numbers : []).map((n: unknown) => norm(String(n ?? ""))).filter(Boolean))] as string[]
  if (asked.length > 50) return { error: "At most 50 invoices in one reminder" }
  let customerId: number | null = null
  if (asked.length) {
    const rows = (await readAll(db, "accounts_receivable", "invoice_id, invoice_number, customer_id, due_date, status", "invoice_id", (q: any) => excludeReplaced(q))) as any[]
    const hits = rows.filter((r) => asked.includes(norm(String(r.invoice_number ?? ""))) && !["cancelled", "replaced"].includes(String(r.status)))
    const missing = asked.filter((n) => !hits.some((r) => norm(String(r.invoice_number ?? "")) === n))
    if (missing.length) return { error: `No invoice numbered ${missing.join(", ")}` }
    const ids = [...new Set(hits.map((r) => Number(r.customer_id)))]
    if (ids.length > 1) return { error: "These invoices belong to more than one customer. A reminder goes to one customer; ask which." }
    customerId = ids[0]
  }
  const q = String(args?.customer || "").trim()
  if (!q && customerId === null) return { error: "Which customer?" }
  const { data, error } = await db.from("customers").select("customer_id, customer_name, email, accountant_email")
  if (error) throw new Error(error.message || String(error))
  // by name: an Arabic name finds the English one and the other way round; a doubtful one is asked, never guessed
  if (customerId === null) {
    const typed = typedNames(q, args?.other_spelling)
    const m = matchParty((data || []).map((c: any) => ({ id: Number(c.customer_id), name: String(c.customer_name ?? "").trim() })), typed)
    if (!m.sure) return { error: unclearParty("customer", typed, m) }
    customerId = m.sure.id
  }
  const found = (data || []).filter((c: any) => Number(c.customer_id) === customerId)
  if (!found.length) return { error: `No customer matching "${q}"` }
  const c = found[0]
  const upcoming = args?.include_not_due === true
  const allLate = await lateInvoices(db, Number(c.customer_id), undefined, upcoming)
  const invoices = asked.length ? allLate.filter((i) => asked.includes(norm(i.number))) : allLate
  const anyway = " If the person still wants to remind them before the due date, call again with include_not_due: true (a friendly reminder of the due date)."
  if (asked.length) {
    const notLate = asked.filter((n) => !invoices.some((i) => norm(i.number) === n))
    if (notLate.length) return { error: upcoming ? `${notLate.map((n) => n.toUpperCase()).join(", ")} is already paid, so no reminder is needed.` : `${notLate.map((n) => n.toUpperCase()).join(", ")} is not late yet or is already paid, so no reminder is needed. Late invoices of this customer: ${allLate.map((i) => i.number).join(", ") || "none"}.${anyway}` }
  }
  if (!invoices.length) return { error: upcoming ? `${String(c.customer_name).trim()} owes nothing now.` : `${String(c.customer_name).trim()} has no invoice past its due date.${anyway}` }
  const to = args?.email_to ? emailList(args.email_to) : emailList([c.email, c.accountant_email].filter(Boolean).join(","))
  if (!to.length) return { error: "No e-mail address is saved for this customer. Ask the person which address to send it to (email_to)." }
  if (to.length > MAX_RECIPIENTS) return { error: `At most ${MAX_RECIPIENTS} addresses` }
  const customer = String(c.customer_name).trim()
  const total = money(invoices.reduce((s, i) => s + i.left, 0))
  const only = asked.length ? invoices.map((i) => i.invoiceId) : undefined
  return { kind: "payment_reminder", title: `Payment reminder to ${customer}`, key: cardKey(), customerId: Number(c.customer_id), customer, to, invoices, total, ...(only ? { only } : {}), ...(upcoming ? { upcoming: true as const } : {}) }
}

/** Every customer who still owes us, due or not yet due, biggest first (the "debtors list"). */
async function customersOwing(db: Db) {
  const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
  const rows = await readAll(db, "accounts_receivable", "invoice_id, customer_id, amount, balance, due_date, status", "invoice_id", (q) => excludeReplaced(q))
  const names = await customerNames(db)
  const by = new Map<number, { still_owed: number; overdue: number; open_invoices: number; next_due: string | null }>()
  for (const r of rows) {
    if (["paid", "cancelled", "replaced"].includes(String(r.status))) continue
    const left = num(r.balance ?? r.amount)
    if (left <= EPS) continue
    const id = Number(r.customer_id)
    const c = by.get(id) || { still_owed: 0, overdue: 0, open_invoices: 0, next_due: null }
    c.still_owed += left
    if (r.due_date && String(r.due_date) < today) c.overdue += left
    c.open_invoices += 1
    const due = r.due_date ? String(r.due_date).slice(0, 10) : null
    if (due && (!c.next_due || due < c.next_due)) c.next_due = due
    by.set(id, c)
  }
  const list = [...by.entries()]
    .map(([id, c]) => ({ customer: (names.get(id) || `Customer ${id}`).trim(), still_owed: money(c.still_owed), overdue: money(c.overdue), open_invoices: c.open_invoices, next_due: c.next_due }))
    .sort((a, b) => b.still_owed - a.still_owed)
  return {
    total_owed: money(list.reduce((s, c) => s + c.still_owed, 0)),
    total_overdue: money(list.reduce((s, c) => s + c.overdue, 0)),
    customers_count: list.length,
    customers: list.slice(0, 50),
    more: Math.max(0, list.length - 50),
  }
}

// ---------------------------------------------------------------- the tool list
type Spec = { name: string; description: string; schema: any; run: (db: Db, args: any) => Promise<{ result: unknown; proposal?: any }> }

const REUSED_LOOKUPS = ["find_sales_orders", "payments_due", "customer_balance", "supplier_balance", "stock_lookup", "sales_report", "purchases_report", "sales_history"]
const REUSED_PROPOSALS = ["propose_customer_payment", "propose_supplier_payment", "propose_email"]
const ctx = { seesProfit: true } // owner, 2026-12-13: "they can show accountant the profit"

const reused = (name: string, description?: string): Spec => {
  const t = LOOKUP_TOOLS[name] || PROPOSAL_TOOLS[name]
  return { name, description: description ?? t.description, schema: t.parameters ?? { type: "object", properties: {} }, run: (db, args) => runTool(db, name, args, ctx) }
}
const proposing = (fn: (db: Db, args: any) => Promise<AccountantProposal | { error: string }>) => async (db: Db, args: any) => {
  const out = await fn(db, args)
  if ("error" in out) return { result: out }
  return { result: { shown_to_user_for_confirmation: true, summary: out.title }, proposal: out }
}

function specs(): Spec[] {
  return [
    ...REUSED_LOOKUPS.map((n) => reused(n)),
    {
      name: "customer_statement",
      description: "Account statement (كشف حساب) of one customer between two dates: opening balance, every invoice and payment with the running balance, totals and closing balance. customer: the name; from/to YYYY-MM-DD (from empty = from the first record, to empty = today).",
      schema: { type: "object", properties: { customer: STRING, other_spelling: STRING, from: STRING, to: STRING }, required: ["customer"] },
      run: async (db, args) => ({ result: await partyStatement(db, "customer", args) }),
    },
    {
      name: "supplier_statement",
      description: "Account statement (كشف حساب) of one supplier between two dates: opening balance, every bill and payment we made with the running balance, totals and closing balance. supplier: the name; from/to YYYY-MM-DD.",
      schema: { type: "object", properties: { supplier: STRING, other_spelling: STRING, from: STRING, to: STRING }, required: ["supplier"] },
      run: async (db, args) => ({ result: await partyStatement(db, "supplier", args) }),
    },
    {
      name: "payments_report",
      description: "Money received from customers (side customer, the default) or paid to suppliers (side supplier) in a period (from/to YYYY-MM-DD; default this month so far): total, per customer/supplier, per payment method. name: optional, one customer/supplier only. Use for collections / تحصيلات / what we paid.",
      schema: { type: "object", properties: { side: { type: "string", enum: ["customer", "supplier"] }, from: STRING, to: STRING, name: STRING, other_spelling: STRING } },
      run: async (db, args) => ({ result: await paymentsReport(db, args) }),
    },
    {
      name: "invoices_issued",
      description: "Customer invoices issued in a period (from/to YYYY-MM-DD; default this month so far), optionally for one customer: each invoice with date, amount, still owed and due date, and the totals.",
      schema: { type: "object", properties: { from: STRING, to: STRING, customer: STRING, other_spelling: STRING } },
      run: async (db, args) => ({ result: await invoicesIssued(db, args) }),
    },
    {
      name: "customers_owing",
      description: "Every customer who still owes us money, whether the due date has come or not: still owed, overdue part, open invoices, nearest due date; biggest first, with totals. Use for a debtors list / who owes us / who owes the most.",
      schema: { type: "object", properties: {} },
      run: async (db) => ({ result: await customersOwing(db) }),
    },
    {
      name: "find_delivery_permits",
      description: "Find delivery permits by permit number, sales order number or customer name (any one): number, status, sales order, customer, recipient. Newest first.",
      schema: { type: "object", properties: { number: STRING, so_number: STRING, customer: STRING } },
      run: async (db, a) => ({ result: await findDeliveryPermits(db, a) }),
    },
    {
      name: "signed_permits_waiting",
      description: "Delivery permits whose signed copy was handed in (SUBMITTED_SIGNED) and wait for the accountant's approval, oldest first.",
      schema: { type: "object", properties: {} },
      run: async (db) => ({ result: await signedPermitsWaiting(db) }),
    },
    reused("propose_customer_payment"),
    reused(
      "propose_supplier_payment",
      "Propose recording a payment we made to a supplier against one open bill (number from supplier_balance). method: cash, cheque, bank_transfer or instapay (ask if not said). Not more than what is still owed. The user attaches the receipt on the card and confirms.",
    ),
    reused("propose_email"),
    {
      name: "propose_delivery_permit",
      description: "Propose a new delivery permit for a sales order. Without items: everything that can go out now (each stock line not on a permit yet, and outside-bought lines only up to what has been received; lines not received yet are named in notArrived, tell the user). When the user names items or quantities, pass items: only those lines go on the permit, at those quantities; use each line's name as written on the order (find_sales_orders shows them; the user may write it in a short or spoken form). delivery_address: the delivery place when the user names one (e.g. a branch or district); otherwise the order's address is used. Recipient and phone come from the order. permit_number: only when the user gives the permit's number (from the paper permit book, e.g. 3566); otherwise leave it out and the next number is given automatically. Shown to the user to confirm; nothing is saved before.",
      schema: {
        type: "object",
        properties: {
          so_number: STRING,
          items: { type: "array", items: { type: "object", properties: { name: STRING, quantity: { type: "number" } }, required: ["name", "quantity"] } },
          delivery_address: STRING,
          permit_number: STRING,
        },
        required: ["so_number"],
      },
      run: proposing(proposeDeliveryPermit),
    },
    {
      name: "propose_permit_approve",
      description: "Propose approving a delivery permit whose signed copy was handed in (status SUBMITTED_SIGNED). Shown to the user to confirm.",
      schema: { type: "object", properties: { number: STRING }, required: ["number"] },
      run: proposing(proposePermitApprove),
    },
    {
      name: "propose_invoice_from_delivery",
      description: "Propose one invoice for the delivered or approved permits of a sales order that no invoice covers yet. Shown to the user to confirm.",
      schema: { type: "object", properties: { so_number: STRING }, required: ["so_number"] },
      run: proposing(proposeInvoiceFromDelivery),
    },
    {
      name: "propose_payment_reminder",
      description: "Propose a polite payment reminder e-mail to one customer about their invoices past the due date (formal Arabic and English, with the invoice list and total). customer: the name (or leave it out when invoice_numbers are given); invoice_numbers: optional, to remind about those late invoices only (e.g. \"send a reminder for INV-12\"), otherwise every late invoice of the customer; include_not_due: true when the person wants a reminder even though the invoices are not due yet («ابعت برضو», send anyway) — then every unpaid invoice counts and the e-mail is a friendly reminder of the due dates; email_to optional (else the customer's saved addresses). Shown to the person to confirm; nothing is sent before.",
      schema: { type: "object", properties: { customer: STRING, other_spelling: STRING, invoice_numbers: { type: "array", items: STRING }, include_not_due: { type: "boolean" }, email_to: STRING } },
      run: proposing(proposePaymentReminder),
    },
    {
      name: "propose_supplier_bills",
      description: "Propose paying ONE open supplier bill in full (what is left on it); bills are paid one at a time, each with its own receipt. invoice_numbers: exactly one bill number from supplier_balance. method: cash, cheque, bank_transfer or instapay; if not given, the way the supplier was last paid, else bank_transfer. The user attaches receipts and confirms.",
      schema: { type: "object", properties: { invoice_numbers: { type: "array", items: STRING }, method: { type: "string", enum: [...AP_PAYMENT_METHODS] } }, required: ["invoice_numbers"] },
      run: proposing(proposeSupplierBills),
    },
  ]
}

export function accountantTools(db?: Db): ChatTools & { run(name: string, args: unknown): Promise<{ result: unknown; proposal?: any }> } {
  const list = specs()
  const byName = new Map(list.map((s) => [s.name, s]))
  return {
    claude: list.map((s) => ({ name: s.name, description: s.description, input_schema: s.schema })),
    backup: list.map((s) => ({ type: "function", function: { name: s.name, description: s.description, parameters: s.schema } })),
    async run(name, args) {
      const spec = byName.get(name)
      if (!spec) return { result: { error: `Unknown tool ${name}` } }
      try {
        return await spec.run(db, (args as any) || {})
      } catch (error) {
        console.error("Accountant chat tool", name, error)
        return { result: { error: "That lookup failed" } }
      }
    },
  }
}
