// Who may reach the job-orders feature (phase A1). The feature stays dark until the owner switches it on.

/** True only when company_settings.job_orders_live is exactly "true". Any read error counts as "not live". */
export async function isJobOrdersLive(db: any): Promise<boolean> {
  try {
    const { data, error } = await db.from("company_settings").select("setting_value").eq("setting_key", "job_orders_live").maybeSingle()
    if (error) return false
    return data?.setting_value === "true"
  } catch {
    return false
  }
}
