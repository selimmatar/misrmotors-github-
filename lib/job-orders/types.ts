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
