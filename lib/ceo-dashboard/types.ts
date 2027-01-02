// The CEO's combined Dashboard + Analytics screen (owner, 2027-01-02): one payload, built on the server for CEO /
// admin only (it carries cost and profit). All money is EGP before VAT unless a field says otherwise.

export type DashPeriodKey = "this-month" | "last-month" | "3-months" | "12-months"
export const DASH_PERIODS: DashPeriodKey[] = ["this-month", "last-month", "3-months", "12-months"]

/** one bar of a time chart: a week (Saturday start) or, for "this year", a month */
export interface DashBucket {
  from: string // YYYY-MM-DD
  to: string
  kind: "week" | "month"
}

export interface CeoDashboard {
  period: { key: DashPeriodKey; from: string; to: string; prevFrom: string; prevTo: string }
  buckets: DashBucket[]
  /** sales orders in the period (order date), rejected / cancelled left out; after discount, before VAT */
  sales: { now: number; before: number; orders: number; series: number[] }
  /** cost of the same orders: the purchase order of each bought-in line, the landed cost for stock lines.
   *  Orders with a line whose cost is not known yet count under unknown, never as zero cost. */
  profit: {
    now: number
    before: number | null
    cost: number[]
    profit: number[]
    unknown: number[]
    ordersCostUnknown: number
  }
  /** unpaid customer invoices today (not cancelled) */
  owedToUs: { total: number; overdue: number; invoices: number }
  /** unpaid supplier invoices today */
  weOwe: { total: number; dueIn7Days: number; invoices: number }
  /** payments received from customers / paid to suppliers, by payment date */
  money: { in: number[]; out: number[]; inTotal: number; outTotal: number }
  /** quotation → cash, for quotations made in the period */
  chain: { quotations: number; won: number; delivered: number; invoiced: number; paid: number }
  /** unpaid customer invoices by lateness, biggest debtors first (the rest folded into "others") */
  aging: { customer: string; others?: boolean; notDue: number; late30: number; late60: number; lateMore: number }[]
  /** knownSales: the part of sales whose cost is known (the margin is worked out on that part only) */
  customers: { name: string; sales: number; knownSales: number; profit: number | null; orders: number }[]
  suppliers: { name: string; purchases: number; openPos: number }[]
  /** right now, whatever the period */
  inProgress: {
    approvals: number
    waitingSupplier: number
    readyToDeliver: number
    outForDelivery: number
    notInvoiced: number
    notInvoicedValue: number
  }
  /** unpaid invoices due in the next 30 days (and already late ones), soonest first */
  coming: { date: string; kind: "in" | "out"; name: string; number: string; amount: number }[]
}
