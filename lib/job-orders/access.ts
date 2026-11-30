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

const TOP: string[] = ["ceo", "admin"]
const JOB_ROLES: string[] = ["ceo", "admin", "maintenance"]

/** The caller's roles, from x-mm-roles (set only by middleware.ts; a copy sent by the browser is removed there). */
export function requestRoles(request: Request): string[] {
  return (request.headers.get("x-mm-roles") || "")
    .split(",")
    .map((r) => r.trim())
    .filter(Boolean)
}

/**
 * The answer for one job-orders request: 200 (go on), 404 (the feature is dark for this person) or 403 (live, but not their screen).
 * While the switch is off only CEO/admin get through, everyone else sees "not found". When live, CEO, admin and maintenance
 * pass; other roles get 403. No roles at all (logins switched off) counts as live-open only once the switch is on.
 */
export async function jobOrdersAccess(db: any, roles: readonly string[]): Promise<200 | 403 | 404> {
  if (roles.some((r) => TOP.includes(r))) return 200
  if (!(await isJobOrdersLive(db))) return 404
  if (roles.length === 0 || roles.some((r) => JOB_ROLES.includes(r))) return 200
  return 403
}
