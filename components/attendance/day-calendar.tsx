"use client"

// A calendar to pick days with clicks (owner 2026-12-29: off days are picked on a calendar and saved together):
// official holidays in Setup, and a worker's leave / notes in "Fix a day". Saturday first, as the paper calendar.
import { calendarCells } from "./performance-view"

const HEAD: Record<"en" | "ar", string[]> = {
  en: ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"],
  ar: ["سبت", "أحد", "إثنين", "ثلاثاء", "أربعاء", "خميس", "جمعة"],
}

/** Every day from `from` to `to` (YYYY-MM-DD), in order. */
export function daysFromTo(from: string, to: string): string[] {
  const out: string[] = []
  for (let t = Date.parse(`${from}T00:00:00Z`); t <= Date.parse(`${to}T00:00:00Z`); t += 86_400_000) out.push(new Date(t).toISOString().slice(0, 10))
  return out
}

/** The days of a calendar month "YYYY-MM". */
export function monthDays(month: string): string[] {
  const [y, m] = month.split("-").map(Number)
  return daysFromTo(`${month}-01`, new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10))
}

/** "YYYY-MM" moved by `by` months. */
export function shiftMonth(month: string, by: number): string {
  const [y, m] = month.split("-").map(Number)
  const i = y * 12 + (m - 1) + by
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
}

/** "2026-12" → "December 2026" / "ديسمبر ٢٠٢٦". */
export const monthTitle = (month: string, lang: "en" | "ar") =>
  new Date(`${month}-01T12:00:00Z`).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { month: "long", year: "numeric", timeZone: "UTC" })

/** Picked days and the days already taken (with what they are: shown on hover, cannot be picked again). */
export function DayCalendar({
  days,
  picked,
  onToggle,
  taken,
  lang,
}: {
  days: string[]
  picked: Set<string>
  onToggle: (day: string) => void
  taken?: Map<string, string>
  lang: "en" | "ar"
}) {
  const cells = calendarCells(days.map((day) => ({ day })))
  return (
    <div className="inline-block rounded-md border p-2">
      <div className="grid grid-cols-7 gap-1 text-center text-xs text-muted-foreground">
        {HEAD[lang].map((h) => (
          <div key={h}>{h}</div>
        ))}
      </div>
      <div className="mt-1 grid grid-cols-7 gap-1">
        {cells.map((c, i) => {
          if (!c) return <div key={`e${i}`} />
          const d = Number(c.day.slice(8))
          const on = picked.has(c.day)
          const was = taken?.get(c.day)
          const friday = new Date(`${c.day}T12:00:00Z`).getUTCDay() === 5
          return (
            <button
              key={c.day}
              type="button"
              aria-pressed={on}
              disabled={!!was}
              title={was || undefined}
              aria-label={`${c.day}${was ? ` — ${was}` : ""}`}
              onClick={() => onToggle(c.day)}
              className={`h-10 min-w-10 rounded-md border px-1 text-sm tabular-nums transition-colors ${
                on
                  ? "border-primary bg-primary font-bold text-primary-foreground"
                  : was
                    ? "cursor-not-allowed border-amber-300 bg-amber-100 text-amber-900 dark:border-amber-800 dark:bg-amber-950 dark:text-amber-200"
                    : `hover:bg-accent ${friday ? "text-muted-foreground" : ""}`
              }`}
            >
              {d === 1 && days[0] !== c.day ? `${d}/${Number(c.day.slice(5, 7))}` : d}
            </button>
          )
        })}
      </div>
    </div>
  )
}
