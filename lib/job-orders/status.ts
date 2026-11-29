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

const ASSIGNABLE: JobStatus[] = ["open", "assigned", "visited", "waiting_parts"]

export function canAssign(status: JobStatus): boolean {
  return ASSIGNABLE.includes(status)
}
