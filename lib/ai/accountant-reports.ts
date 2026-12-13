// Reports the accountant asks the assistant for (owner, 2026-12-13: "per customer, and in a certain date and many
// useful reports"): account statements for a customer or supplier between two dates, money received / paid in a
// period, and invoices issued in a period. Read only. Cancelled and replaced customer invoices are left out, as on the
// Reports page (lib/ar-live.ts); a statement is built with the same rule as the Reports page (lib/reports/finance.ts).
import { excludeReplaced } from "../ar-live"
import { readAll } from "../reports/views"
import { buildStatement } from "../reports/finance"
import { matches } from "./ceo-tools"

type Db = any
const ISO = /^\d{4}-\d{2}-\d{2}$/
const num = (v: unknown) => Number(v) || 0
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const day = (v: unknown) => String(v ?? "").slice(0, 10)
const norm = (s: unknown) => String(s ?? "").trim().toLowerCase()
export const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
const MAX_LINES = 200
const DEAD_AR = ["cancelled", "replaced"]

/** from/to as YYYY-MM-DD. Statements: empty from = from the start. Period reports: default this month so far. */
function period(args: any, defaultFrom: string): { from: string; to: string } | { error: string } {
  const t = cairoToday()
  const rawFrom = String(args?.from ?? "").trim()
  const rawTo = String(args?.to ?? "").trim()
  if (rawFrom && !ISO.test(rawFrom)) return { error: "from must be a date like 2026-11-01" }
  if (rawTo && !ISO.test(rawTo)) return { error: "to must be a date like 2026-11-30" }
  const from = rawFrom || defaultFrom
  const to = rawTo || t
  if (from && from > to) return { error: "from is after to" }
  return { from, to }
}

type Side = "customer" | "supplier"
const SIDE = {
  customer: { table: "customers", id: "customer_id", name: "customer_name", invoices: "accounts_receivable", payments: "customer_payments" },
  supplier: { table: "suppliers", id: "supplier_id", name: "supplier_name", invoices: "accounts_payable", payments: "supplier_payments" },
} as const

/** One customer / supplier by name; several matches → the exact one, else ask. */
async function findParty(db: Db, side: Side, q: string): Promise<{ id: number; name: string } | { error: string }> {
  const s = SIDE[side]
  if (!q.trim()) return { error: `Which ${side}?` }
  const rows = await readAll(db, s.table, `${s.id}, ${s.name}`, s.id)
  let found = rows.filter((r: any) => matches(r[s.name], q))
  if (found.length > 1) {
    const exact = found.filter((r: any) => norm(r[s.name]) === norm(q))
    if (exact.length !== 1) return { error: `More than one ${side} matches "${q}" (${found.slice(0, 5).map((r: any) => String(r[s.name]).trim()).join(", ")}). Ask which one.` }
    found = exact
  }
  if (!found.length) return { error: `No ${side} matching "${q}"` }
  return { id: Number(found[0][s.id]), name: String(found[0][s.name] ?? "").trim() }
}

async function partyInvoices(db: Db, side: Side, id: number) {
  const s = SIDE[side]
  const narrow = (q: any) => (side === "customer" ? excludeReplaced(q.eq(s.id, id)) : q.eq(s.id, id))
  const rows = await readAll(db, s.invoices, `invoice_id, invoice_number, ${s.id}, invoice_date, created_at, due_date, amount, balance, status`, "invoice_id", narrow)
  return rows.filter((r: any) => !DEAD_AR.includes(String(r.status)))
}

/** كشف حساب: opening balance at `from`, every invoice and payment in the period with the running balance, closing balance. */
export async function partyStatement(db: Db, side: Side, args: any) {
  const p = period(args, "")
  if ("error" in p) return p
  const party = await findParty(db, side, String(args?.[side] ?? args?.name ?? ""))
  if ("error" in party) return party
  const s = SIDE[side]
  const invoices = await partyInvoices(db, side, party.id)
  // Every payment of the party counts, exactly as on the Reports page, so the assistant and the page show one balance.
  const payments = await readAll(db, s.payments, `payment_id, invoice_id, ${s.id}, amount, payment_date, created_at, payment_method, reference_number`, "payment_id", (q: any) => q.eq(s.id, party.id))
  const st = buildStatement({
    invoices: invoices.map((i: any) => ({ id: String(i.invoice_id), number: String(i.invoice_number ?? ""), date: day(i.invoice_date || i.created_at), amount: num(i.amount) })),
    payments: payments.map((x: any) => ({ date: day(x.payment_date || x.created_at), amount: num(x.amount), invoiceId: String(x.invoice_id ?? ""), method: String(x.payment_method ?? ""), reference: String(x.reference_number ?? "") })),
    from: p.from,
    to: p.to,
    invoiceNumberById: Object.fromEntries(invoices.map((i: any) => [String(i.invoice_id), String(i.invoice_number ?? "")])),
  })
  return {
    [side]: party.name,
    from: p.from || "the first record",
    to: p.to,
    opening_balance: st.opening,
    lines: st.lines.slice(0, MAX_LINES).map((l) => ({
      date: l.date,
      type: l.kind,
      invoice: l.invoiceNumber || null,
      reference: l.kind === "payment" ? l.reference || null : null,
      method: l.kind === "payment" ? l.method || null : null,
      debit: l.debit,
      credit: l.credit,
      balance: l.balance,
    })),
    more_lines: Math.max(0, st.lines.length - MAX_LINES),
    total_invoiced: st.totalDebit,
    total_paid: st.totalCredit,
    closing_balance: st.closing,
    // What the invoices themselves say is still owed (an invoice can be marked paid without a payment line), as the Reports page shows.
    owed_on_invoice_records: money(invoices.reduce((t: number, i: any) => t + (String(i.status) === "paid" ? 0 : num(i.balance ?? i.amount)), 0)),
    note: side === "customer"
      ? "debit = invoice (they owe more), credit = payment received. Cancelled and replaced invoices are left out. If owed_on_invoice_records differs from the all-time closing balance, mention both."
      : "debit = supplier bill (we owe more), credit = payment we made. If owed_on_invoice_records differs from the all-time closing balance, mention both.",
  }
}

/** Money received from customers (side customer) or paid to suppliers (side supplier) in a period: by party and by method. */
export async function paymentsReport(db: Db, args: any) {
  const side: Side = args?.side === "supplier" ? "supplier" : "customer"
  const p = period(args, `${cairoToday().slice(0, 8)}01`)
  if ("error" in p) return p
  const s = SIDE[side]
  let only: { id: number; name: string } | null = null
  if (String(args?.name ?? "").trim()) {
    const f = await findParty(db, side, String(args.name))
    if ("error" in f) return f
    only = f
  }
  const rows = (await readAll(db, s.payments, `payment_id, invoice_id, ${s.id}, amount, payment_date, created_at, payment_method`, "payment_id"))
    .map((x: any) => ({ ...x, d: day(x.payment_date || x.created_at) }))
    .filter((x: any) => x.d >= p.from && x.d <= p.to && (!only || Number(x[s.id]) === only.id))
  const names = new Map((await readAll(db, s.table, `${s.id}, ${s.name}`, s.id)).map((r: any) => [Number(r[s.id]), String(r[s.name] ?? "").trim()]))
  const byParty = new Map<number, { amount: number; payments: number; last: string }>()
  const byMethod = new Map<string, number>()
  for (const x of rows) {
    const id = Number(x[s.id])
    const g = byParty.get(id) || { amount: 0, payments: 0, last: "" }
    g.amount += num(x.amount)
    g.payments += 1
    if (x.d > g.last) g.last = x.d
    byParty.set(id, g)
    const m = String(x.payment_method || "not recorded")
    byMethod.set(m, (byMethod.get(m) || 0) + num(x.amount))
  }
  const list = [...byParty.entries()]
    .map(([id, g]) => ({ [side]: names.get(id) || `${side} ${id}`, amount: money(g.amount), payments: g.payments, last_payment: g.last }))
    .sort((a, b) => b.amount - a.amount)
  return {
    direction: side === "customer" ? "received from customers" : "paid to suppliers",
    from: p.from,
    to: p.to,
    total: money(rows.reduce((t, x) => t + num(x.amount), 0)),
    payments_count: rows.length,
    by_party: list.slice(0, 50),
    more: Math.max(0, list.length - 50),
    by_method: [...byMethod.entries()].map(([method, amount]) => ({ method, amount: money(amount) })).sort((a, b) => b.amount - a.amount),
  }
}

/** Customer invoices issued in a period (by invoice date): each invoice with amount, still owed and due date, and totals. */
export async function invoicesIssued(db: Db, args: any) {
  const p = period(args, `${cairoToday().slice(0, 8)}01`)
  if ("error" in p) return p
  let only: { id: number; name: string } | null = null
  if (String(args?.customer ?? "").trim()) {
    const f = await findParty(db, "customer", String(args.customer))
    if ("error" in f) return f
    only = f
  }
  const rows = (await readAll(db, "accounts_receivable", "invoice_id, invoice_number, customer_id, invoice_date, created_at, due_date, amount, balance, status", "invoice_id", (q: any) => excludeReplaced(only ? q.eq("customer_id", only.id) : q)))
    .filter((r: any) => !DEAD_AR.includes(String(r.status)))
    .map((r: any) => ({ ...r, d: day(r.invoice_date || r.created_at) }))
    .filter((r: any) => r.d >= p.from && r.d <= p.to)
    .sort((a: any, b: any) => a.d.localeCompare(b.d) || a.invoice_id - b.invoice_id)
  const names = new Map((await readAll(db, "customers", "customer_id, customer_name", "customer_id")).map((r: any) => [Number(r.customer_id), String(r.customer_name ?? "").trim()]))
  const left = (r: any) => (String(r.status) === "paid" ? 0 : money(num(r.balance ?? r.amount)))
  return {
    from: p.from,
    to: p.to,
    ...(only ? { customer: only.name } : {}),
    invoices_count: rows.length,
    total_invoiced: money(rows.reduce((t: number, r: any) => t + num(r.amount), 0)),
    still_owed: money(rows.reduce((t: number, r: any) => t + left(r), 0)),
    invoices: rows.slice(0, 100).map((r: any) => ({ number: r.invoice_number, date: r.d, customer: names.get(Number(r.customer_id)) || "", amount: money(num(r.amount)), still_owed: left(r), due: r.due_date ? day(r.due_date) : null, status: r.status })),
    more: Math.max(0, rows.length - 100),
  }
}
