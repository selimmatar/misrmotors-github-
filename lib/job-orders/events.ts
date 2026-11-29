// Event log for a job order. Logging must never break the action it records, so failures are only reported.
export async function logEvent(
  db: any,
  e: { jobId: number; actor: { id: string | null; name: string }; action: string; details?: object },
): Promise<void> {
  try {
    const { error } = await db.from("job_order_events").insert({
      job_id: e.jobId,
      actor: e.actor.id,
      actor_name: e.actor.name,
      action: e.action,
      details: e.details ?? null,
    })
    if (error) console.error("job_order_events insert failed:", error.message || error)
  } catch (err) {
    console.error("job_order_events insert failed:", err)
  }
}
