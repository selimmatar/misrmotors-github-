// Cairo wall-clock time <-> real instants. Egypt has summer time again, so the offset is looked up per instant from
// the Africa/Cairo zone, never fixed at +2.
export const ZONE = "Africa/Cairo"

const parts = new Intl.DateTimeFormat("en-GB", {
  timeZone: ZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
})

/** The Cairo calendar day ("YYYY-MM-DD") and minutes after Cairo midnight of an instant. */
export function cairoParts(at: Date): { day: string; minutes: number; seconds: number } {
  const p: Record<string, string> = {}
  for (const x of parts.formatToParts(at)) p[x.type] = x.value
  return {
    day: `${p.year}-${p.month}-${p.day}`,
    minutes: Number(p.hour) * 60 + Number(p.minute),
    seconds: Number(p.second),
  }
}

/** Offset of Cairo from UTC at an instant, in minutes (120 in winter, 180 in summer). */
function offsetAt(at: Date): number {
  const p = cairoParts(at)
  const [y, m, d] = p.day.split("-").map(Number)
  const asUtc = Date.UTC(y, m - 1, d, 0, p.minutes, p.seconds)
  return Math.round((asUtc - Math.floor(at.getTime() / 1000) * 1000) / 60000)
}

const WALL = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/

/** A Cairo wall-clock "YYYY-MM-DD HH:MM[:SS]" as a real instant, or null when it is not a valid date-time. */
export function cairoWallToDate(wall: string): Date | null {
  const m = WALL.exec(wall.trim())
  if (!m) return null
  const [y, mo, d, h, mi, s] = m.slice(1).map((v) => Number(v ?? 0))
  if (mo < 1 || mo > 12 || d < 1 || d > 31 || h > 23 || mi > 59 || s > 59) return null
  const naive = Date.UTC(y, mo - 1, d, h, mi, s)
  const check = new Date(naive)
  if (check.getUTCDate() !== d || check.getUTCMonth() !== mo - 1) return null
  // two passes settle the offset also on the days summer time starts or ends
  let guess = naive - offsetAt(new Date(naive)) * 60000
  guess = naive - offsetAt(new Date(guess)) * 60000
  return new Date(guess)
}

/** "HH:MM" from minutes after midnight. */
export const hhmm = (minutes: number) => `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`

/** Minutes after midnight from "HH:MM" or "HH:MM:SS"; null when not a time. */
export function minutesOf(time: string | null | undefined): number | null {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(time ?? ""))
  if (!m) return null
  const h = Number(m[1])
  const mi = Number(m[2])
  return h > 23 || mi > 59 ? null : h * 60 + mi
}

/** Every day "YYYY-MM-DD" from `from` to `to` inclusive. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = []
  const end = Date.parse(`${to}T00:00:00Z`)
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= end; t += 86400000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** Day of the week of "YYYY-MM-DD" (0 Sunday … 5 Friday, 6 Saturday). */
export const weekday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay()

/**
 * The day each salary month closes when the CEO moved it ("YYYY-MM" → "YYYY-MM-DD", attendance_settings
 * "period_end:YYYY-MM"). A month not in it closes on its last day; a date outside its own month is ignored.
 */
export type PeriodEnds = Record<string, string>

export const PERIOD_END_KEY = "period_end:"

const MONTH_RE = /^(\d{4})-(\d{2})$/
const addMonths = (y: number, mo: number, by: number) => {
  const i = y * 12 + (mo - 1) + by
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
}
const lastDayOf = (month: string) => {
  const [y, mo] = month.split("-").map(Number)
  return new Date(Date.UTC(y, mo, 0)).toISOString().slice(0, 10)
}
const isDay = (v: unknown): v is string =>
  typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(`${v}T00:00:00Z`)) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v

/** The day a salary month closes: the day the CEO set within that month, else its last day. */
export function periodEnd(month: string, ends: PeriodEnds = {}): string {
  const set = ends[month]
  return isDay(set) && set.startsWith(`${month}-`) ? set : lastDayOf(month)
}

/**
 * The salary period named by its month "YYYY-MM": the day after the month before closed, to the day this month
 * closes (owner, 2026-12-29: from the 1st to the last day of the month, closed early on the day before pay when the
 * CEO sets it; was the 26th → 25th). December 2026 closed on the 28th = 2026-12-01 … 2026-12-28, and January 2027
 * then runs 2026-12-29 … 2027-01-31.
 */
export function salaryPeriod(month: string, ends: PeriodEnds = {}): { from: string; to: string } | null {
  const m = MONTH_RE.exec(month)
  if (!m) return null
  const y = Number(m[1])
  const mo = Number(m[2])
  if (mo < 1 || mo > 12) return null
  const before = periodEnd(addMonths(y, mo, -1), ends)
  const from = new Date(Date.parse(`${before}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10)
  return { from, to: periodEnd(month, ends) }
}

/** The salary month a Cairo day belongs to (December closed on the 28th: "2026-12-29" → "2027-01"). */
export function periodOfDay(day: string, ends: PeriodEnds = {}): string {
  const month = day.slice(0, 7)
  if (day <= periodEnd(month, ends)) return month
  const [y, mo] = month.split("-").map(Number)
  return addMonths(y, mo, 1)
}

/** The closing days the CEO set, from attendance_settings rows {key, value}. */
export function periodEndsOf(rows: { key?: unknown; value?: unknown }[] | null | undefined): PeriodEnds {
  const out: PeriodEnds = {}
  for (const r of rows ?? []) {
    const key = String(r?.key ?? "")
    if (key.startsWith(PERIOD_END_KEY) && MONTH_RE.test(key.slice(PERIOD_END_KEY.length)) && isDay(r?.value)) out[key.slice(PERIOD_END_KEY.length)] = String(r.value)
  }
  return out
}
