// Who may reach the إذن صرف (worker cash advance) screens (job orders A2b). Same switch as the rest of job orders:
// CEO / admin always; the accountant when job orders are live; the maintenance manager when live, to read only.
import { NextResponse } from "next/server"
import { authMode } from "../auth/decide"
import { isJobOrdersLive, requestRoles } from "./access"
import { jobActor } from "./route-helpers"
import type { Actor } from "./actions"

const TOP = ["ceo", "admin"]

/** 200 (go on), 404 (dark for this person) or 403 (live, but not theirs). Mirrors jobOrdersAccess. */
export async function advancesStatus(db: any, roles: readonly string[], mode: "read" | "write"): Promise<200 | 403 | 404> {
  if (roles.some((r) => TOP.includes(r))) return 200
  if (!(await isJobOrdersLive(db))) return 404
  if (roles.length === 0) return authMode() === "off" ? 200 : 403
  if (roles.includes("accountant")) return 200
  if (mode === "read" && roles.includes("maintenance")) return 200
  return 403
}

/** Every advances handler starts with this: the acting person, or the 404 / 403 answer to send back. */
export async function advancesAccess(request: Request, db: any, mode: "read" | "write"): Promise<{ ok: true; actor: Actor } | Response> {
  const status = await advancesStatus(db, requestRoles(request), mode)
  if (status === 200) return { ok: true, actor: jobActor(request) }
  if (status === 404) return NextResponse.json({ error: "Not found.", errorAr: "غير موجود." }, { status: 404 })
  return NextResponse.json({ error: "You don't have permission for this.", errorAr: "ليس لديك صلاحية لهذا الإجراء." }, { status: 403 })
}
