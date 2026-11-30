// Who may reach the job-orders feature (phase A1). The feature stays dark until the owner switches it on.
import { authMode } from "../auth/decide"

const MISSING_TABLE_CODES = ["42P01", "PGRST205"]
const isMissingTable = (error: any) =>
  MISSING_TABLE_CODES.includes(String(error?.code ?? "")) || /does not exist|could not find the table/i.test(String(error?.message ?? ""))

/**
 * Are the job-orders tables there (scripts/sql/2026-11-29-job-orders-a1.sql applied)? Probes job_orders with
 * `select id limit 1`. "missing" for a missing-relation error; "error" for any other failure (never treated as ready).
 */
export async function jobOrdersTables(db: any): Promise<"ready" | "missing" | "error"> {
  try {
    const { error } = await db.from("job_orders").select("id").limit(1)
    if (!error) return "ready"
    return isMissingTable(error) ? "missing" : "error"
  } catch {
    return "error"
  }
}

/** The answer when the switch is turned on before the tables exist (shown by the switch in English and Arabic). */
export const TABLES_MISSING_MESSAGE = {
  error: "Job orders cannot be switched on yet: the job orders tables are not in the database. Apply the job orders SQL first.",
  errorAr: "لا يمكن تشغيل أوامر الشغل بعد: جداول أوامر الشغل غير موجودة في قاعدة البيانات. يجب تطبيق ملف SQL الخاص بأوامر الشغل أولًا.",
}

/**
 * True only when company_settings.job_orders_live is exactly "true" and the job_orders table exists. Any read error
 * counts as "not live". The table is probed only when the switch says on, so the dark path stays one query.
 */
export async function isJobOrdersLive(db: any): Promise<boolean> {
  try {
    const { data, error } = await db.from("company_settings").select("setting_value").eq("setting_key", "job_orders_live").maybeSingle()
    if (error) return false
    if (data?.setting_value !== "true") return false
    return (await jobOrdersTables(db)) === "ready"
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
 * pass; other roles get 403. No roles at all passes only while logins are switched off (AUTH_MODE "off") and the switch
 * is on; with logins on (or in test mode) a request without roles is refused with 403.
 */
export async function jobOrdersAccess(db: any, roles: readonly string[]): Promise<200 | 403 | 404> {
  if (roles.some((r) => TOP.includes(r))) return 200
  if (!(await isJobOrdersLive(db))) return 404
  if (roles.length === 0) return authMode() === "off" ? 200 : 403
  if (roles.some((r) => JOB_ROLES.includes(r))) return 200
  return 403
}
