"use client"
// The CEO's Dashboard: the old Dashboard and Analytics screens in one (owner, 2027-01-02), in five parts the CEO
// switches between: Overview (money tiles, sales so far against the period before, where the money went, cash flow,
// who owes us, the order pipeline, the next 30 days), Sales (sales and profit by week, quotation to cash, sales
// days, best customers, lost sales, items bought together), Stock, Suppliers and Smart suggestions (what needs
// attention now, and the AI tools). Hand-drawn charts that follow each look's colours (--dash-* in
// app/globals.css); time reads left to right in both languages. Data: /api/ceo-dashboard (CEO / admin only).
import { useState, type CSSProperties, type ReactNode } from "react"
import useSWR from "swr"
import { AlertTriangle, CheckCircle2, Clock, Coins, HandCoins, Loader2, TrendingUp, Wallet, XOctagon } from "lucide-react"
import { Card } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { useI18n } from "@/lib/i18n-context"
import { cn } from "@/lib/utils"
import { DASH_PERIODS, type CeoDashboard, type DashPeriodKey } from "@/lib/ceo-dashboard/types"
import { barSlots, knownMargin, niceMax, share, shortMoney, stackSegments, wholeMoney } from "./ceo-dashboard-view"
import { AreaSpark, CashFlow, Donut, Funnel, MiniRing, MoneySplit, PartRows, PaymentTimeline, Pipeline, SalesCalendar, SalesSoFar } from "./ceo-charts"
import { AiTools, Attention, LostSales, StockSection, SupplierScores, Together, attentionItems, type AiTool } from "./ceo-sections"
import { Axis, BOTTOM, BucketTable, COLOR, Delta, Empty, LEFT, Legend, Panel, TableSwitch, TimeLabels, Tip, TipRow, TOP, bucketTitle, CountUp, DashSkeleton, fill, useGeo, type Lang, type T } from "./ceo-parts"

const lastShown = (segs: { height: number }[]) => segs.reduce((last, x, i) => (x.height > 0 ? i : last), -1)

export type DashSection = "overview" | "sales" | "stock" | "suppliers" | "smart"
const SECTIONS: DashSection[] = ["overview", "sales", "stock", "suppliers", "smart"]

export function CeoDashboardScreen({ onNavigate }: { onNavigate?: (module: string) => void }) {
  const { t } = useI18n()
  const [period, setPeriod] = useState<DashPeriodKey>("3-months")
  // the last numbers stay on screen (dimmed) while another period loads, so nothing jumps
  const { data, error, isLoading, mutate } = useSWR<CeoDashboard>(`/api/ceo-dashboard?period=${period}`, { keepPreviousData: true })
  if (error && !data)
    return (
      <Card className="items-start gap-3 p-6">
        <p className="font-semibold">{t("dash.load-failed")}</p>
        <Button variant="outline" onClick={() => mutate()}>
          {t("dash.retry")}
        </Button>
      </Card>
    )
  return <CeoDashboardView data={data} loading={isLoading} refreshing={isLoading && !!data} period={period} onPeriod={setPeriod} onNavigate={onNavigate} />
}

export function CeoDashboardView({
  data,
  loading,
  refreshing,
  period,
  onPeriod,
  onNavigate,
  section: shown,
  onSection,
  today,
  ai,
}: {
  data?: CeoDashboard
  loading?: boolean
  /** another period's numbers are on their way; the ones on screen are dimmed until they arrive */
  refreshing?: boolean
  period: DashPeriodKey
  onPeriod: (p: DashPeriodKey) => void
  onNavigate?: (module: string) => void
  /** the part on show (kept by the screen, so the period can change without going back to the overview) */
  section?: DashSection
  onSection?: (s: DashSection) => void
  /** today's date, YYYY-MM-DD (the pictures pass a fixed one) */
  today?: string
  ai?: { busy?: AiTool | null; results?: Partial<Record<AiTool, ReactNode>>; onAsk?: (tool: AiTool) => void }
}) {
  const { t, language } = useI18n()
  const lang: Lang = language === "ar" ? "ar" : "en"
  const [own, setOwn] = useState<DashSection>("overview")
  const section = shown ?? own
  const pick = onSection ?? setOwn
  const day = today ?? new Date().toISOString().slice(0, 10)
  const attention = data ? attentionItems(data, t).length : 0
  return (
    <div className="flex flex-col gap-4 md:gap-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold md:text-3xl">{t("module.dashboard")}</h1>
          <p className="text-sm text-muted-foreground">{t("dash.subtitle")}</p>
        </div>
        <Chips label={t("dash.period")} items={DASH_PERIODS.map((p) => ({ key: p, label: t(`dash.period.${p}`) }))} value={period} onChange={(p) => onPeriod(p as DashPeriodKey)} grid />
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Chips
          label={t("dash.sections")}
          items={SECTIONS.map((k) => ({ key: k, label: t(`dash.section.${k}`), count: k === "smart" ? attention : undefined }))}
          value={section}
          onChange={(k) => pick(k as DashSection)}
          scroll
        />
        {refreshing && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground" role="status">
            <Loader2 className="size-3.5 animate-spin motion-reduce:animate-none" aria-hidden="true" />
            {t("dash.updating")}
          </span>
        )}
      </div>

      {!data ? (
        loading ? (
          <DashSkeleton label={t("dash.loading")} />
        ) : (
          <Card className="p-10 text-center text-muted-foreground">{t("dash.no-data")}</Card>
        )
      ) : (
        // a new key when the part or the period changes, so the entrance plays again
        <div key={`${section}-${data.period.key}`} aria-busy={refreshing || undefined} className={cn("flex flex-col gap-4 transition-opacity duration-300 md:gap-5", refreshing && "opacity-60")}>
      {section === "overview" ? (
        <>
          <Tiles data={data} t={t} onNavigate={onNavigate} />
          <div data-dash-in="" style={{ "--dash-base": ".12s" } as CSSProperties} className="grid gap-4 md:gap-5 lg:grid-cols-12">
            <SalesSoFar data={data} t={t} lang={lang} className="lg:col-span-8" />
            <MoneySplit data={data} t={t} className="lg:col-span-4" />
            <CashFlow data={data} t={t} lang={lang} className="lg:col-span-7" />
            <Aging data={data} t={t} className="lg:col-span-5" onNavigate={onNavigate} />
            <Pipeline data={data} t={t} className="lg:col-span-12" onNavigate={onNavigate} />
            <PaymentTimeline data={data} t={t} lang={lang} today={day} className="lg:col-span-12" />
          </div>
        </>
      ) : section === "sales" ? (
        <div data-dash-in="" className="grid gap-4 md:gap-5 lg:grid-cols-12">
          <SalesProfit data={data} t={t} lang={lang} className="lg:col-span-8" />
          <Funnel data={data} t={t} className="lg:col-span-4" />
          <SalesCalendar data={data} t={t} lang={lang} className="lg:col-span-7" />
          <BestCustomers data={data} t={t} className="lg:col-span-5" />
          <LostSales data={data} t={t} className="lg:col-span-6" onNavigate={onNavigate} />
          <Together data={data} t={t} className="lg:col-span-6" onNavigate={onNavigate} />
        </div>
      ) : section === "stock" ? (
        <StockSection data={data} t={t} onNavigate={onNavigate} />
      ) : section === "suppliers" ? (
        <div data-dash-in="" className="grid gap-4 md:gap-5 lg:grid-cols-12">
          <Suppliers data={data} t={t} className="lg:col-span-6" />
          <SupplierScores data={data} t={t} className="lg:col-span-6" />
        </div>
      ) : (
        <div data-dash-in="" className="flex flex-col gap-4 md:gap-5">
          <Attention data={data} t={t} onNavigate={onNavigate} />
          <AiTools t={t} busy={ai?.busy} results={ai?.results} onAsk={ai?.onAsk} />
        </div>
      )}
        </div>
      )}
    </div>
  )
}

/** a row of pill buttons: the period, and the parts of the screen */
function Chips({ label, items, value, onChange, grid, scroll }: { label: string; items: { key: string; label: string; count?: number }[]; value: string; onChange: (k: string) => void; grid?: boolean; scroll?: boolean }) {
  return (
    <div
      role="group"
      aria-label={label}
      className={cn(
        "gap-1 rounded-full border bg-card p-1",
        grid && "grid w-full grid-cols-4 sm:flex sm:w-auto",
        scroll && "flex max-w-full flex-wrap self-start rounded-3xl",
      )}
    >
      {items.map((i) => (
        <button
          key={i.key}
          type="button"
          aria-pressed={i.key === value}
          data-accent={i.key === value ? "" : undefined}
          onClick={() => onChange(i.key)}
          className={cn(
            "flex h-9 shrink-0 items-center justify-center gap-1.5 rounded-full px-3 text-xs leading-tight transition-colors max-md:min-h-11 sm:text-sm",
            grid && "px-1.5 sm:px-3",
            i.key === value ? "bg-primary font-semibold text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground",
          )}
        >
          {i.label}
          {!!i.count && (
            <span data-count="" className="flex min-w-5 items-center justify-center rounded-full bg-red-700 px-1.5 text-[11px] font-bold text-white">
              {i.count}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}

// ——— the money tiles ———

function Tile({ label, amount, icon, tint, children, spark, side, onClick }: { label: string; amount: number; icon: ReactNode; tint: string; children?: ReactNode; spark?: number[]; side?: ReactNode; onClick?: () => void }) {
  const body = (
    <>
      <span className="flex items-center gap-2">
        <span className="flex size-8 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in oklab, ${tint} 20%, transparent)`, color: tint }}>
          {icon}
        </span>
        <span className="min-w-0 flex-1 text-xs font-medium text-muted-foreground">{label}</span>
        {side}
      </span>
      <span className="min-w-0">
        <span className="block whitespace-nowrap text-xl font-bold tracking-tight sm:text-2xl md:text-[28px]">
          <span dir="ltr">
            <CountUp value={amount} format={(v) => `EGP ${wholeMoney(v)}`} />
          </span>
        </span>
        <span className="block min-h-5">{children}</span>
      </span>
      {spark && <AreaSpark values={spark} color={tint} />}
    </>
  )
  return (
    <Card className="min-w-0 gap-2 p-4">
      {onClick ? (
        <button type="button" onClick={onClick} className="-m-1 flex flex-col gap-2 rounded-lg p-1 text-start hover:bg-muted/40">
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
    <div data-dash-in="" className="grid grid-cols-2 gap-3 md:gap-4 lg:grid-cols-4">
      <Tile label={t("dash.sales")} amount={data.sales.now} icon={<TrendingUp className="size-4" aria-hidden="true" />} tint={COLOR.cost} spark={data.sales.series}>
        <Delta now={data.sales.now} before={data.sales.before} t={t} />
      </Tile>
      <Tile
        label={t("dash.profit")}
        amount={data.profit.now}
        icon={<Coins className="size-4" aria-hidden="true" />}
        tint={COLOR.profit}
        spark={data.profit.profit}
        side={marginKnown ? <MiniRing value={margin} color={COLOR.profit} label={t("dash.margin-label")} size={44} /> : undefined}
      >
        <span className="text-xs text-muted-foreground">
          {[
            marginKnown && t("dash.margin-label"),
            data.profit.ordersCostUnknown === 1 && t("dash.cost-unknown-1"),
            data.profit.ordersCostUnknown > 1 && fill(t("dash.cost-unknown"), { n: data.profit.ordersCostUnknown }),
          ]
            .filter(Boolean)
            .join(" · ")}
        </span>
      </Tile>
      <Tile
        label={t("dash.owed-to-us")}
        amount={data.owedToUs.total}
        icon={<HandCoins className="size-4" aria-hidden="true" />}
        tint={COLOR.in}
        onClick={onNavigate && (() => onNavigate("accounts-receivable"))}
      >
        {data.owedToUs.overdue > 0 ? (
          <span className="flex items-center gap-1 text-xs font-medium text-red-700 dark:text-red-300">
            <AlertTriangle className="size-3.5 shrink-0" aria-hidden="true" />
            {fill(t("dash.overdue"), { v: `EGP ${wholeMoney(data.owedToUs.overdue)}` })}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{data.owedToUs.invoices === 1 ? t("dash.invoices-1") : fill(t("dash.invoices"), { n: data.owedToUs.invoices })}</span>
        )}
      </Tile>
      <Tile
        label={t("dash.we-owe")}
        amount={data.weOwe.total}
        icon={<Wallet className="size-4" aria-hidden="true" />}
        tint={COLOR.out}
        onClick={onNavigate && (() => onNavigate("accounts-payable"))}
      >
        {data.weOwe.dueIn7Days > 0 ? (
          <span className="flex items-center gap-1 text-xs font-medium text-amber-700 dark:text-amber-300">
            <Clock className="size-3.5 shrink-0" aria-hidden="true" />
            {fill(t("dash.due-week"), { v: `EGP ${wholeMoney(data.weOwe.dueIn7Days)}` })}
          </span>
        ) : (
          <span className="text-xs text-muted-foreground">{data.weOwe.invoices === 1 ? t("dash.invoices-1") : fill(t("dash.invoices"), { n: data.weOwe.invoices })}</span>
        )}
      </Tile>
    </div>
  )
}

// ——— sales and profit by week ———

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
            <g className="dash-grow" style={{ transformOrigin: `0px ${TOP + plotH}px` }}>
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
            </g>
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

// ——— lists ———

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
      {rows.length > 0 && !table && (
        <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
          <Donut
            size={150}
            parts={keys.map((k) => ({ label: t(`dash.aging.${k}`), value: rows.reduce((s, r) => s + r[k], 0), color: COLOR[k] }))}
            label={t("dash.aging")}
            center={
              <>
                <span className="text-base font-bold" dir="ltr">
                  {shortMoney(rows.reduce((s, r) => s + r.total, 0))}
                </span>
                <span className="text-xs text-muted-foreground">{t("dash.owed-total")}</span>
              </>
            }
          />
          <PartRows parts={keys.map((k) => ({ label: t(`dash.aging.${k}`), value: rows.reduce((s, r) => s + r[k], 0), color: COLOR[k], icon: <span className="text-muted-foreground">{icons[k]}</span> }))} />
        </div>
      )}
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
        <ul className="flex flex-col gap-3 border-t pt-3">
          {rows.map((r) => (
            <li key={name(r)}>
              <button type="button" onClick={onNavigate && (() => onNavigate("accounts-receivable"))} className="flex w-full flex-col gap-1 rounded-md text-start hover:bg-muted/30">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">{name(r)}</span>
                  <b className="tabular-nums" dir="ltr">
                    {wholeMoney(r.total)}
                  </b>
                </span>
                <span className="dash-bar flex h-3 gap-[2px] overflow-hidden rounded-[4px]" style={{ width: `${Math.max(4, share(r.total, biggest))}%` }} aria-label={keys.map((k) => `${t(`dash.aging.${k}`)} ${wholeMoney(r[k])}`).join(", ")}>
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
          <span className="dash-bar h-2.5 rounded-[4px]" style={{ width: `${Math.max(3, share(r.value, biggest))}%`, background: r.color }} aria-hidden="true" />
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

