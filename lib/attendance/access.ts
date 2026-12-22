// Attendance is for the CEO and admin only; the accountant sees nothing of it (owner, 2026-12-22). middleware.ts
// already refuses /api/hr for everyone else when logins are on; this is the same check inside the route.
import { authMode } from "../auth/decide"
import { requestRoles } from "../job-orders/access"

export function attendanceAllowed(request: Request): boolean {
  const roles = requestRoles(request)
  if (roles.includes("ceo") || roles.includes("admin")) return true
  return roles.length === 0 && authMode() === "off"
}

/** Approving or reopening a salary month, and the bonus amount: the CEO only (spec §5.5 "CEO approves"). */
export function attendanceCeo(request: Request): boolean {
  const roles = requestRoles(request)
  if (roles.includes("ceo")) return true
  return roles.length === 0 && authMode() === "off"
}
