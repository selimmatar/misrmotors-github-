// The three numbers on the maintenance dashboard.
import { needsAttention } from "./actions"
import { cairoToday } from "../eta/go-live"

const UNFINISHED = ["open", "assigned", "visited", "waiting_parts"]

/**
 * todayOpen: jobs not yet fixed, closed or cancelled that someone is booked to visit today (Cairo date).
 * slipsToCheck: slips waiting for the manager's check. late: jobs that need follow-up (nobody assigned within the hour,
 * or an assignment was declined), the same list as the "needs follow-up" tab.
 */
export async function jobSummary(db: any, now: Date): Promise<{ todayOpen: number; slipsToCheck: number; late: number }> {
  const today = cairoToday(now)
  const a = await db.from("job_order_assignments").select("job_id").eq("visit_date", today)
  if (a.error) throw new Error(a.error.message || "database error")
  const jobIds = [...new Set(((a.data || []) as { job_id: number }[]).map((r) => Number(r.job_id)))]
  let todayOpen = 0
  if (jobIds.length > 0) {
    const j = await db.from("job_orders").select("id, status").in("id", jobIds)
    if (j.error) throw new Error(j.error.message || "database error")
    todayOpen = ((j.data || []) as { status: string }[]).filter((x) => UNFINISHED.includes(x.status)).length
  }
  const att = await needsAttention(db, now)
  const lateIds = new Set<number>([...att.unassigned.map((j) => Number(j.id)), ...att.declined.map((d) => Number(d.job_id))])
  return { todayOpen, slipsToCheck: att.slipsToCheck, late: lateIds.size }
}
