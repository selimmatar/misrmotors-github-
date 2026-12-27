// Shared types for maintenance job orders (phase A1). Mirrors scripts/sql/2026-11-29-job-orders-a1.sql.

export const JOB_STATUSES = ["open", "assigned", "visited", "waiting_parts", "waiting_customer", "getting_parts", "quote_refused", "fixed", "closed", "cancelled"] as const
export type JobStatus = (typeof JOB_STATUSES)[number]

export const ZONES = ["near", "medium", "far", "outside_cairo"] as const
export type Zone = (typeof ZONES)[number]

export const MAX_VISIT_WORKERS = 4

export type AssignmentAnswer = "pending" | "accepted" | "declined"
export type SlipStatus = "to_check" | "confirmed" | "rejected"
export type VisitResult = "fixed" | "needs_parts" | "another_visit"
export type PartState = "needed" | "installed"

export type JobOrder = {
  id: number
  created_at: string
  job_number: string
  customer_id: number
  site_id: number | null
  machine: string | null
  problem: string | null
  status: JobStatus
  sales_order_id: number | null
  repeat_of: number | null
  job_type: string | null
  created_by: number | null
  updated_at: string | null
  /** Who closed or cancelled the job, when and why (owner, 2026-11-30: a reason is required). */
  closed_by?: number | null
  closed_at?: string | null
  close_reason?: string | null
}

export type Assignment = {
  id: number
  created_at: string
  job_id: number
  employee_id: number
  visit_date: string | null
  answer: AssignmentAnswer
  decline_reason: string | null
  assigned_by: number | null
}

// What the photo reading (AI) found on the handwritten slip. Every field may be missing.
export type SlipRead = {
  slip_number?: string | null
  /** The earlier slip written in «متابعة لتقرير رقم» (a follow-up visit), as read. */
  follows_slip_number?: string | null
  visit_date?: string | null
  arrived_at?: string | null
  finished_at?: string | null
  customer_name?: string | null
  machine?: string | null
  found?: string | null
  work_done?: string | null
  result?: VisitResult | null
  customer_signed_name?: string | null
  worker_names?: string[]
  parts?: { name: string; quantity: number; state?: PartState | null }[]
  // Only a suggestion: the manager's chosen job decides (D3).
  job_number?: string | null
  branch?: string | null
  zone?: Zone | null
  /** Fields the reader says it is not sure of. */
  unsure?: string[]
}

export type SlipDraft = {
  id: number
  created_at: string
  link_id: number
  photo_path: string
  photo_type: string | null
  read_status: string | null
  read_data: SlipRead | null
  status: SlipStatus
  job_id: number | null
  reject_reason: string | null
  rejected_by: number | null
  rejected_at: string | null
}

export type Visit = {
  id: number
  created_at: string
  job_id: number
  draft_id: number | null
  slip_number: string | null
  /** The earlier slip this visit follows up (owner, 2026-12-27); free text, it may not be in the system. */
  follows_slip_number?: string | null
  visit_date: string | null
  arrived_at: string | null
  finished_at: string | null
  zone: Zone | null
  found: string | null
  work_done: string | null
  result: VisitResult | null
  customer_signed_name: string | null
  confirmed_by: number | null
}

export type VisitWorker = {
  id: number
  created_at: string
  visit_id: number
  employee_id: number
}

export type JobPart = {
  id: number
  created_at: string
  job_id: number
  visit_id: number | null
  name: string
  quantity: number
  state: PartState | null
  product_id: number | null
}

export type JobEvent = {
  id: number
  created_at: string
  job_id: number
  actor: number | null
  actor_name: string | null
  action: string
  details: Record<string, unknown> | null
}

// ---- Phase A2a: pricing, job quotation, reservations ----
export type QuoteStatus = "draft" | "sent" | "approved" | "refused" | "other_price"
export type LineKind = "stock" | "buy" | "labour"

export interface JobQuote {
  id: number
  job_id: number
  quotation_id: number
  margin_pct: number
  labour: number
  status: QuoteStatus
  sent_at: string | null
  answered_at: string | null
  answered_by: number | null
  answer_note: string | null
}

export interface JobQuoteLine {
  id: number
  quote_id: number
  part_id: number | null
  kind: LineKind
  product_id: number | null
  name: string
  quantity: number
  unit_cost: number
  unit_price: number
}

export interface Reservation {
  id: number
  job_id: number
  quote_line_id: number | null
  product_id: number
  quantity: number
  state: "reserved" | "taken" | "released"
}

// ---- Phase A2b: worker advances, purchases, stock moves ----
export type AdvanceReason = "parts" | "transport" | "parts_transport" | "other"
export type AdvanceState = "open" | "settled"
export type AdvancePaymentKind = "worker_returned" | "company_paid" | "spent"
export type PurchasePaidBy = "advance" | "transfer" | "company" | "worker"
export type PurchaseState = "to_check" | "confirmed" | "corrected"
export type PurchaseLineKind = "part" | "transport"
export type StockMoveKind = "take" | "return" | "missing"
export type StockMoveState = "to_check" | "confirmed" | "refused"

export interface Advance {
  id: number
  created_at: string
  es_number: string
  worker_id: number
  amount: number
  reason: AdvanceReason
  note: string | null
  made_by: number
  state: AdvanceState
  settled_by: number | null
  settled_at: string | null
}

export interface AdvanceJob {
  id: number
  advance_id: number
  job_id: number
}

export interface AdvancePayment {
  id: number
  created_at: string
  advance_id: number
  kind: AdvancePaymentKind
  amount: number
  note: string | null
  made_by: number
}

export interface Purchase {
  id: number
  created_at: string
  pur_number: string
  booklet_number: string | null
  job_id: number
  worker_id: number
  advance_id: number | null
  paid_by: PurchasePaidBy
  shop: string | null
  bought_on: string
  receipt_path: string | null
  state: PurchaseState
  confirmed_by: number | null
  confirmed_at: string | null
  corrects_id: number | null
  made_by: number
  note: string | null
  /** «من جيبه»: when and by whom the worker was paid back (only for paid_by "worker"). */
  repaid_at?: string | null
  repaid_by?: number | null
}

export interface PurchaseLine {
  id: number
  purchase_id: number
  kind: PurchaseLineKind
  name: string
  quantity: number
  unit_price: number
  part_id: number | null
  product_id: number | null
  put_in_stock_at: string | null
  put_in_stock_by: number | null
}

// Named JobStockMove so it does not clash with the StockMove type in lib/dp-stock.
export interface JobStockMove {
  id: number
  created_at: string
  job_id: number
  reservation_id: number | null
  product_id: number
  quantity: number
  kind: StockMoveKind
  state: StockMoveState
  inventory_id: number | null
  unit_cost: number | null
  said_by: number
  confirmed_by: number | null
  confirmed_at: string | null
  count_checked_by: number | null
  count_checked_at: string | null
}
