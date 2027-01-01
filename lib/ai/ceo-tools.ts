// Tools for the CEO chat (owner request, 2026-11-14).
// - A short, correct business summary goes in front of every question (what is still owed, current statuses).
// - Lookup tools: the AI fetches exactly the records a question needs (orders, POs, balances, stock) instead of
//   guessing from the summary. Read-only.
// - Proposal tools: the AI can only PROPOSE an action (a note, a pending PO, a quotation). The proposal is shown as a
//   card; nothing is written until the person presses Confirm (app/api/ai/ceo-chat/confirm), which runs the same
//   route the screens use.
import { buildSoOverview, soProfit } from "../so-overview"
import { excludeReplaced } from "../ar-live"
import { loadSalesOrdersNeedingPo } from "../notifications/waiting"
import { loadDismissed } from "../notifications/dismissed"
import { emailList, MAX_RECIPIENTS } from "../eta/invoice-email"
import { readAll } from "../reports/views"
import { selectInChunks } from "../stock-hold"
import { loadOutsourcedLineCosts } from "../outsourced-pending"
import { docEmailView, type DocKind } from "../email/document-email"
import { orderPackView } from "../email/order-pack"
import { readEtaSettings } from "../eta/store"
import { etaEnvironment } from "../eta/send"
import { getQuotationLockReason } from "../sales-quotations/converted"
import { isoDay } from "./attachments"
import { isJobQuotation } from "../job-orders/quote-actions"
import { AP_PAYMENT_METHODS } from "../ap-payments"
import { isPoClosed } from "../po-bill"
import { reservedCreditTotal } from "../supplier-credit-apply"
import { checkChatPayment, getPaymentKind, isCalendarDay, type ChatPayment } from "../payment-type"
import { checkDpRequest, DP_ORDER_STATUSES, type DpRequestItem } from "@/lib/dp-requests"
import { lineReadiness } from "../dp-readiness"
import { lookupParty, savedCustomerEmails, typedNames, unclearParty } from "./party-lookup"
import { nameScore } from "../party-match"

type Db = any
const must = (result: any, what: string): any => {
  if (result.error) throw new Error(`${what}: ${result.error.message || result.error}`)
  return result.data || []
}
const num = (v: unknown) => Number(v) || 0
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const norm = (s: unknown) =>
  String(s ?? "")
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ى/g, "ي")
    .replace(/ة/g, "ه")
    .replace(/\s+/g, " ")
    .trim()
/** true when every word of the query is in the text (Arabic letter variants ignored) */
export const matches = (text: unknown, query: unknown) => {
  const t = norm(text)
  const words = norm(query).split(" ").filter(Boolean)
  return words.length > 0 && words.every((w) => t.includes(w))
}
/** today in Cairo (the business day), YYYY-MM-DD */
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })

// ---------------------------------------------------------------- summary
const OPEN_SO = ["pending", "pending_accountant", "pending_ceo", "accountant_approved", "approved", "ready_for_delivery", "shipped"]

/** The short summary in front of every question. Amounts owed use what is still unpaid (balance). */
export async function businessSummary(db: Db): Promise<string> {
  const [ar, ap, pos, sos, balance, inventory] = await Promise.all([
    excludeReplaced(db.from("accounts_receivable").select("invoice_id, amount, balance, due_date, status")),
    db.from("accounts_payable").select("invoice_id, amount, balance, due_date, status"),
    db.from("purchase_orders").select("po_id, status"),
    db.from("sales_orders").select("so_id, status, fulfillment_status, total"),
    db.from("balance_entries").select("*").order("created_at", { ascending: false }).limit(1),
    db.from("inventory").select("quantity, unit_cost, reorder_point, is_returned"),
  ])
  const owed = (rows: any[]) => rows.reduce((s, r) => s + Math.max(0, r.balance ?? num(r.amount)), 0)
  const late = (rows: any[]) => rows.filter((r) => r.due_date && r.due_date < today() && num(r.balance ?? r.amount) > 0.009)
  const arRows = must(ar, "receivables")
  const apRows = must(ap, "payables")
  const bills = new Set(apRows.map((r: any) => r.po_id))
  const poRows = must(pos, "purchase orders")
  const soRows = must(sos, "sales orders")
  const inv = must(inventory, "inventory").filter((i: any) => !i.is_returned)
  const count = (rows: any[], key: string) =>
    Object.entries(rows.reduce((m: Record<string, number>, r: any) => ({ ...m, [r[key] || "none"]: (m[r[key] || "none"] || 0) + 1 }), {}))
      .map(([k, n]) => `${k}: ${n}`)
      .join(", ")
  return [
    `Date: ${today()}. Currency EGP.`,
    `Cash balance (latest entry): ${money(num(must(balance, "balance")[0]?.amount))}`,
    `Customers still owe: ${money(owed(arRows))} on ${arRows.filter((r: any) => num(r.balance ?? r.amount) > 0.009).length} invoices; overdue ${money(owed(late(arRows)))} (${late(arRows).length} invoices)`,
    `We still owe suppliers: ${money(owed(apRows))}; overdue ${money(owed(late(apRows)))} (${late(apRows).length} bills)`,
    `Stock value at cost: ${money(inv.reduce((s: number, i: any) => s + num(i.quantity) * num(i.unit_cost), 0))}; items at or below reorder point: ${inv.filter((i: any) => num(i.quantity) <= num(i.reorder_point)).length}`,
    `Sales orders by status: ${count(soRows, "status")}. Open: ${soRows.filter((s: any) => OPEN_SO.includes(s.status)).length}`,
    `Purchase orders by status: ${count(poRows, "status")}. Without a supplier bill yet (open): ${poRows.filter((p: any) => !bills.has(p.po_id) && !["rejected", "cancelled"].includes(p.status)).length}`,
  ].join("\n")
}

// ---------------------------------------------------------------- lookups
async function customersById(db: Db, ids: unknown[]) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map<number, string>()
  const rows = must(await db.from("customers").select("customer_id, customer_name").in("customer_id", unique), "customers")
  return new Map<number, string>(rows.map((c: any) => [Number(c.customer_id), c.customer_name]))
}
async function suppliersById(db: Db, ids: unknown[]) {
  const unique = [...new Set(ids.filter(Boolean))]
  if (!unique.length) return new Map<number, string>()
  const rows = must(await db.from("suppliers").select("supplier_id, supplier_name").in("supplier_id", unique), "suppliers")
  return new Map<number, string>(rows.map((s: any) => [Number(s.supplier_id), s.supplier_name]))
}

async function findSalesOrders(db: Db, args: any) {
  const q = String(args?.query || "")
  const rows = must(await db.from("sales_orders").select("so_id, so_number, customer_id, status, fulfillment_status, total, created_at"), "sales orders")
  const names = await customersById(db, rows.map((r: any) => r.customer_id))
  return rows
    .map((r: any) => ({ ...r, customer: names.get(Number(r.customer_id)) || "" }))
    .filter((r: any) => !q || matches(`${r.so_number} ${r.customer}`, q))
    .sort((a: any, b: any) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, 15)
    .map((r: any) => ({ so_number: r.so_number, customer: r.customer, status: r.status, delivery: r.fulfillment_status, total: num(r.total), created: String(r.created_at || "").slice(0, 10) }))
}

async function soIdFrom(db: Db, soNumber: unknown): Promise<number | null> {
  const n = String(soNumber || "").trim()
  if (!n) return null
  const rows = must(await db.from("sales_orders").select("so_id, so_number"), "sales orders")
  const hit = rows.find((r: any) => norm(r.so_number) === norm(n)) || rows.find((r: any) => norm(r.so_number).endsWith(norm(n)))
  return hit ? Number(hit.so_id) : null
}

async function orderOverview(db: Db, args: any, ctx: ToolContext) {
  const soId = await soIdFrom(db, args?.so_number)
  if (!soId) return { error: `No sales order ${args?.so_number}. Use find_sales_orders first.` }
  const ov = await buildSoOverview(db, soId)
  if (!ov) return { error: "Not found" }
  return {
    so: ov.so,
    money: ov.money,
    lines: ov.lines.map((l) => ({ item: l.name, from: l.source, ordered: l.ordered, on_po: l.onPo, received: l.received, delivered: l.delivered, returned: l.returned, state: l.state, pos: l.poNumbers, dps: l.dpNumbers })),
    delivery_permits: ov.permits.map((p) => ({ number: p.number, status: p.status, value: p.value, returned: p.returned, invoiced: p.invoiced })),
    purchase_orders: ov.pos.map((p) => ({ number: p.number, supplier: p.supplier, for_this_order: p.forThisOrder, paid: p.paid, closed: p.closed })),
    still_to_do: ov.todo,
    latest_events: ov.timeline.slice(0, 15),
    ...(ctx.seesProfit ? { profit: await soProfit(db, soId) } : {}),
  }
}

async function findPurchaseOrders(db: Db, args: any) {
  const q = String(args?.query || "")
  const rows = must(await db.from("purchase_orders").select("po_id, po_number, supplier_id, status, total, order_date, created_at"), "purchase orders")
  const names = await suppliersById(db, rows.map((r: any) => r.supplier_id))
  const bills = must(await db.from("accounts_payable").select("po_id, amount, balance"), "supplier bills")
  return rows
    .map((r: any) => ({ ...r, supplier: names.get(Number(r.supplier_id)) || "" }))
    .filter((r: any) => !q || matches(`${r.po_number} ${r.supplier}`, q))
    .sort((a: any, b: any) => String(b.created_at || "").localeCompare(String(a.created_at || "")))
    .slice(0, 15)
    .map((r: any) => {
      const bill = bills.filter((b: any) => Number(b.po_id) === Number(r.po_id))
      return {
        po_number: r.po_number,
        supplier: r.supplier,
        status: r.status,
        total: num(r.total),
        closed: bill.length > 0,
        still_owed: bill.length ? money(bill.reduce((s: number, b: any) => s + num(b.balance ?? b.amount), 0)) : null,
        date: r.order_date || String(r.created_at || "").slice(0, 10),
      }
    })
}

async function purchaseOrderDetails(db: Db, args: any) {
  const n = norm(args?.po_number)
  const pos = must(await db.from("purchase_orders").select("*"), "purchase orders")
  const po = pos.find((p: any) => norm(p.po_number) === n) || pos.find((p: any) => n && norm(p.po_number).endsWith(n))
  if (!po) return { error: `No purchase order ${args?.po_number}. Use find_purchase_orders first.` }
  const items = must(await db.from("purchase_order_items").select("*").eq("po_id", po.po_id), "PO lines")
  const receipts = items.length
    ? must(await db.from("goods_receipt_lines").select("po_item_id, quantity_received").in("po_item_id", items.map((i: any) => i.po_item_id)), "receipts")
    : []
  const soIds = [...new Set(items.map((i: any) => i.source_so_id).filter(Boolean))]
  const sos = soIds.length ? must(await db.from("sales_orders").select("so_id, so_number").in("so_id", soIds), "sales orders") : []
  const products = new Map<number, string>()
  const pids = [...new Set(items.map((i: any) => i.product_id).filter(Boolean))]
  if (pids.length) for (const p of must(await db.from("products").select("product_id, product_name").in("product_id", pids), "products")) products.set(Number(p.product_id), p.product_name)
  const bills = must(await db.from("accounts_payable").select("invoice_number, amount, balance, due_date").eq("po_id", po.po_id), "supplier bills")
  const supplier = (await suppliersById(db, [po.supplier_id])).get(Number(po.supplier_id)) || ""
  return {
    po_number: po.po_number,
    supplier,
    status: po.status,
    total: num(po.total),
    closed: bills.length > 0,
    bills,
    lines: items.map((i: any) => ({
      item: i.outsourced_name || products.get(Number(i.product_id)) || i.item_name_snapshot || "-",
      quantity: num(i.quantity),
      unit_cost: num(i.unit_price),
      received: receipts.filter((r: any) => r.po_item_id === i.po_item_id).reduce((s: number, r: any) => s + num(r.quantity_received), 0),
      for_sales_order: sos.find((s: any) => s.so_id === i.source_so_id)?.so_number || null,
    })),
  }
}

async function partyBalance(db: Db, args: any, side: "customer" | "supplier") {
  const q = String(args?.name || "")
  const table = side === "customer" ? "customers" : "suppliers"
  const idCol = side === "customer" ? "customer_id" : "supplier_id"
  const nameCol = side === "customer" ? "customer_name" : "supplier_name"
  // Arabic finds English and the other way round; not sure = the closest few (the chat says which it showed)
  const typed = typedNames(q, args?.other_spelling)
  const m = await lookupParty(db, side, typed)
  const parties = (m.sure ? [m.sure] : m.options).map((p) => ({ [idCol]: p.id, [nameCol]: p.name }))
  if (!parties.length) return { error: unclearParty(side, typed, m) }
  const ids = parties.slice(0, 5).map((p: any) => p[idCol])
  const invoiceQuery = db.from(side === "customer" ? "accounts_receivable" : "accounts_payable").select(`invoice_number, ${idCol}, amount, balance, due_date, status`).in(idCol, ids)
  const invoices = must(await (side === "customer" ? excludeReplaced(invoiceQuery) : invoiceQuery), "invoices")
  return parties.slice(0, 5).map((p: any) => {
    const left = (i: any) => num(i.balance ?? i.amount)
    const mine = invoices.filter((i: any) => i[idCol] === p[idCol] && left(i) > 0.009)
    return {
      name: p[nameCol],
      still_owed: money(mine.reduce((s: number, i: any) => s + left(i), 0)),
      overdue: money(mine.filter((i: any) => i.due_date && i.due_date < today()).reduce((s: number, i: any) => s + left(i), 0)),
      open_invoices: mine.slice(0, 20).map((i: any) => ({ number: i.invoice_number, amount: num(i.amount), still_owed: left(i), due: i.due_date })),
    }
  })
}

async function stockLookup(db: Db, args: any, ctx: ToolContext) {
  const q = String(args?.product || "")
  const products = must(await db.from("products").select("*"), "products").filter((p: any) => matches(`${p.product_name} ${p.sku || ""}`, q)).slice(0, 10)
  if (!products.length) return { error: `No product matching "${q}"` }
  const inv = must(await db.from("inventory").select("product_id, warehouse_id, quantity, reorder_point, is_returned").in("product_id", products.map((p: any) => p.product_id)), "inventory")
  const warehouses = new Map<number, string>(must(await db.from("warehouses").select("warehouse_id, warehouse_name"), "warehouses").map((w: any) => [Number(w.warehouse_id), w.warehouse_name]))
  return products.map((p: any) => ({
    product: p.product_name,
    sku: p.sku || null,
    selling_price: num(p.unit_price),
    ...(ctx.seesProfit ? { last_landed_cost: num(p.last_landed_cost) } : {}),
    on_hand: inv.filter((i: any) => i.product_id === p.product_id && !i.is_returned).map((i: any) => ({ warehouse: warehouses.get(Number(i.warehouse_id)) || i.warehouse_id, quantity: num(i.quantity), reorder_point: num(i.reorder_point) })),
  }))
}

async function ordersNeedingPo(db: Db) {
  const list = await loadSalesOrdersNeedingPo(db, await loadDismissed(db))
  return list.filter((o) => !o.hidden).map((o) => ({ so_number: o.so_number, customer: o.customer_name, items: o.items }))
}

/** Every time we SOLD an item (sales order lines, newest first): to whom, how many, at what price, and who supplied it
 *  (the purchase order linked to that line, else the supplier written on the line). Our cost only for CEO / admin.
 *  Owner, 2026-12-04: "how much did we sell product X last time to customer Y, and who was the supplier". */
/** sales orders that never became a sale */
const NOT_SOLD = ["rejected", "cancelled"]

async function salesHistory(db: Db, args: any, ctx: ToolContext) {
  const q = String(args?.product || "").trim()
  const who = String(args?.customer || "").trim()
  const whoAlt = String(args?.customer_other_spelling || "").trim()
  if (!q) return { error: "Say which product or item" }
  const products = await readAll(db, "products", "product_id, product_name, sku, last_landed_cost", "product_id")
  const productOf = new Map<number, any>(products.map((p: any) => [Number(p.product_id), p]))
  const productIds = new Set(products.filter((p: any) => matches(`${p.product_name} ${p.sku || ""}`, q)).map((p: any) => Number(p.product_id)))
  const items = (
    await readAll(db, "sales_order_items", "so_item_id, so_id, product_id, quantity, unit_price, outsourced_name, outsourced_description, supplier_id", "so_item_id")
  ).filter((i: any) => (i.product_id ? productIds.has(Number(i.product_id)) : matches(`${i.outsourced_name || ""} ${i.outsourced_description || ""}`, q)))
  if (!items.length) return { found: 0, note: `Nothing sold matching "${q}". Try another spelling, or find_products.` }
  const orders = await selectInChunks([...new Set(items.map((i: any) => i.so_id))], (c) => db.from("sales_orders").select("so_id, so_number, customer_id, order_date, created_at, status, fulfillment_status").in("so_id", c), "sales orders")
  const orderOf = new Map<number, any>(orders.filter((o: any) => !NOT_SOLD.includes(String(o.status))).map((o: any) => [Number(o.so_id), o]))
  const customers = await customersById(db, orders.map((o: any) => o.customer_id))
  // supplier and our cost of an outsourced line: the same source as the Sold tab (lib/outsourced-pending.ts)
  const costs = items.some((i: any) => !i.product_id) ? await loadOutsourcedLineCosts(db) : []
  const costOf = new Map<number, any>(costs.filter((c) => c.soItemId).map((c) => [Number(c.soItemId), c]))
  const poLines = await selectInChunks(items.map((i: any) => i.so_item_id), (c) => db.from("purchase_order_items").select("po_id, source_so_item_id").in("source_so_item_id", c), "purchase order lines")
  const pos = poLines.length ? await selectInChunks([...new Set(poLines.map((l: any) => l.po_id))], (c) => db.from("purchase_orders").select("po_id, po_number, status").in("po_id", c), "purchase orders") : []
  const poOf = new Map<number, any>(pos.filter((p: any) => !["rejected", "cancelled"].includes(p.status)).map((p: any) => [Number(p.po_id), p]))
  const suppliers = await suppliersById(db, items.map((i: any) => i.supplier_id))
  const rows = items
    .filter((i: any) => orderOf.has(Number(i.so_id)))
    .map((i: any) => {
      const o = orderOf.get(Number(i.so_id))
      const product = i.product_id ? productOf.get(Number(i.product_id)) : null
      const c = costOf.get(Number(i.so_item_id))
      const po = poLines.map((l: any) => Number(l.source_so_item_id) === Number(i.so_item_id) && poOf.get(Number(l.po_id))).find(Boolean)
      const supplier = c?.supplierName || suppliers.get(Number(i.supplier_id)) || (product ? "from our stock" : "unknown")
      const cost = product ? num(product.last_landed_cost) : c?.unitCost ?? null
      return {
        date: String(o.order_date || o.created_at || "").slice(0, 10),
        so_number: o.so_number || "",
        customer: customers.get(Number(o.customer_id)) || "",
        item: product ? product.product_name : i.outsourced_name || "",
        quantity: num(i.quantity),
        selling_price_per_unit: money(num(i.unit_price)),
        supplier,
        po_number: po?.po_number || null,
        order_status: o.status || "",
        delivery: o.fulfillment_status || "",
        ...(ctx.seesProfit ? { our_cost_per_unit: cost ? money(cost) : null } : {}),
      }
    })
    .filter((r: any) => !who || matches(r.customer, who) || nameScore(who, r.customer) >= 0.82 || (whoAlt && nameScore(whoAlt, r.customer) >= 0.82))
    .sort((a: any, b: any) => b.date.localeCompare(a.date) || b.so_number.localeCompare(a.so_number))
  if (!rows.length) return { found: 0, note: who ? `"${q}" was sold, but not to a customer matching "${who}".` : `Nothing sold matching "${q}".` }
  return { found: rows.length, newest_first: rows.slice(0, 15) }
}

// ---------------------------------------------------------------- reports (owner, 2026-12-04: "give me reports")
const ISO = /^\d{4}-\d{2}-\d{2}$/
const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86400000).toISOString().slice(0, 10)
/** The period asked for (default: this month so far) and the period of the same length just before it. */
function periods(args: any) {
  const t = today()
  const from = ISO.test(String(args?.from || "")) ? String(args.from) : `${t.slice(0, 8)}01`
  const to = ISO.test(String(args?.to || "")) ? String(args.to) : t
  if (from > to) return { error: "from is after to" as const }
  const days = Math.round((Date.parse(to) - Date.parse(from)) / 86400000) + 1
  return { from, to, prevFrom: addDays(from, -days), prevTo: addDays(from, -1), days }
}
const inPeriod = (d: string, from: string, to: string) => !!d && d >= from && d <= to
const change = (now: number, before: number) => (before > 0 ? `${Math.round(((now - before) / before) * 1000) / 10}%` : now > 0 ? "new" : "0%")

/** Sales in a period (sales orders by order date, rejected / cancelled left out), grouped by customer, item or month,
 *  with the previous period of the same length to compare. Our cost and gross profit only for CEO / admin. */
async function salesReport(db: Db, args: any, ctx: ToolContext) {
  const p = periods(args)
  if ("error" in p) return p
  const by = ["customer", "item", "month"].includes(args?.group_by) ? args.group_by : "customer"
  const orders = (await readAll(db, "sales_orders", "so_id, so_number, customer_id, order_date, created_at, status, total, subtotal, discount_amount", "so_id"))
    .filter((o: any) => !NOT_SOLD.includes(String(o.status)))
    .map((o: any) => ({ ...o, day: String(o.order_date || o.created_at || "").slice(0, 10) }))
  const now = orders.filter((o: any) => inPeriod(o.day, p.from, p.to))
  const before = orders.filter((o: any) => inPeriod(o.day, p.prevFrom, p.prevTo))
  const total = (list: any[]) => money(list.reduce((s, o) => s + num(o.total), 0))
  const customers = await customersById(db, now.map((o: any) => o.customer_id))
  const groups = new Map<string, { sales: number; orders: Set<string>; quantity: number; cost: number; costKnown: boolean }>()
  const add = (key: string, so: string, amount: number, quantity: number, cost: number | null) => {
    const g = groups.get(key) || { sales: 0, orders: new Set<string>(), quantity: 0, cost: 0, costKnown: true }
    g.sales += amount
    g.orders.add(so)
    g.quantity += quantity
    if (cost == null) g.costKnown = false
    else g.cost += cost
    groups.set(key, g)
  }
  const ids = new Set(now.map((o: any) => Number(o.so_id)))
  const lines = ids.size ? (await readAll(db, "sales_order_items", "so_item_id, so_id, product_id, quantity, unit_price, total, outsourced_name", "so_item_id")).filter((l: any) => ids.has(Number(l.so_id))) : []
  const products = lines.some((l: any) => l.product_id) ? await readAll(db, "products", "product_id, product_name, last_landed_cost", "product_id") : []
  const productOf = new Map<number, any>(products.map((x: any) => [Number(x.product_id), x]))
  const costs = ctx.seesProfit && lines.some((l: any) => !l.product_id) ? await loadOutsourcedLineCosts(db) : []
  const costOf = new Map<number, number | null>(costs.filter((c) => c.soItemId).map((c) => [Number(c.soItemId), c.unitCost]))
  const orderOf = new Map<number, any>(now.map((o: any) => [Number(o.so_id), o]))
  for (const l of lines) {
    const o = orderOf.get(Number(l.so_id))
    const product = l.product_id ? productOf.get(Number(l.product_id)) : null
    const qty = num(l.quantity)
    const amount = num(l.total) || qty * num(l.unit_price)
    const unitCost = product ? num(product.last_landed_cost) || null : costOf.get(Number(l.so_item_id)) ?? null
    const key = by === "customer" ? customers.get(Number(o.customer_id)) || "?" : by === "month" ? o.day.slice(0, 7) : product?.product_name || l.outsourced_name || "?"
    add(key, o.so_number, amount, qty, unitCost == null ? null : unitCost * qty)
  }
  const rows = [...groups.entries()]
    .map(([name, g]) => ({
      [by]: name,
      sales_before_discount_and_vat: money(g.sales),
      orders: g.orders.size,
      ...(by === "item" ? { quantity: g.quantity } : {}),
      ...(ctx.seesProfit ? { our_cost: g.costKnown ? money(g.cost) : null, gross_profit: g.costKnown ? money(g.sales - g.cost) : null } : {}),
    }))
    .sort((a: any, b: any) => (by === "month" ? String(a.month).localeCompare(String(b.month)) : b.sales_before_discount_and_vat - a.sales_before_discount_and_vat))
  return {
    period: `${p.from} to ${p.to}`,
    previous_period: `${p.prevFrom} to ${p.prevTo}`,
    orders: now.length,
    orders_previous_period: before.length,
    total_sales: total(now),
    total_sales_previous_period: total(before),
    change: change(total(now), total(before)),
    note: "Totals are the sales orders' totals (after discount, with VAT where charged). Group rows are line amounts before discount and VAT. Rejected and cancelled orders are left out." + (ctx.seesProfit ? " Cost: the purchase order of each outsourced line (null = no PO yet), the landed cost for stock items." : ""),
    rows: rows.slice(0, 30),
    more_rows: Math.max(0, rows.length - 30),
  }
}

/** Purchases in a period (purchase orders by order date, rejected / cancelled left out), by supplier, item or month,
 *  with the previous period of the same length. */
async function purchasesReport(db: Db, args: any) {
  const p = periods(args)
  if ("error" in p) return p
  const by = ["supplier", "item", "month"].includes(args?.group_by) ? args.group_by : "supplier"
  const orders = (await readAll(db, "purchase_orders", "po_id, po_number, supplier_id, order_date, created_at, status, total", "po_id"))
    .filter((o: any) => !["rejected", "cancelled", "draft"].includes(String(o.status)))
    .map((o: any) => ({ ...o, day: String(o.order_date || o.created_at || "").slice(0, 10) }))
  const now = orders.filter((o: any) => inPeriod(o.day, p.from, p.to))
  const before = orders.filter((o: any) => inPeriod(o.day, p.prevFrom, p.prevTo))
  const total = (list: any[]) => money(list.reduce((s, o) => s + num(o.total), 0))
  const suppliers = await suppliersById(db, now.map((o: any) => o.supplier_id))
  const groups = new Map<string, { amount: number; orders: Set<string>; quantity: number }>()
  const add = (key: string, po: string, amount: number, quantity: number) => {
    const g = groups.get(key) || { amount: 0, orders: new Set<string>(), quantity: 0 }
    g.amount += amount
    g.orders.add(po)
    g.quantity += quantity
    groups.set(key, g)
  }
  if (by === "item") {
    const ids = new Set(now.map((o: any) => Number(o.po_id)))
    const orderOf = new Map<number, any>(now.map((o: any) => [Number(o.po_id), o]))
    const lines = ids.size ? (await readAll(db, "purchase_order_items", "po_item_id, po_id, quantity, unit_price, outsourced_name, item_name_snapshot", "po_item_id")).filter((l: any) => ids.has(Number(l.po_id))) : []
    for (const l of lines) add(l.item_name_snapshot || l.outsourced_name || "?", orderOf.get(Number(l.po_id)).po_number, num(l.quantity) * num(l.unit_price), num(l.quantity))
  } else for (const o of now) add(by === "month" ? o.day.slice(0, 7) : suppliers.get(Number(o.supplier_id)) || "?", o.po_number, num(o.total), 0)
  const rows = [...groups.entries()]
    .map(([name, g]) => ({ [by]: name, amount: money(g.amount), orders: g.orders.size, ...(by === "item" ? { quantity: g.quantity, average_unit_price: g.quantity ? money(g.amount / g.quantity) : null } : {}) }))
    .sort((a: any, b: any) => (by === "month" ? String(a.month).localeCompare(String(b.month)) : b.amount - a.amount))
  return {
    period: `${p.from} to ${p.to}`,
    previous_period: `${p.prevFrom} to ${p.prevTo}`,
    purchase_orders: now.length,
    purchase_orders_previous_period: before.length,
    total_purchases: total(now),
    total_purchases_previous_period: total(before),
    change: change(total(now), total(before)),
    note: "Totals are the purchase orders' totals. Item rows are quantity x unit price on the PO. Rejected, cancelled and draft POs are left out.",
    rows: rows.slice(0, 30),
    more_rows: Math.max(0, rows.length - 30),
  }
}

/** Quotations: newest first, by number, customer or status, with the sales order a quotation became. */
async function findQuotations(db: Db, args: any) {
  const rows = await readAll(db, "sales_quotations", "id, quotation_number, customer_name, customer_id, total, status, created_at", "id")
  const converted = await readAll(db, "sales_orders", "so_id, so_number, parent_quotation_id", "so_id").catch(() => [])
  const soOf = (id: number) => converted.find((o: any) => Number(o.parent_quotation_id) === id)?.so_number || null
  const q = String(args?.query || "").trim()
  const status = String(args?.status || "").trim()
  const hits = rows
    .filter((r: any) => !q || matches(`${r.quotation_number} ${r.customer_name || ""}`, q))
    .filter((r: any) => !status || r.status === status)
    .sort((a: any, b: any) => String(b.created_at).localeCompare(String(a.created_at)))
  return {
    found: hits.length,
    newest_first: hits.slice(0, 20).map((r: any) => ({
      number: r.quotation_number,
      customer: r.customer_name,
      date: String(r.created_at || "").slice(0, 10),
      total: money(num(r.total)),
      status: r.status,
      sales_order: soOf(Number(r.id)),
    })),
  }
}

// ---------------------------------------------------------------- proposals (nothing is written here)

// ---- Round B: money (owner, 2026-12-04) ----------------------------------------------------------------------
// the app's own rule (app/api/payment-schedules/route.ts): payable, or a purchase order's schedule with no sales order
const isPayableSchedule = (r: any) => r.schedule_type === "payable" || (!!r.po_id && !r.so_id)

/** Installments due (or overdue) from the payment schedules, both ways: what customers should pay us, what we owe.
 *  A payment recorded without naming an installment (the chat's own cards) leaves the schedule rows as they were, so
 *  each invoice's real balance is set against its latest open installments (the oldest count as paid first), and a paid invoice drops out. */
async function paymentsDue(db: Db, args: any) {
  const to = ISO.test(String(args?.to || "")) ? String(args.to) : addDays(today(), 30)
  const side = args?.side === "receivable" || args?.side === "payable" ? args.side : "both"
  const rows = (await readAll(db, "payment_schedules", "schedule_id, invoice_id, po_id, so_id, installment_number, due_date, amount, paid_amount, status, schedule_type", "schedule_id"))
    .filter((r: any) => r.status !== "paid" && r.status !== "cancelled" && r.invoice_id && r.due_date && num(r.amount) - num(r.paid_amount) > 0.009)
    .map((r: any) => ({ ...r, payable: isPayableSchedule(r) }))
    .filter((r: any) => side === "both" || (side === "payable") === r.payable)
  const arIds = rows.filter((r: any) => !r.payable).map((r: any) => r.invoice_id)
  const apIds = rows.filter((r: any) => r.payable).map((r: any) => r.invoice_id)
  const ar = await selectInChunks([...new Set(arIds)], (c) => excludeReplaced(db.from("accounts_receivable").select("invoice_id, invoice_number, customer_id, amount, collected_amount, status").in("invoice_id", c)), "customer invoices")
  const ap = await selectInChunks([...new Set(apIds)], (c) => db.from("accounts_payable").select("invoice_id, invoice_number, supplier_id, amount, paid_amount, status").in("invoice_id", c), "supplier bills")
  const open = (i: any) => !["paid", "cancelled", "replaced"].includes(String(i.status))
  const arById = new Map(ar.filter(open).map((i: any) => [i.invoice_id, { ...i, left: money(num(i.amount) - num(i.collected_amount)) }]))
  const apById = new Map(ap.filter(open).map((i: any) => [i.invoice_id, { ...i, left: money(num(i.amount) - num(i.paid_amount)) }]))
  const customers = await customersById(db, ar.map((i: any) => i.customer_id))
  const suppliers = await suppliersById(db, ap.map((i: any) => i.supplier_id))
  const out: any[] = []
  for (const r of [...rows].sort((a: any, b: any) => (a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : a.schedule_id - b.schedule_id))) {
    const inv: any = r.payable ? apById.get(r.invoice_id) : arById.get(r.invoice_id)
    if (!inv) continue
    const owed = money(num(r.amount) - num(r.paid_amount))
    // money paid without naming an installment clears the oldest first, so what is still owed sits on the latest ones
    const laterShare = rows.filter((x: any) => x.payable === r.payable && x.invoice_id === r.invoice_id && (x.due_date > r.due_date || (x.due_date === r.due_date && x.schedule_id > r.schedule_id))).reduce((s: number, x: any) => s + num(x.amount) - num(x.paid_amount), 0)
    const stillDue = money(Math.min(owed, Math.max(0, inv.left - laterShare)))
    if (stillDue <= 0.009 || r.due_date > to) continue
    out.push({
      direction: r.payable ? "we pay (supplier)" : "customer pays us",
      party: (r.payable ? suppliers.get(Number(inv.supplier_id)) : customers.get(Number(inv.customer_id))) || "",
      invoice: inv.invoice_number,
      installment: r.installment_number,
      due: r.due_date,
      overdue: r.due_date < today(),
      still_due: stillDue,
    })
  }
  const total = (dir: string) => money(out.filter((x: any) => x.direction === dir).reduce((s: number, x: any) => s + x.still_due, 0))
  return { up_to: to, customers_owe_us: total("customer pays us"), we_owe_suppliers: total("we pay (supplier)"), installments: out.slice(0, 40), more: Math.max(0, out.length - 40) }
}

export type Proposal =
  | { kind: "note"; title: string; target: "so" | "po" | "quotation"; id: number; number: string; text: string }
  | {
      kind: "purchase_order"
      title: string
      /** null: the chat was not sure which supplier; the person picks one on the card (from supplierOptions or the search) */
      supplierId: number | null
      supplier: string
      supplierOptions?: { id: number; name: string }[]
      soNumber: string | null
      lines: { name: string; quantity: number; unitCost: number; sourceSoId: number | null; sourceSoItemId: number | null }[]
      total: number
      /** how and when the supplier is paid (owner 2026-12-30: always asked) */
      payment: ChatPayment
      /** expected delivery date, when the user gave one */
      deliveryDate: string | null
    }
  | {
      kind: "quotation"
      title: string
      /** null: not sure which customer; the person picks one on the card, or keeps the typed name as a new customer */
      customerId: number | null
      customer: string
      customerOptions?: { id: number; name: string }[]
      /** the person chose to keep the typed name (a customer not saved yet) */
      newCustomer?: boolean
      /** e-mail it to the saved address of the customer finally picked (read again at Confirm; sendTo only shows it) */
      emailPicked?: boolean
      /** the user said to make it even though the same offer was made in the last 24 hours */
      allowDuplicate?: boolean
      lines: { productId: number | null; name: string; quantity: number; unitPrice: number; itemType: "inventory" | "outsourced"; supplier?: string | null }[]
      notes: string
      total: number
      /** e-mailed to these addresses right after it is saved (empty = not sent) */
      sendTo?: string[]
    }
  | { kind: "email"; title: string; docKind: DocKind; id: number; number: string; customer: string; to: string[]; everything?: boolean; parts?: number }
  /** approve = turn the quotation into a sales order (the screen's "Approve & Convert"); reject needs a reason */
  | {
      kind: "quotation_decision"
      title: string
      id: number
      number: string
      customer: string
      total: number
      decision: "approve" | "reject"
      reason: string
      customerPo: string
      /** approve: how and when the customer pays (owner 2026-12-30: always asked); null when rejecting, or when the
       * quotation already has an installment / down-payment plan, which is kept (keptPlan) */
      payment: ChatPayment | null
      keptPlan?: string
    }
  | { kind: "po_decision"; title: string; id: number; number: string; supplier: string; total: number; decision: "approve" | "reject"; reason: string }
  /** the CEO asks the accountant to make a delivery permit (owner 2026-12-30); saved as a request, never a permit */
  | { kind: "dp_request"; title: string; soId: number; soNumber: string; customer: string; items: DpRequestItem[]; note: string; wantedDate: string | null; waiting?: { name: string; pos: string[] }[] }
  | {
      kind: "payment"
      title: string
      side: "customer" | "supplier"
      invoiceId: number
      invoiceNumber: string
      party: string
      amount: number
      invoiceAmount: number
      /** paid / collected on the invoice when the card was made: Confirm refuses if it changed */
      paidBefore: number
      balance: number
      method: string
      reference: string
      /** made once with the card: a second Confirm of the same card can never record the money twice */
      key: string
      /** a date read from the attached cheque (YYYY-MM-DD): the card offers it as the payment date */
      chequeDate?: string
      /** the payment date the person chose on the card (empty = today) */
      paymentDate?: string
      /** the attached file, offered as the receipt (set by the chat engine) */
      receiptUrl?: string
    }
  | {
      kind: "po_advance"
      title: string
      poId: number
      poNumber: string
      supplier: string
      amount: number
      poTotal: number
      /** advances and credits already held on the PO when the card was made: Confirm refuses if it changed */
      reservedBefore: number
      method: string
      reference: string
      /** made once with the card, claimed at Confirm: two taps of Confirm can never pay the advance twice */
      key: string
    }

async function proposeNote(db: Db, args: any): Promise<Proposal | { error: string }> {
  const target = args?.target === "po" ? "po" : args?.target === "quotation" ? "quotation" : args?.target === "so" ? "so" : null
  const text = String(args?.text || "").trim().slice(0, 4000)
  if (!target || !text) return { error: "Say which document (so, po or quotation), its number and the note text" }
  const n = norm(args?.number)
  const [table, idCol, numCol] =
    target === "so" ? ["sales_orders", "so_id", "so_number"] : target === "po" ? ["purchase_orders", "po_id", "po_number"] : ["sales_quotations", "id", "quotation_number"]
  const rows = must(await db.from(table).select(`${idCol}, ${numCol}`), table)
  const hit = rows.find((r: any) => norm(r[numCol]) === n) || rows.find((r: any) => n && norm(r[numCol]).endsWith(n))
  if (!hit) return { error: `No ${target} ${args?.number}` }
  return { kind: "note", title: `Add a note to ${hit[numCol]}`, target, id: Number(hit[idCol]), number: hit[numCol], text }
}

async function proposeDpRequest(db: Db, args: any): Promise<Proposal | { error: string }> {
  const soId = await soIdFrom(db, args?.so_number)
  if (!soId) return { error: `No sales order ${args?.so_number ?? ""}. Use find_sales_orders first.` }
  const so = must(await db.from("sales_orders").select("so_id, so_number, status, customer_id").eq("so_id", soId), "SO")[0]
  if (!so || !DP_ORDER_STATUSES.includes(so.status)) return { error: `${so?.so_number || args?.so_number} is not approved yet: a delivery permit can be asked for only on an approved order` }
  const rows = must(await db.from("sales_order_items").select("so_item_id, quantity, product_id, outsourced_name, products(product_name)").eq("so_id", soId), "SO lines")
  type Line = { so_item_id: number; quantity: number; productId: unknown; name: string }
  const lines: Line[] = rows.map((r: any) => ({ so_item_id: Number(r.so_item_id), quantity: num(r.quantity), productId: r.product_id, name: String(r.products?.product_name || r.outsourced_name || "") }))
  // what is already on the order's permits (not rejected), by product, else by name; for "everything that is left"
  const permits = must(await db.from("delivery_permits").select("permit_id, status").eq("sales_order_id", soId), "permits").filter((p: any) => String(p.status || "").toUpperCase() !== "REJECTED")
  const permitItems = permits.length ? must(await db.from("delivery_permit_items").select("permit_id, product_id, item_name_snapshot, quantity").in("permit_id", permits.map((p: any) => p.permit_id)), "permit lines") : []
  const planned = (l: Line) =>
    permitItems.filter((d: any) => (l.productId && d.product_id ? String(d.product_id) === String(l.productId) : !!d.item_name_snapshot && d.item_name_snapshot === l.name)).reduce((s: number, d: any) => s + num(d.quantity), 0)
  let asked: { soItemId: number; quantity: number }[] = []
  if (args?.all_left === true) {
    asked = lines.map((l) => ({ soItemId: l.so_item_id, quantity: Math.max(0, l.quantity - planned(l)) })).filter((a) => a.quantity > 0)
    if (!asked.length) return { error: `Everything on ${so.so_number} is already on a delivery permit` }
  } else {
    for (const w of (Array.isArray(args?.items) ? args.items : []).slice(0, 100)) {
      const name = String(w?.item || "").trim()
      const hits = lines.filter((l) => norm(l.name) === norm(name))
      const found = hits.length ? hits : lines.filter((l) => matches(l.name, name))
      if (found.length !== 1) return { error: found.length ? `Several lines of ${so.so_number} match "${name}": ${found.map((l) => l.name).join(", ")}` : `No line "${name}" on ${so.so_number}. Its lines: ${lines.map((l) => l.name).join(", ")}` }
      asked.push({ soItemId: found[0].so_item_id, quantity: Number(w?.quantity) })
    }
  }
  const checked = checkDpRequest({ items: asked, note: args?.note, wantedDate: args?.wanted_date || null }, lines)
  if (!checked.ok) return { error: checked.error }
  const customer = so.customer_id ? must(await db.from("customers").select("customer_name").eq("customer_id", so.customer_id), "customer")[0]?.customer_name || "" : ""
  // items that cannot go out yet (not received, or on no purchase order): the card and the chat say so before sending
  const ready = await lineReadiness(db, checked.items.map((i) => i.soItemId)).catch(() => new Map<number, { ready: boolean; pos: string[] }>())
  const waiting = checked.items.filter((i) => ready.get(i.soItemId)?.ready === false).map((i) => ({ name: i.name, pos: ready.get(i.soItemId)?.pos || [] }))
  return {
    kind: "dp_request",
    title: `Ask the accountant for a delivery permit for ${so.so_number}`,
    soId,
    soNumber: so.so_number,
    customer,
    items: checked.items,
    note: checked.note || "",
    wantedDate: checked.wantedDate,
    ...(waiting.length ? { waiting } : {}),
  }
}

async function proposePurchaseOrder(db: Db, args: any): Promise<Proposal | { error: string }> {
  const typedSupplier = String(args?.supplier || "").trim()
  if (!typedSupplier) return { error: "Say which supplier" }
  const found = await lookupParty(db, "supplier", typedNames(typedSupplier, args?.supplier_other_spelling))
  // not sure which supplier: the card asks the person to pick one (it is never guessed)
  const supplier = found.sure ? { supplier_id: found.sure.id, supplier_name: found.sure.name } : null
  const soId = args?.so_number ? await soIdFrom(db, args.so_number) : null
  if (args?.so_number && !soId) return { error: `No sales order ${args.so_number}` }
  const soItems = soId ? must(await db.from("sales_order_items").select("so_item_id, so_id, outsourced_name, item_type, quantity, cost_estimate").eq("so_id", soId), "SO lines") : []
  const soNumber = soId ? (must(await db.from("sales_orders").select("so_number").eq("so_id", soId), "SO"))[0]?.so_number || null : null
  const wanted = Array.isArray(args?.lines) ? args.lines : []
  if (!wanted.length) return { error: "Give at least one line (item, quantity, cost)" }
  const lines = []
  for (const w of wanted.slice(0, 50)) {
    const name = String(w?.item || "").trim()
    const quantity = num(w?.quantity)
    if (!name || !(quantity > 0)) return { error: `Each line needs an item and a quantity (got "${name}" × ${w?.quantity})` }
    const soLine = soItems.find((i: any) => i.item_type === "outsourced" && norm(i.outsourced_name) === norm(name)) || soItems.find((i: any) => i.item_type === "outsourced" && matches(i.outsourced_name, name))
    const unitCost = w?.unit_cost != null && num(w.unit_cost) >= 0 ? num(w.unit_cost) : num(soLine?.cost_estimate)
    lines.push({ name: soLine?.outsourced_name || name, quantity, unitCost, sourceSoId: soLine ? soId : null, sourceSoItemId: soLine ? Number(soLine.so_item_id) : null })
  }
  const total = money(lines.reduce((s, l) => s + l.quantity * l.unitCost, 0))
  const paid = askedPayment(args, "purchase order")
  if ("error" in paid) return paid
  const deliveryDate = isCalendarDay(args?.delivery_date) ? String(args.delivery_date) : null
  return {
    kind: "purchase_order",
    title: `New purchase order to ${supplier?.supplier_name || typedSupplier}`,
    supplierId: supplier ? Number(supplier.supplier_id) : null,
    supplier: supplier?.supplier_name || typedSupplier,
    ...(supplier ? {} : { supplierOptions: found.options.map((o) => ({ id: o.id, name: o.name })) }),
    soNumber,
    lines,
    total,
    payment: paid.payment,
    deliveryDate,
  }
}

// owner 2026-12-30: "make sure the chatbot asks for the due dates and payment type when creating a PO or SO"
function askedPayment(args: any, what: "purchase order" | "sales order"): { payment: ChatPayment } | { error: string } {
  const r = checkChatPayment({ type: args?.payment_type, dueDate: args?.due_date, chequeNumber: args?.cheque_number, chequeBank: args?.cheque_bank })
  if (r.ok) return { payment: r.payment }
  const screen = what === "purchase order" ? "Purchase Orders" : "Sales Quotations (Approve & Convert)"
  if (r.error === "plan") return { error: `Installments or a down payment are not set in the chat: tell the user to make this ${what} on the ${screen} screen.` }
  if (r.error === "type")
    return { error: `Ask the user how this ${what} will be paid (cash, bank transfer or cheque) and the date the payment is due; never assume. Then call again with payment_type and due_date.` }
  return { error: `Ask the user for the date the payment of this ${what} is due (a real date, YYYY-MM-DD), then call again with due_date.` }
}

async function proposeQuotation(db: Db, args: any): Promise<Proposal | { error: string }> {
  const customerName = String(args?.customer || "").trim()
  if (!customerName) return { error: "Say who the quotation is for" }
  // an Arabic name finds the English one and the other way round; a doubtful one is picked by the person on the card
  const match = await lookupParty(db, "customer", typedNames(customerName, args?.customer_other_spelling))
  const customer = match.sure ? { customer_id: match.sure.id, customer_name: match.sure.name } : null
  const products = must(await db.from("products").select("product_id, product_name, unit_price"), "products")
  const wanted = Array.isArray(args?.lines) ? args.lines : []
  if (!wanted.length) return { error: "Give at least one line (product, quantity)" }
  const lines = []
  for (const w of wanted.slice(0, 50)) {
    const name = String(w?.product || "").trim()
    const quantity = num(w?.quantity)
    if (!name || !(quantity > 0)) return { error: `Each line needs a product and a quantity (got "${name}" × ${w?.quantity})` }
    const found = products.filter((p: any) => matches(p.product_name, name))
    const product = found.find((p: any) => norm(p.product_name) === norm(name)) || (found.length === 1 ? found[0] : null)
    const unitPrice = w?.unit_price != null && num(w.unit_price) >= 0 ? num(w.unit_price) : num(product?.unit_price)
    const supplier = String(w?.supplier || "").trim().slice(0, 200) || null
    lines.push({ productId: product ? Number(product.product_id) : null, name: product?.product_name || name, quantity, unitPrice, itemType: product ? ("inventory" as const) : ("outsourced" as const), ...(supplier ? { supplier } : {}) })
  }
  const total = money(lines.reduce((s, l) => s + l.quantity * l.unitPrice, 0))
  // the same offer made again by mistake (owner report, 2026-12-04: three identical quotations in one chat)
  if (!args?.allow_duplicate) {
    const same = await sameRecentQuotation(db, customer ? Number(customer.customer_id) : null, customerName, total)
    if (same)
      return {
        error: `Quotation ${same.quotation_number} for this customer with the same amount was already made in the last 24 hours. Tell the user and ask whether they really want another one; only then call again with allow_duplicate true. To e-mail the existing one, use propose_email.`,
      }
  }
  let sendTo: string[] = []
  // to the customer's saved address: Confirm reads it again for the customer finally picked on the card, so a customer
  // changed on the card never gets the first one's address
  let emailPicked = false
  if (args?.email_to || args?.email_to_customer) {
    sendTo = emailList(args?.email_to || "")
    if (!sendTo.length && args?.email_to) return { error: "The e-mail address given is not valid. Ask the user for it again." }
    if (!sendTo.length) {
      emailPicked = true
      if (customer) sendTo = await savedCustomerEmails(db, Number(customer.customer_id))
    }
    if (!sendTo.length && !(emailPicked && !customer)) return { error: "No e-mail address is saved for this customer. Ask the user which address to send it to (email_to)." }
    if (sendTo.length > MAX_RECIPIENTS) return { error: `At most ${MAX_RECIPIENTS} addresses` }
  }
  return {
    kind: "quotation",
    title: `New quotation for ${customer?.customer_name || customerName}`,
    customerId: customer ? Number(customer.customer_id) : null,
    customer: customer?.customer_name || customerName,
    ...(customer ? {} : { customerOptions: match.options.map((o) => ({ id: o.id, name: o.name })) }),
    lines,
    notes: String(args?.notes || "").slice(0, 2000),
    total,
    sendTo,
    ...(emailPicked ? { emailPicked: true } : {}),
    ...(args?.allow_duplicate ? { allowDuplicate: true } : {}),
  }
}

/** A quotation for the same customer and amount made in the last 24 hours (checked again at Confirm for the customer picked). */
export async function sameRecentQuotation(db: Db, customerId: number | null, customerName: string, total: number): Promise<{ quotation_number: string } | null> {
  const since = new Date(Date.now() - 24 * 3600 * 1000).toISOString()
  const recent = must(await db.from("sales_quotations").select("quotation_number, customer_id, customer_name, subtotal, created_at").gte("created_at", since), "recent quotations")
  return (
    recent.find(
      (r: any) => (customerId != null ? Number(r.customer_id) === customerId : norm(r.customer_name) === norm(customerName)) && Math.abs(num(r.subtotal) - total) < 0.01,
    ) || null
  )
}

async function proposeQuotationDecision(db: Db, args: any): Promise<Proposal | { error: string }> {
  const decision = args?.decision === "reject" ? "reject" : args?.decision === "approve" ? "approve" : null
  if (!decision) return { error: "decision must be approve or reject" }
  const reason = String(args?.reason || "").trim().slice(0, 1000)
  if (decision === "reject" && !reason) return { error: "Ask the user for the reason of the rejection" }
  const number = String(args?.number || "").trim()
  const rows = must(await db.from("sales_quotations").select("id, quotation_number, customer_name, total, status, payment_type"), "quotations")
  const q = rows.find((r: any) => norm(r.quotation_number) === norm(number)) || rows.find((r: any) => number && norm(r.quotation_number).endsWith(norm(number)))
  if (!q) return { error: `No quotation ${number}` }
  if (await isJobQuotation(db, Number(q.id))) return { error: "This quotation belongs to a maintenance job; it is answered on the job page." }
  const locked = await getQuotationLockReason(db, q)
  if (locked) return { error: locked }
  const customerPo = String(args?.customer_po || "").trim().slice(0, 100)
  // approving makes the sales order: its payment and due date are asked, unless the quotation has a payment plan
  const kind = getPaymentKind(q.payment_type)
  const plan = kind === "installment" ? "installments" : kind === "hybrid" ? "hybrid" : ""
  let payment: ChatPayment | null = null
  if (decision === "approve" && !plan) {
    const paid = askedPayment(args, "sales order")
    if ("error" in paid) return paid
    payment = paid.payment
  }
  return {
    kind: "quotation_decision",
    title: decision === "approve" ? `Approve ${q.quotation_number} and turn it into a sales order` : `Reject ${q.quotation_number}`,
    id: Number(q.id),
    number: q.quotation_number,
    customer: q.customer_name || "",
    total: money(num(q.total)),
    decision,
    reason,
    customerPo,
    payment,
    ...(decision === "approve" && plan ? { keptPlan: plan } : {}),
  }
}

async function proposePoDecision(db: Db, args: any): Promise<Proposal | { error: string }> {
  const decision = args?.decision === "reject" ? "reject" : args?.decision === "approve" ? "approve" : null
  if (!decision) return { error: "decision must be approve or reject" }
  const reason = String(args?.reason || "").trim().slice(0, 1000)
  if (decision === "reject" && !reason) return { error: "Ask the user for the reason of the rejection" }
  const number = String(args?.number || "").trim()
  const rows = must(await db.from("purchase_orders").select("po_id, po_number, supplier_id, total, status"), "purchase orders")
  const po = rows.find((r: any) => norm(r.po_number) === norm(number)) || rows.find((r: any) => number && norm(r.po_number).endsWith(norm(number)))
  if (!po) return { error: `No purchase order ${number}` }
  if (po.status !== "pending") return { error: `${po.po_number} is "${po.status}"; only a pending purchase order can be approved or rejected.` }
  const supplier = (await suppliersById(db, [po.supplier_id])).get(Number(po.supplier_id)) || ""
  return {
    kind: "po_decision",
    title: decision === "approve" ? `Approve ${po.po_number}` : `Reject ${po.po_number}`,
    id: Number(po.po_id),
    number: po.po_number,
    supplier,
    total: money(num(po.total)),
    decision,
    reason,
  }
}


const cardKey = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`
const methodOf = (v: unknown) => ((AP_PAYMENT_METHODS as readonly string[]).includes(String(v)) ? String(v) : null)
const amountOf = (v: unknown) => {
  const n = money(Number(v))
  return Number.isFinite(n) && n > 0 ? n : null
}

/** The one row with this number: an exact match, else the only row whose number ends with it (money cards never guess). */
function oneByNumber(rows: any[], col: string, number: string): { row: any } | { error: string } {
  const n = norm(number)
  const exact = rows.filter((r: any) => norm(r[col]) === n)
  if (exact.length === 1) return { row: exact[0] }
  const ends = n ? rows.filter((r: any) => norm(r[col]).endsWith(n)) : []
  if (exact.length === 0 && ends.length === 1) return { row: ends[0] }
  if (exact.length + ends.length === 0) return { error: `No document numbered ${number}` }
  return { error: `More than one document matches ${number} (${[...new Set([...exact, ...ends].map((r: any) => r[col]))].slice(0, 5).join(", ")}). Ask which one, with its full number.` }
}

/** A customer paid us (side customer) or we paid a supplier (side supplier), against one open invoice. */
async function proposePayment(db: Db, args: any, side: "customer" | "supplier"): Promise<Proposal | { error: string }> {
  const number = String(args?.invoice_number || "").trim()
  const amount = amountOf(args?.amount)
  if (!number) return { error: "Which invoice? Give its number (customer_balance / supplier_balance list the open ones)." }
  if (amount === null) return { error: "Give the amount paid (above 0)" }
  const method = side === "supplier" ? methodOf(args?.method) : "installment_payment"
  if (!method) return { error: "Ask how it was paid: cash, cheque or bank_transfer" }
  const reference = String(args?.reference || "").trim()
  if (reference.length > 50) return { error: "The reference is too long (50 characters at most)" }
  const chequeDate = isoDay(args?.cheque_date)
  const table = side === "customer" ? "accounts_receivable" : "accounts_payable"
  const paidCol = side === "customer" ? "collected_amount" : "paid_amount"
  const partyCol = side === "customer" ? "customer_id" : "supplier_id"
  const rows = await readAll(db, table, `invoice_id, invoice_number, ${partyCol}, amount, ${paidCol}, status`, "invoice_id", (q) => (side === "customer" ? excludeReplaced(q) : q))
  const found = oneByNumber(rows, "invoice_number", number)
  if ("error" in found) return { error: `${found.error} among the ${side === "customer" ? "customer invoices" : "supplier bills"}` }
  const inv = found.row
  if (["paid", "cancelled", "replaced"].includes(String(inv.status))) return { error: `${inv.invoice_number} is "${inv.status}"; no payment can be recorded on it.` }
  if (side === "supplier" && inv.paid_amount === null) return { error: `${inv.invoice_number} cannot take a payment from the chat; use Accounts Payable.` }
  const paidBefore = money(num(inv[paidCol]))
  const balance = money(num(inv.amount) - paidBefore)
  if (amount > balance + 0.005) return { error: `${amount} is more than what is still owed on ${inv.invoice_number} (${balance}). An overpayment can only be recorded on the screen.` }
  const party = side === "customer" ? (await customersById(db, [inv.customer_id])).get(Number(inv.customer_id)) || "" : (await suppliersById(db, [inv.supplier_id])).get(Number(inv.supplier_id)) || ""
  return {
    kind: "payment",
    title: side === "customer" ? `Payment received from ${party || "the customer"} on ${inv.invoice_number}` : `Payment to ${party || "the supplier"} on ${inv.invoice_number}`,
    side,
    invoiceId: Number(inv.invoice_id),
    invoiceNumber: inv.invoice_number,
    party,
    amount,
    invoiceAmount: money(num(inv.amount)),
    paidBefore,
    balance,
    method,
    reference,
    key: cardKey(),
    ...(chequeDate ? { chequeDate } : {}),
  }
}

/** An advance paid to the supplier on an open purchase order (the screen's "Pay advance"). */
async function proposePoAdvance(db: Db, args: any): Promise<Proposal | { error: string }> {
  const number = String(args?.po_number || "").trim()
  const amount = amountOf(args?.amount)
  const method = methodOf(args?.method)
  if (amount === null) return { error: "Give the advance amount (above 0)" }
  if (!method) return { error: "Ask how it was paid: cash, cheque or bank_transfer" }
  const reference = String(args?.reference || "").trim().slice(0, 100)
  if (!number) return { error: "Which purchase order? Give its number." }
  const found = oneByNumber(await readAll(db, "purchase_orders", "po_id, po_number, supplier_id, total, status", "po_id"), "po_number", number)
  if ("error" in found) return { error: `${found.error} among the purchase orders` }
  const po = found.row
  if (["rejected", "draft", "cancelled"].includes(String(po.status))) return { error: `${po.po_number} is "${po.status}"; no advance can be paid on it.` }
  if (await isPoClosed(db, po)) return { error: `${po.po_number} is closed: pay its supplier bill instead (propose_supplier_payment).` }
  const reserved = await reservedCreditTotal(db, Number(po.po_id))
  if (reserved.error) throw new Error(reserved.error)
  const poTotal = money(num(po.total))
  if (reserved.total + amount > poTotal + 0.005) return { error: `Advances on ${po.po_number} would be ${money(reserved.total + amount)}, more than its total (${poTotal}). Already advanced: ${reserved.total}.` }
  const supplier = (await suppliersById(db, [po.supplier_id])).get(Number(po.supplier_id)) || ""
  return {
    kind: "po_advance",
    title: `Advance to ${supplier || "the supplier"} on ${po.po_number}`,
    poId: Number(po.po_id),
    poNumber: po.po_number,
    supplier,
    amount,
    poTotal,
    reservedBefore: reserved.total,
    method,
    reference,
    key: cardKey(),
  }
}

async function proposeEmail(db: Db, args: any): Promise<Proposal | { error: string }> {
  const docKind: DocKind = args?.document === "sales-order" ? "sales-order" : "quotation"
  const number = String(args?.number || "").trim()
  if (!number) return { error: "Say which quotation or sales order (its number)" }
  const rows =
    docKind === "quotation"
      ? must(await db.from("sales_quotations").select("id, quotation_number"), "quotations").map((r: any) => ({ id: r.id, n: r.quotation_number }))
      : must(await db.from("sales_orders").select("so_id, so_number"), "sales orders").map((r: any) => ({ id: r.so_id, n: r.so_number }))
  const hit = rows.find((r: any) => norm(r.n) === norm(number)) || rows.find((r: any) => norm(r.n).endsWith(norm(number)))
  if (!hit) return { error: `No ${docKind} ${number}` }
  // a sales order: the order alone, or everything (owner 2027-01-01: the chat asks which first)
  const what = String(args?.what || "").trim()
  if (docKind === "sales-order" && what !== "order" && what !== "everything")
    return { error: "Ask the user first: send the sales order alone (what: order), or everything for it — the order, its invoices, their e-invoices and the signed delivery permits (what: everything)?" }
  if (docKind === "sales-order" && what === "everything") {
    const pack = await orderPackView(db, Number(hit.id), { environment: etaEnvironment(await readEtaSettings(db).catch(() => ({}))) })
    if (!pack) return { error: "Not found" }
    const to = args?.email_to ? emailList(args.email_to) : pack.suggested
    if (!to.length) return { error: "No e-mail address is saved for this customer. Ask the user which address to send it to (email_to)." }
    return {
      kind: "email",
      title: `E-mail everything for ${pack.number} to ${pack.customerName || "the customer"}`,
      docKind,
      id: Number(hit.id),
      number: pack.number,
      customer: pack.customerName,
      to,
      everything: true,
      parts: pack.parts,
    }
  }
  const view = await docEmailView(db, docKind, Number(hit.id))
  if (!view) return { error: "Not found" }
  const to = args?.email_to ? emailList(args.email_to) : view.suggested
  if (!to.length) return { error: "No e-mail address is saved for this customer. Ask the user which address to send it to (email_to)." }
  if (to.length > MAX_RECIPIENTS) return { error: `At most ${MAX_RECIPIENTS} addresses` }
  return { kind: "email", title: `E-mail ${view.number} to ${view.customerName || "the customer"}`, docKind, id: Number(hit.id), number: view.number, customer: view.customerName, to }
}

// ---------------------------------------------------------------- registry
export interface ToolContext {
  seesProfit: boolean
}
type Exec = (db: Db, args: any, ctx: ToolContext) => Promise<unknown>

const STRING = { type: "string" }
const NUMBER = { type: "number" }
const CHEQUE_DATE = { type: "string", description: "YYYY-MM-DD: only the date written on an attached cheque, if there is one" }

export const LOOKUP_TOOLS: Record<string, { description: string; parameters?: any; run: Exec }> = {
  find_sales_orders: {
    description: "Search sales orders by number or customer name (Arabic or English). Empty query = latest orders.",
    parameters: { type: "object", properties: { query: STRING } },
    run: (db, a) => findSalesOrders(db, a),
  },
  order_overview: {
    description: "Everything about one sales order: money (paid / invoiced / delivered), each line from ordered to delivered, its delivery permits and purchase orders, what is left to do, latest events.",
    parameters: { type: "object", properties: { so_number: STRING }, required: ["so_number"] },
    run: (db, a, c) => orderOverview(db, a, c),
  },
  find_purchase_orders: {
    description: "Search purchase orders by number or supplier name. Shows status, total, closed (has a supplier bill) and what is still owed.",
    parameters: { type: "object", properties: { query: STRING } },
    run: (db, a) => findPurchaseOrders(db, a),
  },
  purchase_order_details: {
    description: "One purchase order's lines (item, quantity, cost, received, which sales order) and its bills.",
    parameters: { type: "object", properties: { po_number: STRING }, required: ["po_number"] },
    run: (db, a) => purchaseOrderDetails(db, a),
  },
  payments_due: {
    description: "Installments due up to a date (default: the next 30 days, overdue included) from the payment schedules: what customers should pay us and what we owe suppliers. side: receivable, payable or both.",
    parameters: { type: "object", properties: { to: STRING, side: { type: "string", enum: ["receivable", "payable", "both"] } } },
    run: (db, a) => paymentsDue(db, a),
  },
  customer_balance: {
    description: "What a customer still owes us: open invoices and overdue amount. When not sure which customer, it returns the closest few: say which ones you show."+" other_spelling is the same name written in the other alphabet (Arabic if it was typed in English, English if in Arabic), to find how it is saved.",
    parameters: { type: "object", properties: { name: STRING, other_spelling: STRING }, required: ["name"] },
    run: (db, a) => partyBalance(db, a, "customer"),
  },
  supplier_balance: {
    description: "What we still owe a supplier: open bills and overdue amount. When not sure which supplier, it returns the closest few: say which ones you show."+" other_spelling is the same name written in the other alphabet (Arabic if it was typed in English, English if in Arabic), to find how it is saved.",
    parameters: { type: "object", properties: { name: STRING, other_spelling: STRING }, required: ["name"] },
    run: (db, a) => partyBalance(db, a, "supplier"),
  },
  stock_lookup: {
    description: "Stock of a product per warehouse, reorder point and selling price.",
    parameters: { type: "object", properties: { product: STRING }, required: ["product"] },
    run: (db, a, c) => stockLookup(db, a, c),
  },
  sales_history: {
    description:
      "Every time we sold a product or item (newest first): date, sales order, customer, quantity, selling price per unit, supplier and its purchase order (our cost per unit for CEO/admin). Use for 'how much did we sell X to Y last time' and 'who supplied it'. customer is optional.",
    parameters: { type: "object", properties: { product: STRING, customer: STRING, customer_other_spelling: STRING }, required: ["product"] },
    run: (db, a, c) => salesHistory(db, a, c),
  },
  sales_report: {
    description:
      "Sales report for a period (from/to YYYY-MM-DD; default this month so far) grouped by customer, item or month, with the previous period of the same length for comparison (totals and % change). Gross profit for CEO/admin. Use for 'sales this month', 'top customers', 'best-selling items', 'compare with last month'.",
    parameters: { type: "object", properties: { from: STRING, to: STRING, group_by: { type: "string", enum: ["customer", "item", "month"] } } },
    run: (db, a, c) => salesReport(db, a, c),
  },
  purchases_report: {
    description:
      "Purchases report for a period (from/to YYYY-MM-DD; default this month so far) grouped by supplier, item or month, with the previous period of the same length (totals and % change). Use for 'what did we buy', 'top suppliers', 'average price paid for an item'.",
    parameters: { type: "object", properties: { from: STRING, to: STRING, group_by: { type: "string", enum: ["supplier", "item", "month"] } } },
    run: (db, a) => purchasesReport(db, a),
  },
  find_quotations: {
    description: "Sales quotations (offers), newest first: number, customer, date, total, status (sent = waiting for the customer), and the sales order it became. query matches number or customer; status optional (sent, approved, rejected).",
    parameters: { type: "object", properties: { query: STRING, status: STRING } },
    run: (db, a) => findQuotations(db, a),
  },
  orders_needing_po: {
    description: "Sales orders that still need a purchase order, with the items.",
    run: (db) => ordersNeedingPo(db),
  },
}

export const PROPOSAL_TOOLS: Record<string, { description: string; parameters: any; run: (db: Db, args: any) => Promise<Proposal | { error: string }> }> = {
  propose_note: {
    description: "Propose adding a note to a sales order (so), purchase order (po) or quotation. Shown to the user to confirm; nothing is saved until they confirm.",
    parameters: { type: "object", properties: { target: { type: "string", enum: ["so", "po", "quotation"] }, number: STRING, text: STRING }, required: ["target", "number", "text"] },
    run: proposeNote,
  },
  propose_purchase_order: {
    description:
      "Propose a new purchase order (it will be pending approval) to one supplier. When it is for a sales order, give so_number and use the item names of that order's outsourced lines so they are linked. unit_cost is the cost per unit (if left out, the cost written on the sales order line is used). payment_type and due_date (YYYY-MM-DD, when we pay; for a cheque, its date) are required: ask the user for both if not given, never assume. cheque_number / cheque_bank optional; delivery_date (expected delivery) only if the user says. Installments or a down payment are made on the Purchase Orders screen. Shown to the user to confirm. Also give supplier_other_spelling: the supplier name written in the other alphabet (Arabic if typed in English, English if in Arabic). When the supplier is not clear the card asks the user to pick it from a list: tell them so; never guess.",
    parameters: {
      type: "object",
      properties: {
        supplier: STRING,
        supplier_other_spelling: STRING,
        so_number: STRING,
        payment_type: { type: "string", enum: ["cash", "bank_transfer", "cheque"] },
        due_date: STRING,
        cheque_number: STRING,
        cheque_bank: STRING,
        delivery_date: STRING,
        lines: { type: "array", items: { type: "object", properties: { item: STRING, quantity: NUMBER, unit_cost: NUMBER }, required: ["item", "quantity"] } },
      },
      required: ["supplier", "lines"],
    },
    run: proposePurchaseOrder,
  },
  propose_quotation: {
    description:
      "Propose a new sales quotation (offer) for a customer (saved in Sales Quotations, waiting for approval). unit_price is the selling price; if left out, the product's selling price is used. supplier (optional, per line) is kept on the line for our records, never shown to the customer. To also e-mail it to the customer right after saving, set email_to_customer true (uses the customer's saved address) or give email_to. Shown to the user to confirm. Also give customer_other_spelling: the customer name written in the other alphabet (Arabic if typed in English, English if in Arabic). When the customer is not clear the card asks the user to pick it from a list (or keep the name as a new customer): tell them so; never guess.",
    parameters: {
      type: "object",
      properties: {
        customer: STRING,
        customer_other_spelling: STRING,
        notes: STRING,
        email_to_customer: { type: "boolean" },
        allow_duplicate: { type: "boolean" },
        email_to: STRING,
        lines: { type: "array", items: { type: "object", properties: { product: STRING, quantity: NUMBER, unit_price: NUMBER, supplier: STRING }, required: ["product", "quantity"] } },
      },
      required: ["customer", "lines"],
    },
    run: proposeQuotation,
  },
  propose_quotation_decision: {
    description:
      "Propose approving a quotation (it becomes a sales order, as 'Approve & Convert' on the screen; customer_po optional) or rejecting it (reason required). Approving needs payment_type and due_date (YYYY-MM-DD, when the customer pays; for a cheque, its date): ask the user for both if not given, never assume (a quotation with an installment plan keeps it). Installments or a down payment are set on the screen. Shown to the user to confirm.",
    parameters: {
      type: "object",
      properties: {
        number: STRING,
        decision: { type: "string", enum: ["approve", "reject"] },
        reason: STRING,
        customer_po: STRING,
        payment_type: { type: "string", enum: ["cash", "bank_transfer", "cheque"] },
        due_date: STRING,
        cheque_number: STRING,
        cheque_bank: STRING,
      },
      required: ["number", "decision"],
    },
    run: proposeQuotationDecision,
  },
  propose_po_decision: {
    description: "Propose approving or rejecting a PENDING purchase order (reject needs a reason). Approving sends it on to the supplier / Accounts Payable as on the screen. Shown to the user to confirm.",
    parameters: { type: "object", properties: { number: STRING, decision: { type: "string", enum: ["approve", "reject"] }, reason: STRING }, required: ["number", "decision"] },
    run: proposePoDecision,
  },
  propose_customer_payment: {
    description:
      "Propose recording money a customer paid us against one open invoice (number from customer_balance). Not more than what is still owed. The user attaches the receipt on the card and confirms; nothing is saved before.",
    parameters: { type: "object", properties: { invoice_number: STRING, amount: NUMBER, reference: STRING, cheque_date: CHEQUE_DATE }, required: ["invoice_number", "amount"] },
    run: (db, a) => proposePayment(db, a, "customer"),
  },
  propose_supplier_payment: {
    description:
      "Propose recording a payment we made to a supplier against one open bill (number from supplier_balance). method: cash, cheque or bank_transfer (ask if not said). Not more than what is still owed. The user attaches the receipt on the card and confirms.",
    parameters: { type: "object", properties: { invoice_number: STRING, amount: NUMBER, method: { type: "string", enum: ["cash", "cheque", "bank_transfer", "instapay"] }, reference: STRING, cheque_date: CHEQUE_DATE }, required: ["invoice_number", "amount", "method"] },
    run: (db, a) => proposePayment(db, a, "supplier"),
  },
  propose_po_advance: {
    description:
      "Propose paying the supplier an advance on an open (not closed) purchase order. method: cash, cheque or bank_transfer. Advances on a PO cannot exceed its total. Shown to the user to confirm.",
    parameters: { type: "object", properties: { po_number: STRING, amount: NUMBER, method: { type: "string", enum: ["cash", "cheque", "bank_transfer", "instapay"] }, reference: STRING }, required: ["po_number", "amount", "method"] },
    run: proposePoAdvance,
  },
  propose_dp_request: {
    description:
      "Propose asking the accountant to make a delivery permit for an approved sales order (the accountant makes the permit; this only sends the request to their home page). items: the order's line names with whole quantities, or all_left true for everything not yet on a permit. note and wanted_date (YYYY-MM-DD) optional. Shown to the user to confirm. If the card lists items as waiting (not received yet, or on no purchase order), tell the user: the accountant cannot make the permit for them until they arrive; offer to make the purchase order when one is missing.",
    parameters: {
      type: "object",
      properties: {
        so_number: STRING,
        all_left: { type: "boolean" },
        items: { type: "array", items: { type: "object", properties: { item: STRING, quantity: NUMBER }, required: ["item", "quantity"] } },
        note: STRING,
        wanted_date: STRING,
      },
      required: ["so_number"],
    },
    run: proposeDpRequest,
  },
  propose_email: {
    description:
      "Propose e-mailing an existing quotation or sales order to the customer as a PDF. document: quotation or sales-order; number: its number; email_to optional (else the customer's saved addresses). For a sales order, first ask the user whether to send the order alone (what: order) or everything for it: the order, its invoices, their e-invoices and the signed delivery permits (what: everything). Shown to the user to confirm; nothing is sent before.",
    parameters: {
      type: "object",
      properties: { document: { type: "string", enum: ["quotation", "sales-order"] }, number: STRING, email_to: STRING, what: { type: "string", enum: ["order", "everything"] } },
      required: ["document", "number"],
    },
    run: proposeEmail,
  },
}

/** Every tool as name + description + JSON Schema of its input (no input = empty object). */
export function toolSpecs() {
  const all = { ...LOOKUP_TOOLS, ...PROPOSAL_TOOLS }
  return Object.entries(all).map(([name, t]) => ({ name, description: t.description, schema: t.parameters ?? { type: "object", properties: {} } }))
}

/** The tools in Claude's format. */
export const claudeTools = () => toolSpecs().map((t) => ({ name: t.name, description: t.description, input_schema: t.schema }))

/** The tools in the chat-completions format the backup (Grok / Groq) uses. */
export const backupTools = () => toolSpecs().map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.schema } }))

/** Runs one tool the model asked for: lookups return data; proposals return the card (never write). */
export async function runTool(db: Db, name: string, args: any, ctx: ToolContext): Promise<{ result: unknown; proposal?: Proposal }> {
  try {
    if (LOOKUP_TOOLS[name]) return { result: await LOOKUP_TOOLS[name].run(db, args || {}, ctx) }
    if (PROPOSAL_TOOLS[name]) {
      const out = await PROPOSAL_TOOLS[name].run(db, args || {})
      if ("error" in out) return { result: out }
      return { result: { shown_to_user_for_confirmation: true, summary: out.title }, proposal: out }
    }
    return { result: { error: `Unknown tool ${name}` } }
  } catch (error) {
    console.error("CEO chat tool", name, error)
    return { result: { error: "That lookup failed" } }
  }
}
