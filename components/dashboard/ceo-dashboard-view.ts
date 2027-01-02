// Pure helpers for the CEO Dashboard's hand-drawn charts (components/dashboard/ceo-dashboard.tsx). No React here,
// so lib/__tests__/ceo-dashboard.test.ts can check the numbers and shapes directly.

/** a round top for an axis: 1, 2, 2.5 or 5 × 10^n, at least the value */
export function niceMax(value: number): number {
  if (!(value > 0)) return 1
  const p = 10 ** Math.floor(Math.log10(value))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= value) return m * p
  return 10 * p
}

/** evenly spaced axis lines from 0 to max (max included) */
export function ticks(max: number, count = 4): number[] {
  return Array.from({ length: count + 1 }, (_, i) => (max / count) * i)
}

/** short money for axes and bar labels: 950 · 12.5K · 1.2M (one decimal, none when whole) */
export function shortMoney(value: number): string {
  const v = Math.abs(value)
  const sign = value < 0 ? "-" : ""
  const one = (n: number) => (Math.round(n * 10) / 10).toLocaleString("en-US", { maximumFractionDigits: 1 })
  if (v >= 1_000_000) return `${sign}${one(v / 1_000_000)}M`
  if (v >= 1_000) return `${sign}${one(v / 1_000)}K`
  return `${sign}${Math.round(v).toLocaleString("en-US")}`
}

/** whole money for tiles and tables: 845,300 */
export function wholeMoney(value: number): string {
  return Math.round(value).toLocaleString("en-US")
}

/** change in %, one decimal; null when there is nothing to compare with */
export function change(now: number, before: number | null): number | null {
  if (before == null || !(before > 0)) return null
  return Math.round(((now - before) / before) * 1000) / 10
}

/** the margin on the sales whose cost is known (sales with an unknown cost are left out, never counted as profit) */
export function knownMargin(profit: number, sales: number, unknownSales: number): number {
  return share(profit, Math.max(0, sales - unknownSales))
}

/** part of a whole in %, one decimal; 0 when the whole is 0 */
export function share(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 1000) / 10 : 0
}

/** stacked bars: for each bucket, one segment per series from the baseline up, in chart units (0 = baseline, h = top).
 *  A 2px surface gap separates segments; a segment too thin to show its gap is drawn without one. */
export function stackSegments(series: number[][], max: number, h: number, gap = 2): { y: number; height: number; value: number }[][] {
  const buckets = Math.max(0, ...series.map((s) => s.length))
  return Array.from({ length: buckets }, (_, b) => {
    let top = h
    return series.map((s) => {
      const value = Math.max(0, s[b] || 0)
      const full = max > 0 ? (value / max) * h : 0
      const height = full > gap * 2 ? full - gap : full
      const seg = { y: top - full + (full > gap * 2 ? gap : 0), height, value }
      top -= full
      return seg
    })
  })
}

/** bar x positions for n buckets across width w, each slot holding `per` bars side by side */
export function barSlots(n: number, w: number, per = 1, fill = 0.62, maxBar = 56): { x: number; width: number; center: number }[][] {
  if (n <= 0) return []
  const slot = w / n
  // a period with one or two weeks still draws normal bars, not one wide block
  const group = Math.min(slot * fill, per * maxBar + (per - 1) * 2)
  const width = Math.max(2, (group - (per - 1) * 2) / per)
  return Array.from({ length: n }, (_, i) => {
    const start = i * slot + (slot - group) / 2
    return Array.from({ length: per }, (_, j) => ({ x: start + j * (width + 2), width, center: i * slot + slot / 2 }))
  })
}

/** a small line for a tile: an SVG path through the values, 0..w by 0..h (top = biggest) */
export function sparkPath(values: number[], w: number, h: number): string {
  if (values.length === 0) return ""
  const max = Math.max(...values, 0)
  const min = Math.min(...values, 0)
  const span = max - min || 1
  const step = values.length > 1 ? w / (values.length - 1) : 0
  return values
    .map((v, i) => `${i ? "L" : "M"}${Math.round(i * step * 10) / 10} ${Math.round((h - ((v - min) / span) * h) * 10) / 10}`)
    .join(" ")
}

/** the chain's steps with each step's % of the step before (the first is 100) */
export function chainSteps(chain: { quotations: number; won: number; delivered: number; invoiced: number; paid: number }) {
  const keys = ["quotations", "won", "delivered", "invoiced", "paid"] as const
  return keys.map((key, i) => ({
    key,
    count: chain[key],
    ofFirst: share(chain[key], chain.quotations),
    ofBefore: i === 0 ? 100 : share(chain[key], chain[keys[i - 1]]),
  }))
}

/** a bucket's axis label: "2 Dec" for a week, "Dec" for a month (Arabic month names in Arabic; the time charts
 *  read left to right in both languages, like the HR graphs) */
export function bucketLabel(bucket: { from: string; kind: "week" | "month" }, lang: "en" | "ar"): string {
  const d = new Date(`${bucket.from}T00:00:00Z`)
  const month = d.toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "short", timeZone: "UTC" })
  return bucket.kind === "month" ? month : `${d.getUTCDate()} ${month}`
}

/** running total: each value plus all before it */
export function cumulative(values: number[]): number[] {
  let sum = 0
  return values.map((v) => (sum += v || 0))
}

/** a smooth line through the points that never overshoots them (monotone cubic, Fritsch–Carlson): a running total
 *  never seems to dip, and a flat stretch stays flat */
export function monotonePath(pts: [number, number][]): string {
  const n = pts.length
  if (n === 0) return ""
  const r = (v: number) => Math.round(v * 10) / 10
  if (n === 1) return `M${r(pts[0][0])} ${r(pts[0][1])}`
  const d: number[] = []
  for (let i = 0; i < n - 1; i++) d.push((pts[i + 1][1] - pts[i][1]) / (pts[i + 1][0] - pts[i][0] || 1))
  const m: number[] = pts.map((_, i) => (i === 0 ? d[0] : i === n - 1 ? d[n - 2] : d[i - 1] * d[i] <= 0 ? 0 : (d[i - 1] + d[i]) / 2))
  for (let i = 0; i < n - 1; i++) {
    if (d[i] === 0) {
      m[i] = 0
      m[i + 1] = 0
      continue
    }
    const a = m[i] / d[i]
    const b = m[i + 1] / d[i]
    const s = a * a + b * b
    if (s > 9) {
      const k = 3 / Math.sqrt(s)
      m[i] = k * a * d[i]
      m[i + 1] = k * b * d[i]
    }
  }
  let out = `M${r(pts[0][0])} ${r(pts[0][1])}`
  for (let i = 0; i < n - 1; i++) {
    const h = (pts[i + 1][0] - pts[i][0]) / 3
    out += ` C${r(pts[i][0] + h)} ${r(pts[i][1] + m[i] * h)} ${r(pts[i + 1][0] - h)} ${r(pts[i + 1][1] - m[i + 1] * h)} ${r(pts[i + 1][0])} ${r(pts[i + 1][1])}`
  }
  return out
}

/** a ring chart's arcs (SVG circle strokes): length and start of each part, a small gap between parts, starting at
 *  the top when the circle is turned -90°. An empty part gets no arc. */
export function ringArcs(parts: number[], r: number, gap = 3): { dash: string; offset: number; value: number; share: number }[] {
  const total = parts.reduce((s, v) => s + Math.max(0, v || 0), 0)
  const c = 2 * Math.PI * r
  const shown = parts.filter((v) => v > 0).length
  let start = 0
  return parts.map((raw) => {
    const value = Math.max(0, raw || 0)
    const len = total > 0 ? (value / total) * c : 0
    const visible = shown > 1 ? Math.max(0, len - gap) : len
    const arc = { dash: `${Math.round(visible * 100) / 100} ${Math.round((c - visible) * 100) / 100}`, offset: -Math.round((start + (shown > 1 ? gap / 2 : 0)) * 100) / 100, value, share: share(value, total) }
    start += len
    return arc
  })
}

/** the calendar of days: one column per week, rows Saturday (0) to Friday (6), like the Egyptian week */
export function calendarCells(daily: { date: string; sales: number }[]): { date: string; sales: number; col: number; row: number }[] {
  if (daily.length === 0) return []
  const day = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10)) / 86400000
  const rowOf = (s: string) => (new Date(`${s}T00:00:00Z`).getUTCDay() + 1) % 7 // Saturday → 0
  const first = day(daily[0].date) - rowOf(daily[0].date)
  return daily.map((d) => ({ ...d, row: rowOf(d.date), col: Math.floor((day(d.date) - first) / 7) }))
}

/** a calendar square's shade: 0 = no sale, 1 to 4 = a quarter of the best day each */
export function heatLevel(value: number, max: number): 0 | 1 | 2 | 3 | 4 {
  if (!(value > 0) || !(max > 0)) return 0
  return Math.min(4, Math.max(1, Math.ceil((value / max) * 4))) as 1 | 2 | 3 | 4
}

/** whole days from one date to another (YYYY-MM-DD) */
export function daysBetween(from: string, to: string): number {
  const d = (s: string) => Date.UTC(+s.slice(0, 4), +s.slice(5, 7) - 1, +s.slice(8, 10))
  return Math.round((d(to) - d(from)) / 86400000)
}
