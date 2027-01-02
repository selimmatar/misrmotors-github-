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
