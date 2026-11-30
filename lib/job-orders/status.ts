// Status rules for maintenance job orders.
import type { JobStatus, Visit } from "./types"

/** The job's status once a visit is recorded. A closed or cancelled job never moves. */
export function statusAfterVisit(current: JobStatus, result: Visit["result"]): JobStatus {
  if (current === "closed" || current === "cancelled") return current
  if (result === "fixed") return "fixed"
  if (result === "needs_parts") return "waiting_parts"
  if (result === "another_visit") return "visited"
  return current
}

const ASSIGNABLE: JobStatus[] = ["open", "assigned", "visited", "waiting_parts", "waiting_customer", "getting_parts", "quote_refused"]

export function canAssign(status: JobStatus): boolean {
  return ASSIGNABLE.includes(status)
}

type VisitOrderFields = Pick<Visit, "id" | "visit_date" | "arrived_at" | "result">

/**
 * The visit that decides the job's status: the latest visit date, then the latest arrival time, then the highest
 * visit id (owner, 2026-11-30). A visit without an arrival time counts as the earliest of its day.
 */
export function latestVisit<T extends VisitOrderFields>(visits: readonly T[]): T | null {
  let best: T | null = null
  const key = (v: VisitOrderFields): [string, string, number] => [String(v.visit_date ?? ""), String(v.arrived_at ?? "").slice(0, 5), Number(v.id)]
  for (const v of visits) {
    if (!best) {
      best = v
      continue
    }
    const [d, a, i] = key(v)
    const [bd, ba, bi] = key(best)
    if (d > bd || (d === bd && (a > ba || (a === ba && i > bi)))) best = v
  }
  return best
}
