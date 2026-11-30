// The three numbers on the maintenance dashboard.
import { needsAttention } from "./actions"
import { cairoToday } from "../eta/go-live"

const UNFINISHED = ["open", "assigned", "visited", "waiting_parts", "waiting_customer", "getting_parts", "quote_refused"]

/**
 * todayOpen: jobs not yet fixed, closed or cancelled that someone is booked to visit today (Cairo date).
 * slipsToCheck: slips waiting for the manager's check. late: jobs that need follow-up (nobody assigned within the hour,
 * or an assignment was declined), the same list as the "needs follow-up" tab.
 */
/** Ids of the unfinished jobs somebody is booked to visit today (Cairo date). */
export async function todayOpenJobIds(db: any, now: Date): Promise<number[]> {
  const a = await db.from("job_order_assignments").select("job_id").eq("visit_date", cairoToday(now))
  if (a.error) throw new Error(a.error.message || "database error")
  const jobIds = [...new Set(((a.data || []) as { job_id: number }[]).map((r) => Number(r.job_id)))]
  if (jobIds.length === 0) return []
  const j = await db.from("job_orders").select("id, status").in("id", jobIds)
  if (j.error) throw new Error(j.error.message || "database error")
  return ((j.data || []) as { id: number; status: string }[]).filter((x) => UNFINISHED.includes(x.status)).map((x) => Number(x.id))
}

/** The given job ids less the closed and cancelled ones: a count to check on a closed job stays in the attention list
 * (a stock problem) but does not make the job late. */
async function openJobIds(db: any, ids: number[]): Promise<number[]> {
  const unique = [...new Set(ids)]
  if (unique.length === 0) return []
  const j = await db.from("job_orders").select("id, status").in("id", unique)
  if (j.error) throw new Error(j.error.message || "database error")
  return ((j.data || []) as { id: number; status: string }[]).filter((x) => x.status !== "closed" && x.status !== "cancelled").map((x) => Number(x.id))
}

export async function jobSummary(db: any, now: Date): Promise<{ todayOpen: number; slipsToCheck: number; late: number }> {
  const todayOpen = (await todayOpenJobIds(db, now)).length
  const att = await needsAttention(db, now)
  const lateIds = new Set<number>([
    ...att.unassigned.map((j) => Number(j.id)),
    ...att.declined.map((d) => Number(d.job_id)),
    ...att.quotesNoAnswer.map((q) => q.jobId),
    ...(await openJobIds(db, att.stockCountToCheck.map((c) => c.jobId))),
  ])
  return { todayOpen, slipsToCheck: att.slipsToCheck, late: lateIds.size }
}
