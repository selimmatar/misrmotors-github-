"use client"
// Shared pieces of the CEO Dashboard (components/dashboard/ceo-dashboard.tsx): the panel, legends, the table switch,
// the change chip, the time-chart frame (axis, labels, hover box) and the chart colours by role.
import { useEffect, useLayoutEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import { BarChart3, Table2, TrendingDown, TrendingUp } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { cn } from "@/lib/utils"
import type { CeoDashboard } from "@/lib/ceo-dashboard/types"
import { bucketLabel, change, shortMoney, ticks, wholeMoney } from "./ceo-dashboard-view"

export type T = (key: string) => string
export type Lang = "en" | "ar"
/** a share for use inside a sentence: kept left to right, so Arabic shows "28.1%" and not "%28.1" */
export const pct = (v: number) => `\u2066${v}%\u2069`
export const fill = (s: string, values: Record<string, string | number>) => Object.entries(values).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), s)

// chart colours by role (app/globals.css sets them per look; validated for colour-blind readers)
export const COLOR = {
  cost: "var(--dash-1)",
  profit: "var(--dash-2)",
  unknown: "var(--dash-unknown)",
  in: "var(--dash-3)",
  out: "var(--dash-4)",
  notDue: "var(--dash-good)",
  late30: "var(--dash-warn)",
  late60: "var(--dash-serious)",
  lateMore: "var(--dash-critical)",
  good: "var(--dash-good)",
  warn: "var(--dash-warn)",
  serious: "var(--dash-serious)",
  critical: "var(--dash-critical)",
}

export function Panel({ title, note, action, children, className }: { title: string; note?: string; action?: ReactNode; children: ReactNode; className?: string }) {
  return (
    <Card className={cn("min-w-0 gap-4 p-4 md:p-5", className)}>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-base font-semibold">{title}</h2>
          {note && <p className="text-xs text-muted-foreground">{note}</p>}
        </div>
        {action}
      </div>
      {children}
    </Card>
  )
}

export function TableSwitch({ table, onChange, t }: { table: boolean; onChange: (v: boolean) => void; t: T }) {
  return (
    <Button variant="ghost" size="sm" className="shrink-0 gap-1.5 text-xs max-md:min-h-11" onClick={() => onChange(!table)} aria-pressed={table}>
      {table ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
      {table ? t("dash.show-chart") : t("dash.show-table")}
    </Button>
  )
}

export function Legend({ items }: { items: { color: string; label: string; icon?: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground">
      {items.map((i) => (
        <span key={i.label} className="flex items-center gap-1.5">
          <span className="size-2.5 shrink-0 rounded-[3px]" style={{ background: i.color }} aria-hidden="true" />
          {i.icon}
          {i.label}
        </span>
      ))}
    </div>
  )
}

export function Empty({ t }: { t: T }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{t("dash.no-data")}</p>
}

export function Delta({ now, before, t }: { now: number; before: number | null; t: T }) {
  const c = change(now, before)
  if (c == null) return now > 0 ? <span className="text-xs text-muted-foreground">{t("dash.new")}</span> : null
  const up = c >= 0
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-semibold", up ? "text-green-700 dark:text-green-300" : "text-red-700 dark:text-red-300")}>
      {up ? <TrendingUp className="size-3.5" aria-hidden="true" /> : <TrendingDown className="size-3.5" aria-hidden="true" />}
      <span dir="ltr">{`${up ? "+" : ""}${c}%`}</span>
      <span className="font-normal text-muted-foreground">{t("dash.vs-before")}</span>
    </span>
  )
}

// the charts draw at the width they really get (no shrinking), so the text stays readable on a phone
export interface Geo {
  W: number
  H: number
}
export const LEFT = 44
export const BOTTOM = 22
export const TOP = 18
export function useGeo(): [RefObject<HTMLDivElement | null>, Geo] {
  const ref = useRef<HTMLDivElement>(null)
  const [w, setW] = useState(640)
  useEffect(() => {
    const el = ref.current
    if (!el || typeof ResizeObserver === "undefined") return
    const watch = new ResizeObserver(([e]) => setW(Math.max(280, Math.round(e.contentRect.width))))
    watch.observe(el)
    return () => watch.disconnect()
  }, [])
  return [ref, { W: w, H: Math.round(Math.min(240, Math.max(190, w * 0.34))) }]
}

export function Axis({ max, plotW, g }: { max: number; plotW: number; g: Geo }) {
  const { H } = g
  return (
    <g>
      {ticks(max, 4).map((v) => {
        const y = TOP + (H - TOP - BOTTOM) * (1 - v / max)
        return (
          <g key={v}>
            <line x1={LEFT} x2={LEFT + plotW} y1={y} y2={y} stroke="var(--dash-grid)" strokeWidth={1} />
            <text x={LEFT - 6} y={y + 3.5} textAnchor="end" fontSize={12} fill="var(--muted-foreground)">
              {shortMoney(v)}
            </text>
          </g>
        )
      })}
    </g>
  )
}

export function TimeLabels({ data, lang, slots, g }: { data: CeoDashboard; lang: Lang; slots: { center: number }[][]; g: Geo }) {
  const { W, H } = g
  const every = Math.ceil(data.buckets.length / Math.max(3, Math.floor((W - LEFT) / 60)))
  return (
    <g>
      {data.buckets.map((b, i) =>
        i % every === 0 ? (
          <text key={b.from} x={LEFT + slots[i][0].center} y={H - 6} textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">
            {bucketLabel(b, lang)}
          </text>
        ) : null,
      )}
    </g>
  )
}

/** the tooltip over a time chart for the hovered bucket */
export function Tip({ at, n, g, children }: { at: number | null; n: number; g: Geo; children: ReactNode }) {
  const { W } = g
  if (at == null) return null
  const left = ((LEFT + ((W - LEFT) / n) * (at + 0.5)) / W) * 100
  return (
    <div
      className="pointer-events-none absolute top-0 z-10 min-w-40 -translate-x-1/2 rounded-lg border bg-popover px-3 py-2 text-xs text-popover-foreground shadow-md"
      style={{ left: `${Math.min(84, Math.max(16, left))}%` }}
      role="status"
    >
      {children}
    </div>
  )
}

export function TipRow({ color, label, value }: { color?: string; label: string; value: number }) {
  return (
    <div className="flex items-center justify-between gap-4">
      <span className="flex items-center gap-1.5">
        {color && <span className="size-2 rounded-[2px]" style={{ background: color }} />}
        {label}
      </span>
      <b dir="ltr">{wholeMoney(value)}</b>
    </div>
  )
}

export function bucketTitle(data: CeoDashboard, i: number, lang: Lang, t: T) {
  const b = data.buckets[i]
  return b.kind === "month" ? bucketLabel(b, lang) : fill(t("dash.week-of"), { d: bucketLabel(b, lang) })
}

export function BucketTable({ data, lang, t, cols, rows }: { data: CeoDashboard; lang: Lang; t: T; cols: string[]; rows: number[][] }) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead>
          <tr className="border-b text-xs text-muted-foreground">
            <th className="py-1.5 text-start font-medium">{t("dash.when")}</th>
            {cols.map((c) => (
              <th key={c} className="py-1.5 text-end font-medium">
                {c}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={data.buckets[i].from} className="border-b last:border-0">
              <td className="py-1.5">{bucketTitle(data, i, lang, t)}</td>
              {r.map((v, j) => (
                <td key={j} className="py-1.5 text-end tabular-nums" dir="ltr">
                  {wholeMoney(v || 0)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}


const still = () => typeof window === "undefined" || !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches

/** a number that counts up to its value when it first shows or changes (at once for people who turn motion off) */
export function useCountUp(target: number, ms = 900): number {
  // starts at the real amount (what the server sends), then drops to 0 and counts up before the first paint
  const [v, setV] = useState(target)
  useLayoutEffect(() => {
    if (still()) {
      setV(target)
      return
    }
    setV(0)
    let raf = 0
    const start = performance.now()
    const step = (now: number) => {
      const p = Math.min(1, (now - start) / ms)
      setV(Math.round(target * (1 - Math.pow(1 - p, 3))))
      if (p < 1) raf = requestAnimationFrame(step)
    }
    raf = requestAnimationFrame(step)
    return () => cancelAnimationFrame(raf)
  }, [target, ms])
  return v
}

/** the counting number on screen; readers of the screen hear the final amount only */
export function CountUp({ value, format }: { value: number; format: (v: number) => string }) {
  const v = useCountUp(value)
  return (
    <>
      <span aria-hidden="true">{format(v)}</span>
      <span className="sr-only">{format(value)}</span>
    </>
  )
}

/** while the numbers load: the shape of the screen, gently shimmering */
export function DashSkeleton({ label }: { label: string }) {
  const bars = [38, 62, 45, 80, 55, 92, 70, 48, 66, 84]
  return (
    <div className="flex flex-col gap-4 md:gap-5" role="status" aria-live="polite">
      <span className="sr-only">{label}</span>
      <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4" aria-hidden="true">
        {[0, 1, 2, 3].map((i) => (
          <Card key={i} className="min-w-0 gap-3 p-4">
            <span className="flex items-center gap-2">
              <span className="dash-skel size-8 rounded-full" />
              <span className="dash-skel h-3 w-24 rounded" />
            </span>
            <span className="dash-skel h-7 w-3/4 rounded-lg" />
            <span className="dash-skel h-3 w-1/2 rounded" />
            <span className="dash-skel h-9 w-full rounded-lg" />
          </Card>
        ))}
      </div>
      <div className="grid gap-4 md:gap-5 lg:grid-cols-12" aria-hidden="true">
        <Card className="gap-4 p-5 lg:col-span-8">
          <span className="dash-skel h-4 w-40 rounded" />
          <span className="dash-skel h-3 w-64 max-w-full rounded" />
          <span className="flex h-52 items-end gap-3 pt-4">
            {bars.map((h, i) => (
              <span key={i} className="dash-skel flex-1 rounded-t-lg" style={{ height: `${h}%` }} />
            ))}
          </span>
        </Card>
        <Card className="items-center gap-4 p-5 lg:col-span-4">
          <span className="dash-skel h-4 w-40 self-start rounded" />
          <span className="dash-skel size-40 rounded-full [mask-image:radial-gradient(circle,transparent_54%,black_55%)]" />
          <span className="dash-skel h-3 w-3/4 rounded" />
          <span className="dash-skel h-3 w-2/3 rounded" />
        </Card>
      </div>
    </div>
  )
}
