// A bonus for everyone (owner 2026-12-30: "add bonuses for all employees from one place"): one amount or one share of
// the salary, with one reason, for every worker of a salary month except those the CEO unticks. Kept in
// attendance_settings under team_bonus:YYYY-MM; it shows as its own line, next to the perfect-attendance bonus, and
// leaves each person's own CEO adjustment alone. An approved month keeps its frozen lines.

export const TEAM_BONUS_KEY = "team_bonus:"
export const TEAM_BONUS_LIMITS = { amount: 1_000_000, share: 300, reason: 200, skip: 500 } as const

export interface TeamBonus {
  kind: "amount" | "share" // a fixed amount in EGP, or a percent of the month's wage (basic + allowances)
  value: number
  reason: string
  skip: number[] // employee ids left out
}

/** What is stored, or null when nothing (or nothing valid) is. */
export function parseTeamBonus(text: string | null): TeamBonus | null {
  if (!text) return null
  try {
    const v = JSON.parse(text)
    const kind: TeamBonus["kind"] | null = v?.kind === "amount" || v?.kind === "share" ? v.kind : null
    const value = Number(v?.value)
    if (!kind || !Number.isFinite(value) || value <= 0 || value > TEAM_BONUS_LIMITS[kind]) return null
    const skip = Array.isArray(v.skip) ? v.skip.map(Number).filter((n: number) => Number.isInteger(n) && n > 0) : []
    return { kind, value, reason: String(v.reason ?? "").slice(0, TEAM_BONUS_LIMITS.reason), skip }
  } catch {
    return null
  }
}

/** The CEO's request, checked: the bonus to store, null to remove it, or the field that is wrong. */
export function checkTeamBonus(body: any): { ok: true; bonus: TeamBonus | null } | { ok: false; error: string } {
  const kind = body?.kind
  if (kind !== "amount" && kind !== "share") return { ok: false, error: "kind" }
  const value = Number(body?.value ?? 0)
  if (!Number.isFinite(value) || value < 0 || value > TEAM_BONUS_LIMITS[kind as TeamBonus["kind"]]) return { ok: false, error: "value" }
  if (value === 0) return { ok: true, bonus: null }
  const reason = String(body?.reason ?? "").trim().slice(0, TEAM_BONUS_LIMITS.reason)
  if (!reason) return { ok: false, error: "reason" }
  const raw = Array.isArray(body?.skip) ? body.skip : []
  if (raw.length > TEAM_BONUS_LIMITS.skip) return { ok: false, error: "skip" }
  const skip = Array.from(new Set<number>(raw.map(Number))).filter((n) => Number.isInteger(n) && n > 0).sort((a, b) => a - b)
  if (skip.length !== new Set(raw.map(String)).size) return { ok: false, error: "skip" }
  return { ok: true, bonus: { kind, value: Math.round(value * 100) / 100, reason, skip } }
}

/** This worker's share of it, or null when they are left out (or there is none). */
export function teamBonusFor(bonus: TeamBonus | null, employeeId: number): Omit<TeamBonus, "skip"> | null {
  if (!bonus || bonus.skip.includes(employeeId)) return null
  return { kind: bonus.kind, value: bonus.value, reason: bonus.reason }
}
