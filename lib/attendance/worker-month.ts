// The worker's own month so far, for their check-in page (owner 2026-12-23): counts only, never money.
// Only finished days count, the same as the CEO's screen: today counts once the worker has left.
import { employeePeriod, loadPeriodEnds } from "./board"
import { RULES } from "./rules"
import { cairoParts, periodOfDay } from "./time"

export interface WorkerMonth {
  from: string
  to: string
  late: number // late or left early
  absent: number
  missing: number // missing scans
  warningsLeft: number
  makeUpsLeft: number
}

export async function workerMonth(db: any, employeeId: number, now: Date): Promise<WorkerMonth | null> {
  const p = await employeePeriod(db, employeeId, periodOfDay(cairoParts(now).day, await loadPeriodEnds(db)), now)
  if (!p) return null
  const s = p.summary
  return {
    from: p.from,
    to: p.to,
    late: s.late,
    absent: s.absent,
    missing: s.missing,
    warningsLeft: Math.max(0, RULES.warningsPerMonth - s.warnings),
    makeUpsLeft: Math.max(0, RULES.makeUpsPerMonth - s.makeUps),
  }
}
