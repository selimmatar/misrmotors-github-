// A bonus for everyone (owner 2026-12-30: "add bonuses for all employees from one place"): one amount or one share of
// the salary, with one reason, for every worker of a salary month except those the CEO unticks, and a different
// amount (or share) for anyone the CEO names (owner 2026-12-30: "all get 5k, except Atef 6k and Magdy 4k"). Kept in
// attendance_settings under team_bonus:YYYY-MM; it shows as its own line, next to the perfect-attendance bonus, and
// leaves each person's own CEO adjustment alone. An approved month keeps its frozen lines.

export const TEAM_BONUS_KEY = "team_bonus:"
export const TEAM_BONUS_LIMITS = { amount: 1_000_000, share: 300, reason: 200, skip: 500 } as const

export interface TeamBonus {
  kind: "amount" | "share" // a fixed amount in EGP, or a percent of the month's wage (basic + allowances)
  value: number
  reason: string
  skip: number[] // employee ids left out
  amounts: Record<string, number> // employee id → their own amount (EGP) or share (%), instead of `value`
}

const isId = (n: number) => Number.isInteger(n) && n > 0
const r2 = (n: number) => Math.round(n * 100) / 100

/** Per-person amounts: positive ids to values above 0 and within the limit; null when any entry is wrong. */
function cleanAmounts(raw: unknown, kind: TeamBonus["kind"]): Record<string, number> | null {
  if (raw === undefined || raw === null) return {}
  if (typeof raw !== "object" || Array.isArray(raw)) return null
  const entries = Object.entries(raw as Record<string, unknown>)
  if (entries.length > TEAM_BONUS_LIMITS.skip) return null
  const out: Record<string, number> = {}
  for (const [k, v] of entries) {
    const id = Number(k)
    const n = Number(v)
    if (!isId(id) || v === "" || v === null || !Number.isFinite(n) || n <= 0 || n > TEAM_BONUS_LIMITS[kind]) return null
    out[String(id)] = r2(n)
  }
  return out
}

/** What is stored, or null when nothing (or nothing valid) is. */
export function parseTeamBonus(text: string | null): TeamBonus | null {
  if (!text) return null
  try {
    const v = JSON.parse(text)
    const kind: TeamBonus["kind"] | null = v?.kind === "amount" || v?.kind === "share" ? v.kind : null
    const value = Number(v?.value)
    if (!kind || !Number.isFinite(value) || value <= 0 || value > TEAM_BONUS_LIMITS[kind]) return null
    const skip = Array.isArray(v.skip) ? v.skip.map(Number).filter(isId) : []
    const amounts = cleanAmounts(v.amounts, kind)
    if (!amounts) return null
    return { kind, value, reason: String(v.reason ?? "").slice(0, TEAM_BONUS_LIMITS.reason), skip, amounts }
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
  const skip = Array.from(new Set<number>(raw.map(Number))).filter(isId).sort((a, b) => a - b)
  if (skip.length !== new Set(raw.map(String)).size) return { ok: false, error: "skip" }
  const amounts = cleanAmounts(body?.amounts, kind)
  if (!amounts) return { ok: false, error: "amounts" }
  return { ok: true, bonus: { kind, value: r2(value), reason, skip, amounts } }
}

/** This worker's share of it (their own amount when one is set), or null when they are left out (or there is none). */
export function teamBonusFor(bonus: TeamBonus | null, employeeId: number): { kind: TeamBonus["kind"]; value: number; reason: string } | null {
  if (!bonus || bonus.skip.includes(employeeId)) return null
  return { kind: bonus.kind, value: bonus.amounts[String(employeeId)] ?? bonus.value, reason: bonus.reason }
}
