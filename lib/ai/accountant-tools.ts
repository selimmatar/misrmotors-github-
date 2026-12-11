// Tools for the accountant assistant (the accountant's own chat, next to the CEO chat).
// - Lookups and proposals reuse the CEO tool objects by name (lib/ai/ceo-tools.ts); the accountant context never sees profit.
// - New lookups: delivery permits. New proposals: a delivery permit, a permit approval, an invoice from delivered
//   permits, several supplier bills at once. A proposal only builds a card; nothing is written until the person confirms.
// - Left out on purpose: sales / purchases reports, sales history (cost and profit), purchase orders, quotations, notes.
import { LOOKUP_TOOLS, PROPOSAL_TOOLS, runTool } from "./ceo-tools"
import type { ChatTools } from "./chat-engine"
import { permitsAwaitingInvoice } from "../accountant-home/cards"
import { excludeReplaced } from "../ar-live"
import { AP_PAYMENT_METHODS } from "../ap-payments"
import { readAll } from "../reports/views"
import { lineKey, loadReturnLines, netLineQuantities, returnedByKey } from "../return-lines"

type Db = any
type ApMethod = (typeof AP_PAYMENT_METHODS)[number]

export type AccountantProposal =
  | { kind: "delivery_permit"; title: string; key: string; soId: number; soNumber: string; customerId: number; recipientName: string; recipientPhone: string; deliveryAddress: string; items: { product_id: number | null; name: string; quantity: number; warehouse_id: number | null }[] }
  | { kind: "permit_approve"; title: string; permitId: number; number: string; customer: string }
  | { kind: "invoice_from_delivery"; title: string; soNumber: string; permitIds: number[]; permitNumbers: string[]; total: number }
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

/** What is left of each stock line of a sales order that is not on a permit yet (the quantity rule of POST /api/delivery-permits). */
async function proposeDeliveryPermit(db: Db, args: any): Promise<AccountantProposal | { error: string }> {
  const found = await salesOrderByNumber(db, args?.so_number)
  if ("error" in found) return { error: `${found.error} among the sales orders` }
  const so = found.row
  const soId = Number(so.so_id)
  const lines = (await readAll(db, "sales_order_items", "so_item_id, product_id, quantity", "so_item_id", (q) => q.eq("so_id", soId))).filter((l) => l.product_id)
  const permits = (await readAll(db, "delivery_permits", "permit_id, status", "permit_id", (q) => q.eq("sales_order_id", soId))).filter((p) => p.status !== "REJECTED")
  const used = new Map<string, number>()
  if (permits.length) {
    const ids = permits.map((p) => Number(p.permit_id))
    const items = await readAll(db, "delivery_permit_items", "item_id, permit_id, product_id, quantity", "item_id", (q) => q.in("permit_id", ids))
    for (const it of items) if (it.product_id) used.set(lineKey(Number(it.product_id), null), (used.get(lineKey(Number(it.product_id), null)) || 0) + num(it.quantity))
    // a returned quantity is not with the customer: it may go out again
    for (const [k, qty] of returnedByKey(await loadReturnLines(db, ids))) if (used.has(k)) used.set(k, Math.max(0, (used.get(k) || 0) - qty))
  }
  const ordered = new Map<number, number>()
  for (const l of lines) ordered.set(Number(l.product_id), (ordered.get(Number(l.product_id)) || 0) + num(l.quantity))
  const productIds = [...ordered.keys()]
  const products = productIds.length ? await readAll(db, "products", "product_id, product_name", "product_id", (q) => q.in("product_id", productIds)) : []
  const stock = productIds.length ? await readAll(db, "inventory", "inventory_id, product_id, warehouse_id, quantity, is_returned", "inventory_id", (q) => q.in("product_id", productIds)) : []
  const productName = new Map<number, string>(products.map((p) => [Number(p.product_id), String(p.product_name ?? "")]))
  const items: { product_id: number | null; name: string; quantity: number; warehouse_id: number | null }[] = []
  for (const [productId, qty] of ordered) {
    const remaining = money(qty - (used.get(lineKey(productId, null)) || 0))
    if (remaining <= EPS) continue
    // the warehouse with the most of this product on hand; none when it is not in stock anywhere
    const best = stock.filter((s) => Number(s.product_id) === productId && !s.is_returned && num(s.quantity) > 0).sort((a, b) => num(b.quantity) - num(a.quantity))[0]
    items.push({ product_id: productId, name: productName.get(productId) || `Product ${productId}`, quantity: remaining, warehouse_id: best ? Number(best.warehouse_id) : null })
  }
  if (!items.length) return { error: `Everything on ${so.so_number} is already on a delivery permit` }
  const customer = (await customerNames(db)).get(Number(so.customer_id)) || ""
  return {
    kind: "delivery_permit",
    key: cardKey(),
    title: `New delivery permit for ${so.so_number}${customer ? ` (${customer})` : ""}`,
    soId,
    soNumber: String(so.so_number),
    customerId: Number(so.customer_id),
    recipientName: String(so.delivery_contact_name || customer || ""),
    recipientPhone: String(so.delivery_contact_phone || ""),
    deliveryAddress: String(so.delivery_address || ""),
    items,
  }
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
  if (!waiting.length) return { error: `Nothing on ${so.so_number} is waiting for an invoice: no delivered or approved permit without one.` }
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
  if (args?.method && !(AP_PAYMENT_METHODS as readonly string[]).includes(String(args.method))) return { error: `method must be one of: ${AP_PAYMENT_METHODS.join(", ")}` }
  const rows = await readAll(db, "accounts_payable", "invoice_id, invoice_number, supplier_id, amount, paid_amount, status", "invoice_id")
  const bills: { invoiceId: number; invoiceNumber: string; amount: number; paidBefore: number; key: string }[] = []
  const suppliers = new Set<number>()
  for (const number of wanted) {
    const found = oneByNumber(rows, "invoice_number", number)
    if ("error" in found) return { error: `${found.error} among the supplier bills` }
    const b = found.row
    if (bills.some((x) => x.invoiceId === Number(b.invoice_id))) continue
    if (["paid", "cancelled", "replaced"].includes(String(b.status))) return { error: `${b.invoice_number} is "${b.status}"; no payment can be recorded on it.` }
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
    const last = [...suppliers].map((id) => paid.filter((p) => Number(p.supplier_id) === id && p.payment_method).sort((a, b) => String(b.payment_date ?? "").localeCompare(String(a.payment_date ?? "")) || Number(b.payment_id) - Number(a.payment_id))[0]?.payment_method)
    const same = last.every((m) => m && m === last[0]) ? String(last[0]) : ""
    method = (AP_PAYMENT_METHODS as readonly string[]).includes(same) ? (same as ApMethod) : "bank_transfer"
  }
  const total = money(bills.reduce((s, b) => s + b.amount, 0))
  return { kind: "supplier_bills", title: `Pay ${bills.length} supplier bill${bills.length > 1 ? "s" : ""} (${bills.map((b) => b.invoiceNumber).join(", ")}) by ${method}`, method, bills, total }
}

// ---------------------------------------------------------------- the tool list
type Spec = { name: string; description: string; schema: any; run: (db: Db, args: any) => Promise<{ result: unknown; proposal?: any }> }

const REUSED_LOOKUPS = ["find_sales_orders", "payments_due", "customer_balance", "supplier_balance", "stock_lookup"]
const REUSED_PROPOSALS = ["propose_customer_payment", "propose_supplier_payment", "propose_email"]
const ctx = { seesProfit: false }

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
      description: "Propose a new delivery permit for a sales order with the quantity of each stock line that is not on a permit yet (warehouse picked from stock). Recipient, phone and address come from the order. Shown to the user to confirm; nothing is saved before.",
      schema: { type: "object", properties: { so_number: STRING }, required: ["so_number"] },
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
      name: "propose_supplier_bills",
      description: "Propose paying several open supplier bills in full (what is left on each) in one card. invoice_numbers: bill numbers from supplier_balance. method: cash, cheque, bank_transfer or instapay; if not given, the way the supplier was last paid, else bank_transfer. The user attaches receipts and confirms.",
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
