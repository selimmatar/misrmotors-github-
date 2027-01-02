"use client"
// The CEO's Dashboard: the old Dashboard and Analytics screens in one (owner, 2027-01-02). One scroll, no tabs:
// money tiles, sales and profit by week, quotation → cash, money in and out, who owes us, best customers, main
// suppliers, orders in progress and coming payments. Hand-drawn charts (like the HR graphs) so they follow the
// look's colours (--dash-* in app/globals.css) and read left to right in both languages; every chart can be
// switched to a table. Data: /api/ceo-dashboard (CEO / admin only), lib/ceo-dashboard/types.ts.
import { useEffect, useRef, useState, type ReactNode, type RefObject } from "react"
import useSWR from "swr"
import {
  AlertTriangle,
  ArrowDownLeft,
  ArrowUpRight,
  CheckCircle2,
  Clock,
  FileCheck2,
  PackageSearch,
  Stamp,
  Table2,
  TrendingDown,
  TrendingUp,
  Truck,
  BarChart3,
  XOctagon,
} from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n-context"
import { cn } from "@/lib/utils"
import { DASH_PERIODS, type CeoDashboard, type DashPeriodKey } from "@/lib/ceo-dashboard/types"
import { barSlots, bucketLabel, chainSteps, change, knownMargin, niceMax, share, shortMoney, sparkPath, stackSegments, ticks, wholeMoney } from "./ceo-dashboard-view"

type T = (key: string) => string
type Lang = "en" | "ar"
const fill = (s: string, values: Record<string, string | number>) => Object.entries(values).reduce((out, [k, v]) => out.split(`{${k}}`).join(String(v)), s)
const lastShown = (segs: { height: number }[]) => segs.reduce((last, x, i) => (x.height > 0 ? i : last), -1)

// chart colours by role (app/globals.css sets them per look; validated for colour-blind readers)
const COLOR = {
  cost: "var(--dash-1)",
  profit: "var(--dash-2)",
  unknown: "var(--dash-unknown)",
  in: "var(--dash-3)",
  out: "var(--dash-4)",
  notDue: "var(--dash-good)",
  late30: "var(--dash-warn)",
  late60: "var(--dash-serious)",
  lateMore: "var(--dash-critical)",
}

export function CeoDashboardScreen({ onNavigate }: { onNavigate?: (module: string) => void }) {
  const { t } = useI18n()
  const [period, setPeriod] = useState<DashPeriodKey>("3-months")
  const { data, error, isLoading, mutate } = useSWR<CeoDashboard>(`/api/ceo-dashboard?period=${period}`)
  if (error && !data)
    return (
      <Card className="items-start gap-3 p-6">
        <p className="font-semibold">{t("dash.load-failed")}</p>
        <Button variant="outline" onClick={() => mutate()}>
          {t("dash.retry")}
        </Button>
      </Card>
    )
  return <CeoDashboardView data={data} loading={isLoading} period={period} onPeriod={setPeriod} onNavigate={onNavigate} />
}

export function CeoDashboardView({
  data,
  loading,
  period,
  onPeriod,
  onNavigate,
}: {
  data?: CeoDashboard
  loading?: boolean
  period: DashPeriodKey
  onPeriod: (p: DashPeriodKey) => void
  onNavigate?: (module: string) => void
}) {
  const { t, language } = useI18n()
  const lang: Lang = language === "ar" ? "ar" : "en"
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold md:text-3xl">{t("module.dashboard")}</h1>
          <p className="text-sm text-muted-foreground">{t("dash.subtitle")}</p>
        </div>
        <div role="group" aria-label={t("dash.period")} className="grid w-full grid-cols-4 gap-1 rounded-full border bg-card p-1 sm:flex sm:w-auto">
          {DASH_PERIODS.map((p) => (
            <button
              key={p}
              type="button"
              aria-pressed={p === period}
              onClick={() => onPeriod(p)}
              className={cn(
                "h-9 shrink-0 rounded-full px-1.5 text-xs leading-tight transition-colors max-md:min-h-11 sm:px-3 sm:text-sm",
                p === period ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
              )}
            >
              {t(`dash.period.${p}`)}
            </button>
          ))}
        </div>
      </div>

      {!data ? (
        <Card className="p-10 text-center text-muted-foreground">{loading ? t("dash.loading") : t("dash.no-data")}</Card>
      ) : (
        <>
          <Tiles data={data} t={t} onNavigate={onNavigate} />
          <div className="grid gap-4 md:gap-5 lg:grid-cols-12">
            <SalesProfit data={data} t={t} lang={lang} className="lg:col-span-8" />
            <Chain data={data} t={t} className="lg:col-span-4" />
            <MoneyInOut data={data} t={t} lang={lang} className="lg:col-span-6" />
            <Aging data={data} t={t} className="lg:col-span-6" onNavigate={onNavigate} />
            <BestCustomers data={data} t={t} className="lg:col-span-6" />
            <Suppliers data={data} t={t} className="lg:col-span-6" />
            <InProgress data={data} t={t} className="lg:col-span-5" onNavigate={onNavigate} />
            <Coming data={data} t={t} lang={lang} className="lg:col-span-7" />
          </div>
        </>
      )}
    </div>
  )
}

// ——— parts ———

function Panel({ title, note, action, children, className }: { title: string; note?: string; action?: ReactNode; children: ReactNode; className?: string }) {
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

function TableSwitch({ table, onChange, t }: { table: boolean; onChange: (v: boolean) => void; t: T }) {
  return (
    <Button variant="ghost" size="sm" className="shrink-0 gap-1.5 text-xs max-md:min-h-11" onClick={() => onChange(!table)} aria-pressed={table}>
      {table ? <BarChart3 className="size-3.5" /> : <Table2 className="size-3.5" />}
      {table ? t("dash.show-chart") : t("dash.show-table")}
    </Button>
  )
}

function Legend({ items }: { items: { color: string; label: string; icon?: ReactNode }[] }) {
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

function Empty({ t }: { t: T }) {
  return <p className="py-8 text-center text-sm text-muted-foreground">{t("dash.no-data")}</p>
}

function Delta({ now, before, t }: { now: number; before: number | null; t: T }) {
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

function Spark({ values, color }: { values: number[]; color: string }) {
  if (values.length < 2) return null
  return (
    <svg viewBox="-2 -2 104 28" preserveAspectRatio="none" className="block h-7 w-full overflow-visible" aria-hidden="true">
      <path d={sparkPath(values, 100, 24)} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

function Tile({ label, value, children, spark, color, onClick }: { label: string; value: string; children?: ReactNode; spark?: number[]; color?: string; onClick?: () => void }) {
  const body = (
    <>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="whitespace-nowrap text-xl font-bold tracking-tight sm:text-2xl md:text-[28px]">
        <span dir="ltr">{value}</span>
      </p>
      <div className="min-h-5">{children}</div>
      {spark && color && <Spark values={spark} color={color} />}
    </>
  )
  return (
    <Card className="min-w-0 gap-1 p-4">
      {onClick ? (
        <button type="button" onClick={onClick} className="-m-1 flex flex-col gap-1 rounded-lg p-1 text-start hover:bg-muted/40">
          {body}
        </button>
      ) : (
        body
      )}
    </Card>
  )
}

function Tiles({ data, t, onNavigate }: { data: CeoDashboard; t: T; onNavigate?: (m: string) => void }) {
  const unknownSales = data.profit.unknown.reduce((a, b) => a + b, 0)
  const margin = knownMargin(data.profit.now, data.sales.now, unknownSales)
  const marginKnown = data.sales.now - unknownSales > 0
  return (
    <div className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
      <Tile label={t("dash.sales")} value={`EGP ${wholeMoney(data.sales.now)}`} spark={data.sales.series} color={COLOR.cost}>
        <Delta now={data.sales.now} before={data.sales.before} t={t} />
      </Tile>
      <Tile label={t("dash.profit")} value={`EGP ${wholeMoney(data.profit.now)}`} spark={data.profit.profit} color={COLOR.profit}>
        <p className="text-xs text-muted-foreground">
          {[
            marginKnown && fill(t("dash.margin"), { p: margin }),
            data.profit.ordersCostUnknown === 1 && t("dash.cost-unknown-1"),
            data.profit.ordersCostUnknown > 1 && fill(t("dash.cost-unknown"), { n: data.profit.ordersCostUnknown }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </Tile>
      <Tile label={t("dash.owed-to-us")} value={`EGP ${wholeMoney(data.owedToUs.total)}`} onClick={onNavigate && (() => onNavigate("accounts-receivable"))}>
        {data.owedToUs.overdue > 0 ? (
          <p className="flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            {fill(t("dash.overdue"), { v: `EGP ${wholeMoney(data.owedToUs.overdue)}` })}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{data.owedToUs.invoices === 1 ? t("dash.invoices-1") : fill(t("dash.invoices"), { n: data.owedToUs.invoices })}</p>
        )}
      </Tile>
      <Tile label={t("dash.we-owe")} value={`EGP ${wholeMoney(data.weOwe.total)}`} onClick={onNavigate && (() => onNavigate("accounts-payable"))}>
        {data.weOwe.dueIn7Days > 0 ? (
          <p className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            {fill(t("dash.due-week"), { v: `EGP ${wholeMoney(data.weOwe.dueIn7Days)}` })}
          </p>
        ) : (
          <p className="text-xs text-muted-foreground">{data.weOwe.invoices === 1 ? t("dash.invoices-1") : fill(t("dash.invoices"), { n: data.weOwe.invoices })}</p>
        )}
      </Tile>
    </div>
  )
}

// ——— time charts ———

// the charts draw at the width they really get (no shrinking), so the text stays readable on a phone
interface Geo {
  W: number
  H: number
}
const LEFT = 44
const BOTTOM = 22
const TOP = 18
function useGeo(): [RefObject<HTMLDivElement | null>, Geo] {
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

function Axis({ max, plotW, g }: { max: number; plotW: number; g: Geo }) {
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

function TimeLabels({ data, lang, slots, g }: { data: CeoDashboard; lang: Lang; slots: { center: number }[][]; g: Geo }) {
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
function Tip({ at, n, g, children }: { at: number | null; n: number; g: Geo; children: ReactNode }) {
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

function TipRow({ color, label, value }: { color?: string; label: string; value: number }) {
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

function SalesProfit({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [box, g] = useGeo()
  const { W, H } = g
  const p = data.profit
  const series = [p.cost, p.profit.map((v) => Math.max(0, v)), p.unknown]
  const totals = data.buckets.map((_, i) => series.reduce((s, x) => s + (x[i] || 0), 0))
  const max = niceMax(Math.max(...totals, 0))
  const plotW = W - LEFT
  const plotH = H - TOP - BOTTOM
  const slots = barSlots(data.buckets.length, plotW)
  const segs = stackSegments(series, max, plotH)
  const biggest = totals.indexOf(Math.max(...totals))
  const colors = [COLOR.cost, COLOR.profit, COLOR.unknown]
  const names = [t("dash.cost"), t("dash.profit-part"), t("dash.cost-pending")]
  return (
    <Panel title={t("dash.sales-profit")} note={t("dash.sales-profit-note")} className={className} action={<TableSwitch table={table} onChange={setTable} t={t} />}>
      <Legend items={names.map((label, i) => ({ color: colors[i], label })).filter((_, i) => i < 2 || p.unknown.some((v) => v > 0))} />
      {data.sales.orders === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <BucketTable data={data} lang={lang} t={t} cols={[...names, t("dash.sales")]} rows={data.buckets.map((_, i) => [p.cost[i], p.profit[i], p.unknown[i], data.sales.series[i]])} />
      ) : (
        <div ref={box} className="relative" dir="ltr" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${t("dash.sales-profit")}: ${t("dash.sales")} EGP ${wholeMoney(data.sales.now)}, ${t("dash.profit")} EGP ${wholeMoney(p.now)}`}>
            <Axis max={max} plotW={plotW} g={g} />
            {segs.map((bucket, i) => (
              <g key={i} opacity={hover == null || hover === i ? 1 : 0.45}>
                {bucket.map((s, j) =>
                  s.height > 0 ? (
                    <rect
                      key={j}
                      x={LEFT + slots[i][0].x}
                      y={TOP + s.y}
                      width={slots[i][0].width}
                      height={s.height}
                      rx={j === lastShown(bucket) ? 4 : 0}
                      fill={colors[j]}
                    />
                  ) : null,
                )}
                {(i === biggest || i === totals.length - 1) && totals[i] > 0 && (
                  <text x={LEFT + slots[i][0].center} y={TOP + plotH * (1 - totals[i] / max) - 5} textAnchor="middle" fontSize={12} fontWeight={600} fill="var(--foreground)">
                    {shortMoney(totals[i])}
                  </text>
                )}
                <rect x={LEFT + (plotW / data.buckets.length) * i} y={0} width={plotW / data.buckets.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              </g>
            ))}
            <line x1={LEFT} x2={W} y1={TOP + plotH} y2={TOP + plotH} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
            <TimeLabels data={data} lang={lang} slots={slots} g={g} />
          </svg>
          <Tip at={hover} n={data.buckets.length} g={g}>
            {hover != null && (
              <>
                <p className="mb-1 font-semibold">{bucketTitle(data, hover, lang, t)}</p>
                <TipRow label={t("dash.sales")} value={data.sales.series[hover] || 0} />
                {names.map((n, j) => (series[j][hover] || 0) > 0 && <TipRow key={n} color={colors[j]} label={n} value={series[j][hover] || 0} />)}
              </>
            )}
          </Tip>
        </div>
      )}
    </Panel>
  )
}

function MoneyInOut({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [box, g] = useGeo()
  const { W, H } = g
  const m = data.money
  const max = niceMax(Math.max(...m.in, ...m.out, 0))
  const plotW = W - LEFT
  const plotH = H - TOP - BOTTOM
  const slots = barSlots(data.buckets.length, plotW, 2, 0.7)
  const net = m.inTotal - m.outTotal
  const bar = (v: number) => (max > 0 ? (v / max) * plotH : 0)
  return (
    <Panel title={t("dash.money")} note={t("dash.money-note")} className={className} action={<TableSwitch table={table} onChange={setTable} t={t} />}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Legend items={[{ color: COLOR.in, label: t("dash.money-in") }, { color: COLOR.out, label: t("dash.money-out") }]} />
        <p className="text-xs text-muted-foreground">
          {t("dash.net")}: <b dir="ltr" className={net > 0 ? "text-green-700 dark:text-green-300" : net < 0 ? "text-red-700 dark:text-red-300" : undefined}>{`${net > 0 ? "+" : net < 0 ? "-" : ""}EGP ${wholeMoney(Math.abs(net))}`}</b>
        </p>
      </div>
      {m.inTotal + m.outTotal === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <BucketTable data={data} lang={lang} t={t} cols={[t("dash.money-in"), t("dash.money-out")]} rows={data.buckets.map((_, i) => [m.in[i], m.out[i]])} />
      ) : (
        <div ref={box} className="relative" dir="ltr" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${t("dash.money")}: ${t("dash.money-in")} EGP ${wholeMoney(m.inTotal)}, ${t("dash.money-out")} EGP ${wholeMoney(m.outTotal)}`}>
            <Axis max={max} plotW={plotW} g={g} />
            {data.buckets.map((_, i) => (
              <g key={i} opacity={hover == null || hover === i ? 1 : 0.45}>
                {[m.in[i] || 0, m.out[i] || 0].map((v, j) =>
                  v > 0 ? <rect key={j} x={LEFT + slots[i][j].x} y={TOP + plotH - bar(v)} width={slots[i][j].width} height={bar(v)} rx={Math.min(4, bar(v) / 2)} fill={j ? COLOR.out : COLOR.in} /> : null,
                )}
                <rect x={LEFT + (plotW / data.buckets.length) * i} y={0} width={plotW / data.buckets.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
              </g>
            ))}
            <line x1={LEFT} x2={W} y1={TOP + plotH} y2={TOP + plotH} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
            <TimeLabels data={data} lang={lang} slots={slots} g={g} />
          </svg>
          <Tip at={hover} n={data.buckets.length} g={g}>
            {hover != null && (
              <>
                <p className="mb-1 font-semibold">{bucketTitle(data, hover, lang, t)}</p>
                <TipRow color={COLOR.in} label={t("dash.money-in")} value={m.in[hover] || 0} />
                <TipRow color={COLOR.out} label={t("dash.money-out")} value={m.out[hover] || 0} />
              </>
            )}
          </Tip>
        </div>
      )}
    </Panel>
  )
}

function bucketTitle(data: CeoDashboard, i: number, lang: Lang, t: T) {
  const b = data.buckets[i]
  return b.kind === "month" ? bucketLabel(b, lang) : fill(t("dash.week-of"), { d: bucketLabel(b, lang) })
}

function BucketTable({ data, lang, t, cols, rows }: { data: CeoDashboard; lang: Lang; t: T; cols: string[]; rows: number[][] }) {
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

// ——— lists ———

function Chain({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  const steps = chainSteps(data.chain)
  const shades = ["var(--dash-f1)", "var(--dash-f2)", "var(--dash-f3)", "var(--dash-f4)", "var(--dash-f5)"]
  return (
    <Panel title={t("dash.chain")} note={t("dash.chain-note")} className={className}>
      {data.chain.quotations === 0 ? (
        <Empty t={t} />
      ) : (
        <ol className="flex flex-col gap-3">
          {steps.map((s, i) => {
            // the first two bars compare with the quotations; the last three with the orders (an invoice can go out
            // before delivery, so those three are not a funnel)
            const width = i < 2 ? s.ofFirst : share(s.count, data.chain.won)
            return (
              <li key={s.key} className="flex flex-col gap-1">
                {i === 2 && <p className="border-t pt-3 text-xs font-medium text-muted-foreground">{t("dash.of-these-orders")}</p>}
                <div className="flex items-baseline justify-between gap-2 text-sm">
                  <span>{t(`dash.chain.${s.key}`)}</span>
                  <b className="tabular-nums">{s.count}</b>
                </div>
                <div className="h-2.5 w-full rounded-full bg-muted" aria-hidden="true">
                  <div className="h-full rounded-full" style={{ width: `${Math.max(s.count > 0 ? 3 : 0, Math.min(100, width))}%`, background: shades[i] }} />
                </div>
                {i === 1 && <p className="text-xs text-muted-foreground">{fill(t("dash.of-quotations"), { p: s.ofFirst })}</p>}
                {i > 1 && data.chain.won > 0 && <p className="text-xs text-muted-foreground">{fill(t("dash.of-orders"), { n: s.count, m: data.chain.won })}</p>}
              </li>
            )
          })}
        </ol>
      )}
    </Panel>
  )
}

function Aging({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const [table, setTable] = useState(false)
  const keys = ["notDue", "late30", "late60", "lateMore"] as const
  const icons = {
    notDue: <CheckCircle2 className="size-3" aria-hidden="true" />,
    late30: <Clock className="size-3" aria-hidden="true" />,
    late60: <AlertTriangle className="size-3" aria-hidden="true" />,
    lateMore: <XOctagon className="size-3" aria-hidden="true" />,
  }
  const rows = data.aging
    .map((r) => ({ ...r, total: keys.reduce((s, k) => s + r[k], 0) }))
    .sort((a, b) => Number(!!a.others) - Number(!!b.others) || b.total - a.total)
  const biggest = Math.max(...rows.map((r) => r.total), 0)
  const name = (r: (typeof rows)[number]) => (r.others ? t("dash.others") : r.customer)
  return (
    <Panel
      title={t("dash.aging")}
      note={t("dash.aging-note")}
      className={className}
      action={<TableSwitch table={table} onChange={setTable} t={t} />}
    >
      <Legend items={keys.map((k) => ({ color: COLOR[k], label: t(`dash.aging.${k}`), icon: icons[k] }))} />
      {rows.length === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-xs text-muted-foreground">
                <th className="py-1.5 text-start font-medium">{t("dash.customer")}</th>
                {keys.map((k) => (
                  <th key={k} className="py-1.5 text-end font-medium">
                    {t(`dash.aging.${k}`)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={name(r)} className="border-b last:border-0">
                  <td className="py-1.5">{name(r)}</td>
                  {keys.map((k) => (
                    <td key={k} className="py-1.5 text-end tabular-nums" dir="ltr">
                      {wholeMoney(r[k])}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="flex flex-col gap-3">
          {rows.map((r) => (
            <li key={name(r)}>
              <button type="button" onClick={onNavigate && (() => onNavigate("accounts-receivable"))} className="flex w-full flex-col gap-1 rounded-md text-start hover:bg-muted/30">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">{name(r)}</span>
                  <b className="tabular-nums" dir="ltr">
                    {wholeMoney(r.total)}
                  </b>
                </span>
                <span className="flex h-3 gap-[2px] overflow-hidden rounded-[4px]" style={{ width: `${Math.max(4, share(r.total, biggest))}%` }} aria-label={keys.map((k) => `${t(`dash.aging.${k}`)} ${wholeMoney(r[k])}`).join(", ")}>
                  {keys.map((k) => (r[k] > 0 ? <span key={k} className="h-full" style={{ flexGrow: r[k], background: COLOR[k] }} title={`${t(`dash.aging.${k}`)}: ${wholeMoney(r[k])}`} /> : null))}
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

function Bars({ rows }: { rows: { key: string; label: string; value: number; color: string; sub?: ReactNode }[] }) {
  const biggest = Math.max(...rows.map((r) => r.value), 0)
  return (
    <ul className="flex flex-col gap-3">
      {rows.map((r) => (
        <li key={r.key} className="flex flex-col gap-1">
          <span className="flex items-baseline justify-between gap-2 text-sm">
            <span className="truncate">{r.label}</span>
            <b className="shrink-0 tabular-nums" dir="ltr">
              {wholeMoney(r.value)}
            </b>
          </span>
          <span className="h-2.5 rounded-[4px]" style={{ width: `${Math.max(3, share(r.value, biggest))}%`, background: r.color }} aria-hidden="true" />
          {r.sub && <span className="text-xs text-muted-foreground">{r.sub}</span>}
        </li>
      ))}
    </ul>
  )
}

function BestCustomers({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  return (
    <Panel title={t("dash.customers")} note={t("dash.customers-note")} className={className}>
      {data.customers.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Bars
          rows={data.customers.map((c) => ({
            key: c.name,
            label: c.name,
            value: c.sales,
            color: COLOR.cost,
            sub: (
              <>
                {c.orders === 1 ? t("dash.orders-1") : fill(t("dash.orders-n"), { n: c.orders })} ·{" "}
                {c.profit == null ? t("dash.cost-pending") : fill(t("dash.margin"), { p: share(c.profit, c.knownSales) })}
              </>
            ),
          }))}
        />
      )}
    </Panel>
  )
}

function Suppliers({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  return (
    <Panel title={t("dash.suppliers")} note={t("dash.suppliers-note")} className={className}>
      {data.suppliers.length === 0 ? (
        <Empty t={t} />
      ) : (
        <Bars
          rows={data.suppliers.map((s) => ({
            key: s.name,
            label: s.name,
            value: s.purchases,
            color: COLOR.out,
            sub: s.openPos === 1 ? t("dash.open-pos-1") : s.openPos > 1 ? fill(t("dash.open-pos"), { n: s.openPos }) : undefined,
          }))}
        />
      )}
    </Panel>
  )
}

function InProgress({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const p = data.inProgress
  const items = [
    { key: "approvals", n: p.approvals, icon: Stamp, go: "approve-sales-orders" },
    { key: "waiting-supplier", n: p.waitingSupplier, icon: PackageSearch, go: "purchase-orders" },
    { key: "ready", n: p.readyToDeliver, icon: FileCheck2, go: "delivery-permits" },
    { key: "out", n: p.outForDelivery, icon: Truck, go: "delivery-permits" },
    { key: "not-invoiced", n: p.notInvoiced, icon: AlertTriangle, go: "accounts-receivable", money: p.notInvoicedValue },
  ]
  return (
    <Panel title={t("dash.progress")} note={t("dash.progress-note")} className={className}>
      <ul className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-1">
        {items.map(({ key, n, icon: Icon, go, money }) => (
          <li key={key}>
            <button
              type="button"
              onClick={onNavigate && (() => onNavigate(go))}
              className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start hover:bg-muted/40 max-md:min-h-11"
            >
              <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 text-sm">
                {t(`dash.progress.${key}`)}
                {money != null && money > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    <span dir="ltr">EGP {wholeMoney(money)}</span>
                  </span>
                )}
              </span>
              <b className={cn("text-lg tabular-nums", n === 0 && "text-muted-foreground")}>{n}</b>
            </button>
          </li>
        ))}
      </ul>
    </Panel>
  )
}

function Coming({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const today = new Date().toISOString().slice(0, 10)
  const day = (d: string) => new Date(`${d}T00:00:00Z`).toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
  return (
    <Panel title={t("dash.coming")} note={t("dash.coming-note")} className={className}>
      {data.coming.length === 0 ? (
        <Empty t={t} />
      ) : (
        <ul className="flex flex-col divide-y">
          {data.coming.map((c) => {
            const late = c.date < today
            return (
              <li key={`${c.kind}-${c.number}`} className="flex items-center gap-3 py-2">
                <span
                  className={cn(
                    "flex size-8 shrink-0 items-center justify-center rounded-full",
                    c.kind === "in" ? "bg-[color-mix(in_oklab,var(--dash-3)_18%,transparent)]" : "bg-[color-mix(in_oklab,var(--dash-4)_18%,transparent)]",
                  )}
                  title={c.kind === "in" ? t("dash.in") : t("dash.out")}
                >
                  {c.kind === "in" ? <ArrowDownLeft className="size-4" aria-hidden="true" /> : <ArrowUpRight className="size-4" aria-hidden="true" />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{c.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {c.kind === "in" ? t("dash.in") : t("dash.out")} · <span dir="ltr">{c.number}</span>
                  </span>
                </span>
                <span className="shrink-0 text-end">
                  <b className="block text-sm tabular-nums" dir="ltr">
                    {wholeMoney(c.amount)}
                  </b>
                  <span className={cn("block text-xs", late ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")}>
                    {late ? `${t("dash.late")} · ${day(c.date)}` : day(c.date)}
                  </span>
                </span>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}
