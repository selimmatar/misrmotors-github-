// Everything the order page shows for one job: the job, its site and customer, who is assigned, each visit with
// its workers, parts and slip photo, the event log (newest first) and the status timeline.
import { statusAfterVisit } from "./status"
import type { Assignment, JobEvent, JobOrder, JobPart, JobStatus, Visit, VisitResult } from "./types"

export type OrderPage = {
  job: JobOrder
  site: Record<string, any> | null
  customer: Record<string, any> | null
  assignments: Assignment[]
  visits: (Visit & { workers: number[]; parts: JobPart[]; slip_photo_id: number | null })[]
  events: JobEvent[]
  timeline: { status: JobStatus; at: string }[]
}

/** The job's statuses over time, read from its events (opened, first assignment, each confirmed visit). */
export function buildTimeline(job: JobOrder, eventsOldestFirst: JobEvent[]): { status: JobStatus; at: string }[] {
  const out: { status: JobStatus; at: string }[] = [{ status: "open", at: job.created_at }]
  let current: JobStatus = "open"
  const push = (status: JobStatus, at: string) => {
    if (status === current) return
    current = status
    out.push({ status, at })
  }
  for (const e of eventsOldestFirst) {
    if (e.action === "assigned" && current === "open") push("assigned", e.created_at)
    else if (e.action === "visit_confirmed") {
      // newer events carry the status the job was given (the latest visit by date decides, not this slip)
      const given = (e.details as any)?.status as JobStatus | undefined
      push(given ?? statusAfterVisit(current, (e.details as any)?.result as VisitResult), e.created_at)
    } else if (e.action === "closed" || e.action === "cancelled") push(e.action, e.created_at)
  }
  // A status set some other way (closed, cancelled) still ends the line on the job's real status.
  if (job.status !== current) out.push({ status: job.status, at: job.updated_at || job.created_at })
  return out
}

/** null when the job does not exist; throws on a database error. */
export async function orderPage(db: any, jobId: number): Promise<OrderPage | null> {
  const must = <T,>(r: { data: T; error: any }): T => {
    if (r.error) throw new Error(r.error.message || "database error")
    return r.data
  }
  const job = must(await db.from("job_orders").select("*").eq("id", jobId).maybeSingle()) as JobOrder | null
  if (!job) return null
  const site = (job.site_id ? must(await db.from("customer_sites").select("*").eq("id", job.site_id).maybeSingle()) : null) as Record<string, any> | null
  const customer = must(await db.from("customers").select("customer_id, customer_name").eq("customer_id", job.customer_id).maybeSingle()) as Record<string, any> | null
  const assignments = (must(await db.from("job_order_assignments").select("*").eq("job_id", jobId).order("created_at", { ascending: true })) || []) as Assignment[]
  const visitRows = (must(await db.from("job_order_visits").select("*").eq("job_id", jobId).order("visit_date", { ascending: true })) || []) as Visit[]
  const workers = (must(await db.from("job_order_visit_workers").select("*").in("visit_id", visitRows.map((v) => v.id))) || []) as { visit_id: number; employee_id: number }[]
  const parts = (must(await db.from("job_order_parts").select("*").eq("job_id", jobId).order("id", { ascending: true })) || []) as JobPart[]
  const events = (must(await db.from("job_order_events").select("*").eq("job_id", jobId).order("created_at", { ascending: false }).order("id", { ascending: false })) || []) as JobEvent[]
  const visits = visitRows.map((v) => ({
    ...v,
    workers: workers.filter((w) => w.visit_id === v.id).map((w) => Number(w.employee_id)),
    parts: parts.filter((p) => p.visit_id === v.id),
    slip_photo_id: v.draft_id ?? null,
  }))
  return { job, site, customer, assignments, visits, events, timeline: buildTimeline(job, [...events].reverse()) }
}
