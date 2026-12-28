// What the Performance tab draws (spec 2026-12-27), worked out from the performance payload. Pure, so the tests can
// check it (lib/__tests__/attendance-performance.test.ts).
import type { MonthScore } from "../../lib/attendance/performance"
import type { PerformanceBoard } from "../../lib/attendance/performance-board"
import { weekday } from "../../lib/attendance/time"

export type PerformancePayload = PerformanceBoard
type Scored = { employeeId: number; name: string; history: { month: string; score: MonthScore | null }[] }

/** The ring's stroke-dasharray for a score out of 100 (an empty ring without a score). */
export const ringDash = (score: number | null, circumference: number) =>
  score === null ? `0 ${circumference}` : `${((Math.max(0, Math.min(100, score)) / 100) * circumference).toFixed(1)} ${circumference}`

/** A line through the values, left to right; a month with no data (null) breaks it. */
export function sparkPath(values: (number | null)[], w: number, h: number, min?: number, max?: number): string {
  const known = values.filter((v): v is number => v !== null)
  if (!known.length) return ""
  const lo = min ?? Math.min(...known)
  const hi = max ?? Math.max(...known)
  const step = values.length > 1 ? w / (values.length - 1) : 0
  const out: string[] = []
  let pen = false
  values.forEach((v, i) => {
    if (v === null) return void (pen = false)
    const y = hi === lo ? h / 2 : h - ((v - lo) / (hi - lo)) * h
    out.push(`${pen ? "L" : "M"}${(i * step).toFixed(1)} ${y.toFixed(1)}`)
    pen = true
  })
  return out.join(" ")
}

/** A month calendar, Saturday first: empty cells (null) before the first day. */
export function calendarCells<T extends { day: string }>(days: T[]): (T | null)[] {
  if (!days.length) return []
  return [...Array.from({ length: (weekday(days[0].day) + 1) % 7 }, () => null), ...days]
}

/** The team's average score of month `i` (people without a score that month left out); null when nobody has one. */
export function teamAverage(people: Scored[], i: number): number | null {
  const s = people.flatMap((p) => (p.history[i]?.score ? [p.history[i].score!.score] : []))
  return s.length ? Math.round(s.reduce((a, b) => a + b, 0) / s.length) : null
}

/** Highest score first; people without a score that month last, then by name. */
export function ranking<T extends Scored>(people: T[], i: number): T[] {
  const v = (p: T) => p.history[i]?.score?.score ?? -1
  return [...people].sort((a, b) => v(b) - v(a) || a.name.localeCompare(b.name))
}

/** Days attended out of the days expected (excused days left out), as a whole percent. */
export const attendancePct = (s: MonthScore | null): number | null => {
  if (!s) return null
  const expected = s.counted - s.excused
  return expected > 0 ? Math.round((Math.min(s.attended, expected) / expected) * 100) : 100
}

/** The whole team's month `i`: lateness, overtime and absences added up, attendance averaged. */
export function monthTotals(people: Scored[], i: number) {
  const scores = people.flatMap((p) => (p.history[i]?.score ? [p.history[i].score!] : []))
  const pct = scores.map((s) => attendancePct(s)!).filter((v) => v !== null)
  return {
    lateMinutes: scores.reduce((a, s) => a + s.lateMinutes + s.earlyMinutes, 0),
    extraMinutes: scores.reduce((a, s) => a + s.extraMinutes, 0),
    absent: scores.reduce((a, s) => a + s.absent, 0),
    attendancePct: pct.length ? Math.round(pct.reduce((a, b) => a + b, 0) / pct.length) : null,
    people: scores.length,
  }
}

type WithMoney = Scored & { money?: { rows: { key: string; amount: number }[] } | null }

/**
 * Who did overtime in month `i`, most first, with the share of the biggest (for the bar). `pay` is the overtime
 * line of the salary draft, or null for someone with no salary in HR (shown as "—", never as 0). With `only`, just
 * that worker. Empty when nobody did any.
 */
export function overtimeList(people: WithMoney[], i: number, only: number | null) {
  const rows = people
    .filter((p) => (only === null || p.employeeId === only) && (p.history[i]?.score?.extraMinutes ?? 0) > 0)
    .map((p) => ({
      employeeId: p.employeeId,
      name: p.name,
      minutes: p.history[i]!.score!.extraMinutes,
      pay: p.money ? (p.money.rows.find((r) => r.key === "overtime")?.amount ?? 0) : null,
    }))
    .sort((a, b) => b.minutes - a.minutes || a.name.localeCompare(b.name))
  const top = rows[0]?.minutes ?? 1
  return rows.map((r) => ({ ...r, pct: Math.round((r.minutes / top) * 100) }))
}

/** For the partial-month note: the working days counted so far of the month's working days (the most among the
 *  people given); null when the month is complete or has no score. */
export function countedSoFar(people: Scored[], i: number): { counted: number; workdays: number } | null {
  const partial = people.flatMap((p) => (p.history[i]?.score?.partial ? [p.history[i].score!] : []))
  if (!partial.length) return null
  return { counted: Math.max(...partial.map((s) => s.counted)), workdays: Math.max(...partial.map((s) => s.workdays)) }
}

const MONTHS_EN = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]
const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
/** "2026-12" → "Dec" / "ديسمبر" (a salary month is named after the month it ends in). */
export const monthShort = (month: string, lang: "en" | "ar") => (lang === "ar" ? MONTHS_AR : MONTHS_EN)[Number(month.slice(5, 7)) - 1] ?? month

/** A day's colour on the heatmap and calendar, and its words; the same meanings as the printed paper. */
export function dayLook(status: string, extraMinutes: number): { bg: string; en: string; ar: string } {
  const ot = extraMinutes > 0
  switch (status) {
    case "on_time":
      return ot ? { bg: "#9dc8f7", en: "On time + overtime", ar: "في الموعد + عمل إضافي" } : { bg: "#dbe9fb", en: "On time", ar: "في الموعد" }
    case "late":
      return { bg: "#fde2a1", en: "Late", ar: "تأخير" }
    case "absent":
      return { bg: "#f3c1c1", en: "Absent", ar: "غياب" }
    case "leave":
      return { bg: "#e3e7ec", en: "Leave", ar: "إجازة" }
    case "sick":
      return { bg: "#e3e7ec", en: "Sick leave", ar: "إجازة مرضية" }
    case "excused":
      return { bg: "#e3e7ec", en: "Excused", ar: "غياب بعذر" }
    case "missing_in":
    case "missing_out":
      return { bg: "#ffffff", en: "Missing scan", ar: "بصمة ناقصة" }
    case "off":
    case "holiday":
      return ot ? { bg: "#9dc8f7", en: "Day off + overtime", ar: "عطلة + عمل إضافي" } : { bg: "#f4f5f7", en: "Day off", ar: "عطلة" }
    case "not_counted":
      return { bg: "transparent", en: "Not counted", ar: "غير محتسب" }
    default:
      return { bg: "transparent", en: "Not yet", ar: "لم يأتِ بعد" }
  }
}
