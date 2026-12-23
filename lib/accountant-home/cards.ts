// Accountant home cards: what needs the accountant today, straight from the database (no AI, read-only).
import { excludeReplaced } from "../ar-live"
import { readAll } from "../reports/views"

type Db = any

export type HomeCards = {
  money: { customersOverdue: number; supplierBillsThisWeek: number; collectedToday: number }
  permits: { permitId: number; number: string; customer: string; soNumber: string; signedAt: string | null }[]
  bills: { invoiceId: number; number: string; supplier: string; supplierId: number; lastMethod: string; due: string; left: number; urgent: boolean; paidBefore: number }[]
  singles: { kind: "overdue_customer" | "invoice_ready"; key: string; urgency: number; data: any }[]
}

const num = (v: unknown) => Number(v) || 0
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const EPS = 0.005

/** "YYYY-MM-DD" plus whole days (calendar arithmetic in UTC, so no time-zone shift). */
function addDays(day: string, days: number): string {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
const daysBetween = (from: string, to: string) => Math.round((Date.parse(`${to}T00:00:00Z`) - Date.parse(`${from}T00:00:00Z`)) / 86400000)
const day = (v: unknown) => (v ? String(v).slice(0, 10) : "")

/** Supplier bill statuses that can take no payment (the assistant's proposeSupplierBills uses the same list). */
export const CLOSED_BILL_STATUSES = ["paid", "cancelled", "replaced"]
/** A bill the payment route can take money on: not paid / cancelled / replaced, and a real (not NULL) paid_amount. */
export const isPayableBill = (b: any): boolean => !CLOSED_BILL_STATUSES.includes(String(b.status)) && b.paid_amount !== null && b.paid_amount !== undefined

/** The payment method last used for each supplier (newest payment_date, then payment_id); payments without a method are ignored. */
export function lastMethodBySupplier(payments: any[]): Map<number, string> {
  const out = new Map<number, any>()
  for (const p of payments) {
    if (!p.payment_method) continue
    const id = Number(p.supplier_id)
    const cur = out.get(id)
    if (!cur || String(p.payment_date ?? "").localeCompare(String(cur.payment_date ?? "")) > 0 || (String(p.payment_date ?? "") === String(cur.payment_date ?? "") && Number(p.payment_id) > Number(cur.payment_id))) out.set(id, p)
  }
  return new Map([...out].map(([id, p]) => [id, String(p.payment_method)]))
}

/**
 * Approved permits no invoice covers yet, grouped by sales order id. A whole-order invoice has so_id and
 * no permit links (lib/invoicing.ts); a permit invoice also has links. Cancelled / replaced receivables do not count.
 * Shared with the accountant chat (lib/ai/accountant-tools.ts) so both say "already invoiced" the same way.
 */
export function permitsAwaitingInvoice(permits: any[], links: any[], receivable: any[]): Map<number, any[]> {
  const isLive = (r: any) => !["cancelled", "replaced"].includes(String(r.status))
  const invoiced = new Set(links.map((l) => Number(l.permit_id)))
  const linkedInvoices = new Set(links.map((l) => Number(l.invoice_id)))
  const wholeOrderInvoiced = new Set(receivable.filter((r) => isLive(r) && r.so_id && !linkedInvoices.has(Number(r.invoice_id))).map((r) => Number(r.so_id)))
  const waiting = new Map<number, any[]>()
  for (const p of permits) {
    if (String(p.status) !== "APPROVED" || invoiced.has(Number(p.permit_id)) || p.invoice_id || !p.sales_order_id || wholeOrderInvoiced.has(Number(p.sales_order_id))) continue
    const list = waiting.get(Number(p.sales_order_id)) || []
    list.push(p)
    waiting.set(Number(p.sales_order_id), list)
  }
  return waiting
}

export async function loadHomeCards(db: Db, today: string): Promise<HomeCards> {
  const [customers, suppliers, payable, receivable, permits, orders, links, payments, supplierPayments] = await Promise.all([
    readAll(db, "customers", "customer_id, customer_name", "customer_id"),
    readAll(db, "suppliers", "supplier_id, supplier_name", "supplier_id"),
    readAll(db, "accounts_payable", "invoice_id, invoice_number, supplier_id, amount, paid_amount, due_date, status", "invoice_id"),
    readAll(db, "accounts_receivable", "invoice_id, invoice_number, customer_id, so_id, amount, balance, due_date, status", "invoice_id", (q) => excludeReplaced(q)),
    readAll(db, "delivery_permits", "permit_id, permit_no, status, sales_order_id, customer_id, submitted_signed_at, invoice_id", "permit_id", (q) => q.in("status", ["SUBMITTED_SIGNED", "APPROVED"])),
    readAll(db, "sales_orders", "so_id, so_number, customer_id", "so_id"),
    readAll(db, "invoice_delivery_permits", "invoice_id, permit_id", "permit_id"),
    readAll(db, "customer_payments", "payment_id, amount, payment_date", "payment_id", (q) => q.eq("payment_date", today)),
    readAll(db, "supplier_payments", "payment_id, supplier_id, payment_method, payment_date", "payment_id"),
  ])
  const lastMethod = lastMethodBySupplier(supplierPayments)
  const customerName = new Map<number, string>(customers.map((c) => [Number(c.customer_id), String(c.customer_name ?? "")]))
  const supplierName = new Map<number, string>(suppliers.map((s) => [Number(s.supplier_id), String(s.supplier_name ?? "")]))
  const soNumber = new Map<number, string>(orders.map((o) => [Number(o.so_id), String(o.so_number ?? "")]))

  // ---- supplier bills: what is left to pay (amount - paid_amount), due within 30 days or already late
  const horizon = addDays(today, 30)
  const week = addDays(today, 7)
  const open = payable
    .filter(isPayableBill)
    .map((b) => ({ b, left: money(num(b.amount) - num(b.paid_amount)) }))
    .filter(({ b, left }) => left > EPS && b.due_date)
  const bills = open
    .filter(({ b }) => day(b.due_date) <= horizon)
    .sort((x, y) => day(x.b.due_date).localeCompare(day(y.b.due_date)) || Number(x.b.invoice_id) - Number(y.b.invoice_id))
    .map(({ b, left }) => ({
      invoiceId: Number(b.invoice_id),
      number: String(b.invoice_number ?? ""),
      supplier: supplierName.get(Number(b.supplier_id)) || "",
      supplierId: Number(b.supplier_id),
      lastMethod: lastMethod.get(Number(b.supplier_id)) || "",
      due: day(b.due_date),
      left,
      urgent: day(b.due_date) <= today,
      paidBefore: num(b.paid_amount),
    }))
  const supplierBillsThisWeek = money(open.filter(({ b }) => day(b.due_date) <= week).reduce((s, { left }) => s + left, 0))

  // ---- customers: what is still owed on invoices past their due date
  const lateByCustomer = new Map<number, { left: number; oldest: string; invoices: number }>()
  const isLive = (r: any) => !["cancelled", "replaced"].includes(String(r.status))
  for (const r of receivable) {
    if (!isLive(r)) continue
    const left = money(num(r.balance ?? r.amount))
    if (left <= EPS || !r.due_date || day(r.due_date) >= today) continue
    const id = Number(r.customer_id)
    const cur = lateByCustomer.get(id) || { left: 0, oldest: day(r.due_date), invoices: 0 }
    cur.left = money(cur.left + left)
    cur.invoices += 1
    if (day(r.due_date) < cur.oldest) cur.oldest = day(r.due_date)
    lateByCustomer.set(id, cur)
  }
  const customersOverdue = money([...lateByCustomer.values()].reduce((s, c) => s + c.left, 0))
  const overdueCards = [...lateByCustomer.entries()].map(([id, c]) => ({
    kind: "overdue_customer" as const,
    key: `overdue-${id}`,
    urgency: daysBetween(c.oldest, today),
    data: { customerId: id, customer: customerName.get(id) || "", left: c.left, invoices: c.invoices, oldestDue: c.oldest },
  }))

  // ---- approved permits no invoice covers yet, one entry per sales order (the screen lists them on one card)
  const waiting = permitsAwaitingInvoice(permits, links, receivable)
  const readyCards = [...waiting.entries()].map(([soId, list]) => ({
    kind: "invoice_ready" as const,
    key: `invoice-${soId}`,
    urgency: 1,
    data: {
      soId,
      soNumber: soNumber.get(soId) || "",
      customer: customerName.get(Number(list[0].customer_id)) || "",
      permits: list.map((p) => ({ permitId: Number(p.permit_id), number: String(p.permit_no ?? ""), status: p.status })),
    },
  }))
  // most late first; equally late customers: the larger amount first
  const singles = [...overdueCards, ...readyCards].sort((a: any, b: any) => b.urgency - a.urgency || (b.data.left || 0) - (a.data.left || 0))

  return {
    money: { customersOverdue, supplierBillsThisWeek, collectedToday: money(payments.reduce((s, p) => s + num(p.amount), 0)) },
    permits: permits
      .filter((p) => p.status === "SUBMITTED_SIGNED")
      .sort((a, b) => String(a.submitted_signed_at ?? "").localeCompare(String(b.submitted_signed_at ?? "")) || Number(a.permit_id) - Number(b.permit_id))
      .map((p) => ({
        permitId: Number(p.permit_id),
        number: String(p.permit_no ?? ""),
        customer: customerName.get(Number(p.customer_id)) || "",
        soNumber: soNumber.get(Number(p.sales_order_id)) || "",
        signedAt: p.submitted_signed_at ?? null,
      })),
    bills,
    singles,
  }
}
