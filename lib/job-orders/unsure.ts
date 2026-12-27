// Dependency-free on purpose: the client check screen imports this, and must not pull in the server-side slip reader.
// The reader names fields the way the request asks (camelCase); the stored reading and the check form use snake_case.
export const UNSURE_NAMES: Record<string, string> = {
  slipNumber: "slip_number",
  followsSlipNumber: "follows_slip_number",
  jobNumber: "job_number",
  date: "visit_date",
  visitDate: "visit_date",
  arrived: "arrived_at",
  finished: "finished_at",
  workDone: "work_done",
  customerSignedName: "customer_signed_name",
  customerName: "customer_name",
  workers: "worker_names",
}

/** The reader's "unsure" names as the stored field names (names already in stored form pass through). */
export function unsureFields(list: unknown): string[] {
  return (Array.isArray(list) ? list : []).map((u) => String(u ?? "").trim()).filter(Boolean).map((u) => UNSURE_NAMES[u] ?? u)
}
