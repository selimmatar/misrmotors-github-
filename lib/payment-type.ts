// Single source of truth for payment-type semantics (Batch 1C).
//
// Cash, cheque and bank transfer are SINGLE-PAYMENT types: they never have an installment plan, no matter
// what stale/default installment values (e.g. the quotation form's default of 6) are lying around in the
// payment details. "installments" is the installment-based type. "hybrid" (down payment + installments) is
// deliberately NOT redesigned here: every helper leaves hybrid values exactly as they were.
//
// This file has no imports so it can be used from API routes, client components and plain node tests.

export type PaymentKind = "single" | "installment" | "hybrid" | "unknown"

// Values seen in sales_quotations.payment_type, sales_orders.payment_type / payment_terms and
// accounts_receivable.payment_terms (the last one stores the SO's payment_type).
const SINGLE_TYPES = new Set(["cash", "bank_transfer", "cheque", "prepaid"])
const INSTALLMENT_TYPES = new Set(["installments", "installment"])

export function getPaymentKind(paymentType?: string | null): PaymentKind {
  const value = (paymentType || "").toString().trim().toLowerCase()
  if (SINGLE_TYPES.has(value)) return "single"
  if (INSTALLMENT_TYPES.has(value)) return "installment"
  if (value === "hybrid") return "hybrid"
  return "unknown"
}

export const isSinglePayment = (paymentType?: string | null) => getPaymentKind(paymentType) === "single"

// Installment count for a payment type. Single-payment types are always 1, whatever raw value is passed.
// Every other kind (installment, hybrid, unknown) returns the raw value untouched.
export function resolveInstallmentCount<T extends number | null | undefined>(
  paymentType: string | null | undefined,
  rawInstallments: T,
): T | 1 {
  return isSinglePayment(paymentType) ? 1 : rawInstallments
}

// sales_orders.payment_terms only allows 'prepaid' | 'installment' (DB CHECK, unchanged).
// Single-payment types (including cheque) -> 'prepaid'; installments and hybrid -> 'installment'.
export function toSalesOrderPaymentTerms(paymentType?: string | null): "prepaid" | "installment" {
  const kind = getPaymentKind(paymentType)
  return kind === "installment" || kind === "hybrid" ? "installment" : "prepaid"
}

// The payment method to SHOW for a sales order. payment_terms is only 'prepaid' | 'installment' (a cheque order
// is stored as 'prepaid'), so screens must label payment_type. Old rows without payment_type fall back the same
// way GET /api/sales-orders does. Returns a payment.* translation key suffix, or null when nothing is known.
export function salesOrderPaymentMethod(order?: { paymentType?: string | null; paymentTerms?: string | null } | null): string | null {
  if (!order) return null
  if (order.paymentType) return order.paymentType
  if (order.paymentTerms === "prepaid") return "cash"
  if (order.paymentTerms === "installment" || order.paymentTerms === "installments") return "installments"
  return order.paymentTerms || null
}

const toNull = (value: any) => (value === undefined || value === null || value === "" ? null : value)

// The payment columns written on a sales order converted from a quotation, from the quotation's
// payment_type and its stored payment_details JSON.
//  - installments / hybrid / unknown: copied exactly as before this batch.
//  - cash / bank_transfer: single payment -> installments = 1, no installment/down-payment/cheque fields.
//  - cheque: single payment -> installments = 1, cheque fields only.
export function buildSalesOrderPaymentFields(paymentType: string, paymentDetails: any) {
  const d = paymentDetails || {}
  const kind = getPaymentKind(paymentType)
  const base = { payment_type: paymentType, payment_terms: toSalesOrderPaymentTerms(paymentType) }

  if (kind === "single") {
    const isCheque = paymentType === "cheque"
    return {
      ...base,
      installments: 1,
      monthly_amount: null,
      // the date the single payment is due (owner 2026-12-30), when one was agreed; its invoice falls due then
      payment_start_date: toNull(d.dueDate),
      down_payment_type: null,
      down_payment_percent: null,
      down_payment_amount: null,
      down_payment_due_date: null,
      down_payment_cheque_number: null,
      down_payment_cheque_bank: null,
      down_payment_cheque_due_date: null,
      remaining_installment_months: null,
      remaining_amount: null,
      cheque_number: isCheque ? d.chequeNumber || null : null,
      cheque_bank_name: isCheque ? d.chequeBankName || null : null,
      cheque_due_date: isCheque ? toNull(d.chequeDueDate || d.dueDate) : null,
      cheque_amount: isCheque ? d.chequeAmount || null : null,
      cheque_notes: isCheque ? d.chequeNotes || null : null,
    }
  }

  // installments, hybrid and anything unrecognised: unchanged from the previous behaviour.
  return {
    ...base,
    installments: d.installmentMonths || null,
    monthly_amount: d.monthlyAmount || null,
    payment_start_date: toNull(d.paymentStartDate),
    down_payment_type: d.downPaymentType || null,
    down_payment_percent: d.downPaymentPercent || null,
    down_payment_amount: d.downPaymentAmount || null,
    down_payment_due_date: toNull(d.downPaymentDueDate),
    down_payment_cheque_number: d.downPaymentChequeNumber || null,
    down_payment_cheque_bank: d.downPaymentChequeBank || null,
    down_payment_cheque_due_date: toNull(d.downPaymentChequeDueDate),
    remaining_installment_months: d.remainingInstallmentMonths || null,
    remaining_amount: d.remainingAmount || null,
    cheque_number: d.chequeNumber || null,
    cheque_bank_name: d.chequeBankName || null,
    cheque_due_date: toNull(d.chequeDueDate),
    cheque_amount: d.chequeAmount || null,
    cheque_notes: d.chequeNotes || null,
  }
}

// payment_details JSON to store on a quotation. Always records the real payment type (the form used to leave
// it at its initial "cash"). For single-payment types the installment / down-payment / remaining defaults
// are dropped (cheque keeps its cheque fields). Installments and hybrid details are returned unchanged
// apart from the corrected paymentType.
export function normalizeQuotationPaymentDetails(paymentType: string, paymentDetails: any) {
  const d = paymentDetails || {}
  if (getPaymentKind(paymentType) !== "single") return { ...d, paymentType }
  const due = d.dueDate ? { dueDate: d.dueDate } : {}
  if (paymentType === "cheque") {
    return {
      paymentType,
      chequeNumber: d.chequeNumber,
      chequeBankName: d.chequeBankName,
      chequeDueDate: d.chequeDueDate,
      chequeAmount: d.chequeAmount,
      chequeNotes: d.chequeNotes,
      ...due,
    }
  }
  return { paymentType, ...due }
}

// ---------------------------------------------------------------------------------------------------------------
// Payment type and due date asked by the CEO chat (owner 2026-12-30: "make sure the chatbot asks for the due dates
// and payment type when creating a PO or SO"). Single payments only: installments and a down payment are set on the
// screens ("no need for this in the chat").
// ---------------------------------------------------------------------------------------------------------------

export const CHAT_PAYMENT_TYPES = ["cash", "bank_transfer", "cheque"] as const
export type ChatPaymentType = (typeof CHAT_PAYMENT_TYPES)[number]
export interface ChatPayment {
  type: ChatPaymentType
  /** YYYY-MM-DD: when the money is due (for a cheque, the cheque date) */
  dueDate: string
  chequeNumber?: string
  chequeBank?: string
}

/** A real calendar day written YYYY-MM-DD. */
export function isCalendarDay(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const d = new Date(`${value}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value
}

const shortText = (value: unknown) => (typeof value === "string" ? value.trim().slice(0, 100) : "")

/**
 * A payment from the chat, checked. type: what is missing or wrong ("type": no or an unknown type, "plan":
 * installments / down payment, which the chat does not set, "due_date": no real date).
 */
export function checkChatPayment(raw: any): { ok: true; payment: ChatPayment } | { ok: false; error: "type" | "plan" | "due_date" } {
  const type = String(raw?.type ?? "").trim().toLowerCase()
  const kind = getPaymentKind(type)
  if (kind === "installment" || kind === "hybrid") return { ok: false, error: "plan" }
  if (!(CHAT_PAYMENT_TYPES as readonly string[]).includes(type)) return { ok: false, error: "type" }
  if (!isCalendarDay(raw?.dueDate)) return { ok: false, error: "due_date" }
  const payment: ChatPayment = { type: type as ChatPaymentType, dueDate: raw.dueDate }
  if (type === "cheque") {
    if (shortText(raw?.chequeNumber)) payment.chequeNumber = shortText(raw.chequeNumber)
    if (shortText(raw?.chequeBank)) payment.chequeBank = shortText(raw.chequeBank)
  }
  return { ok: true, payment }
}

/** A chat payment as the payment_details JSON of a quotation (and so of the sales order made from it). */
export function chatPaymentDetails(p: ChatPayment) {
  return normalizeQuotationPaymentDetails(p.type, {
    dueDate: p.dueDate,
    ...(p.type === "cheque" ? { chequeNumber: p.chequeNumber, chequeBankName: p.chequeBank, chequeDueDate: p.dueDate } : {}),
  })
}

const plusDays = (day: string, days: number) => {
  const d = new Date(`${day}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}

/**
 * When a customer invoice of this sales order falls due. A single-payment order with an agreed date (owner
 * 2026-12-30: the date chosen on the order replaces the 30 days) is due then, never before the invoice day; any other
 * order, as before, 30 days after the invoice.
 */
export function soInvoiceDueDate(
  so: { payment_type?: string | null; payment_terms?: string | null; payment_start_date?: string | null; cheque_due_date?: string | null } | null | undefined,
  invoiceDay: string,
): string {
  const type = so?.payment_type || so?.payment_terms || "cash"
  if (so && isSinglePayment(type)) {
    const agreed = String((type === "cheque" && so.cheque_due_date) || so.payment_start_date || "").slice(0, 10)
    if (isCalendarDay(agreed)) return agreed < invoiceDay ? invoiceDay : agreed
  }
  return plusDays(invoiceDay, 30)
}
