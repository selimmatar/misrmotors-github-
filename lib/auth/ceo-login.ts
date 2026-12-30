// CEO-only money screens (compensation, salary payments): is this login the CEO? The users row is found by the login's
// auth id (the table has no "id" column) and the CEO is in its roles list; the old single "role" column is still read
// for older rows. A missing or switched-off account is not the CEO.
export async function isCeoLogin(db: any, authUserId: string): Promise<boolean> {
  if (!authUserId) return false
  const { data, error } = await db.from("users").select("role, roles, is_active").eq("auth_user_id", authUserId).maybeSingle()
  if (error || !data || data.is_active === false) return false
  const roles: unknown[] = Array.isArray(data.roles) ? data.roles : []
  return roles.includes("ceo") || data.role === "ceo"
}
