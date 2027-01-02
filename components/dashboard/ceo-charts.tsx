"use client"
// The CEO Dashboard's newer charts (owner, 2027-01-02: "more interesting graphs that look modern and informative"),
// in the style of the glass design he liked: rings with the total in the middle, a running total against the period
// before, cash flow around a zero line, a quotation funnel, a calendar of sales days, the order pipeline and a
// 30-day payments timeline. Hand-drawn SVG so they follow each look's colours; time reads left to right in both
// languages; every chart has words or a table next to it, never colour alone.
import { useId, useState, type ReactNode } from "react"
import { AlertTriangle, ArrowDownLeft, ArrowUpRight, FileCheck2, PackageSearch, Stamp, Truck } from "lucide-react"
import { cn } from "@/lib/utils"
import type { CeoDashboard } from "@/lib/ceo-dashboard/types"
import {
  barSlots,
  bucketLabel,
  calendarCells,
  change,
  cumulative,
  daysBetween,
  heatLevel,
  monotonePath,
  niceMax,
  ringArcs,
  share,
  shortMoney,
  ticks,
  wholeMoney,
} from "./ceo-dashboard-view"
import { BOTTOM, BucketTable, COLOR, Empty, LEFT, Legend, Panel, TableSwitch, Tip, TipRow, TOP, bucketTitle, CountUp, fill, pct, useGeo, type Lang, type T } from "./ceo-parts"

// ——— small pieces ———

/** a tile's little line with a soft fill under it */
export function AreaSpark({ values, color }: { values: number[]; color: string }) {
  const id = useId().replace(/:/g, "")
  if (values.length < 2) return null
  const max = Math.max(...values, 0) || 1
  const pts = values.map((v, i) => [(i / (values.length - 1)) * 100, 26 - (Math.max(0, v) / max) * 24] as [number, number])
  const line = monotonePath(pts)
  return (
    <svg viewBox="0 0 100 28" preserveAspectRatio="none" className="dash-rise block h-9 w-full overflow-visible" aria-hidden="true">
      <defs>
        <linearGradient id={`sp${id}`} x1="0" x2="0" y1="0" y2="1">
          <stop offset="0%" stopColor={color} stopOpacity={0.32} />
          <stop offset="100%" stopColor={color} stopOpacity={0} />
        </linearGradient>
      </defs>
      <path d={`${line} L100 28 L0 28 Z`} fill={`url(#sp${id})`} />
      <path d={line} fill="none" stroke={color} strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
    </svg>
  )
}

/** one share as a small ring with the % in the middle */
export function MiniRing({ value, color, size = 56, label }: { value: number; color: string; size?: number; label: string }) {
  const r = size / 2 - 6
  const [arc] = ringArcs([Math.min(100, Math.max(0, value)), 100 - Math.min(100, Math.max(0, value))], r, 0)
  return (
    <span className="relative inline-flex shrink-0 items-center justify-center" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${value}%`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={7} />
        {value > 0 && (
          <circle className="dash-arc" style={{ animationDelay: ".35s" }} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={color} strokeWidth={7} strokeLinecap="round" strokeDasharray={arc.dash} strokeDashoffset={arc.offset} transform={`rotate(-90 ${size / 2} ${size / 2})`} />
        )}
      </svg>
      <span className="absolute text-[11px] font-bold tabular-nums" dir="ltr">{`${Math.round(value)}%`}</span>
    </span>
  )
}

/** a ring chart with the total in the middle */
export function Donut({ parts, size = 168, center, label, shares = true }: { parts: { value: number; color: string; label: string }[]; size?: number; center: ReactNode; label: string; shares?: boolean }) {
  const stroke = Math.round(size * 0.13)
  const r = size / 2 - stroke / 2 - 2
  const arcs = ringArcs(parts.map((p) => p.value), r, 4)
  return (
    <div className="relative shrink-0" style={{ width: size, height: size }} role="img" aria-label={`${label}: ${parts.map((p, i) => `${p.label} ${wholeMoney(p.value)}${shares ? ` (${arcs[i].share}%)` : ""}`).join(", ")}`}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} aria-hidden="true">
        <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--muted)" strokeWidth={stroke} />
        {arcs.map((a, i) =>
          a.value > 0 ? (
            <circle key={parts[i].label} className="dash-arc" style={{ animationDelay: `${0.2 + i * 0.12}s` }} cx={size / 2} cy={size / 2} r={r} fill="none" stroke={parts[i].color} strokeWidth={stroke} strokeDasharray={a.dash} strokeDashoffset={a.offset} transform={`rotate(-90 ${size / 2} ${size / 2})`}>
              <title>{`${parts[i].label}: ${wholeMoney(a.value)}${shares ? ` (${a.share}%)` : ""}`}</title>
            </circle>
          ) : null,
        )}
      </svg>
      <div className="absolute inset-0 flex flex-col items-center justify-center text-center">{center}</div>
    </div>
  )
}

/** a donut's legend as rows: colour, name, amount and share */
export function PartRows({ parts, shares = true }: { parts: { value: number; color: string; label: string; icon?: ReactNode }[]; shares?: boolean }) {
  const total = parts.reduce((s, p) => s + p.value, 0)
  return (
    <ul className="flex min-w-0 flex-1 flex-col gap-2.5">
      {parts.map((p) => (
        <li key={p.label} className="flex items-center gap-2 text-sm">
          <span className="size-2.5 shrink-0 rounded-full" style={{ background: p.color }} aria-hidden="true" />
          {p.icon}
          <span className="min-w-0 flex-1 leading-tight">{p.label}</span>
          <b className="tabular-nums" dir="ltr">
            {wholeMoney(p.value)}
          </b>
          {shares && <span className="w-12 text-end text-xs tabular-nums text-muted-foreground" dir="ltr">{`${share(p.value, total)}%`}</span>}
        </li>
      ))}
    </ul>
  )
}

// ——— sales so far: this period's running total against the period before ———

export function SalesSoFar({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [box, g] = useGeo()
  const id = useId().replace(/:/g, "")
  const { W, H } = g
  const n = data.buckets.length
  const now = cumulative(data.sales.series)
  const before = cumulative(data.sales.prevSeries)
  const max = niceMax(Math.max(now[n - 1] || 0, before[n - 1] || 0))
  const plotW = W - LEFT - 56 // room for the end labels
  const plotH = H - TOP - BOTTOM
  const x = (k: number) => LEFT + (n > 0 ? (plotW * k) / n : 0)
  const y = (v: number) => TOP + plotH * (1 - v / max)
  const ptsNow: [number, number][] = [[x(0), y(0)], ...now.map((v, i) => [x(i + 1), y(v)] as [number, number])]
  const ptsBefore: [number, number][] = [[x(0), y(0)], ...before.map((v, i) => [x(i + 1), y(v)] as [number, number])]
  const lineNow = monotonePath(ptsNow)
  const c = change(data.sales.now, data.sales.before)
  const every = Math.ceil(n / Math.max(3, Math.floor(plotW / 64)))
  return (
    <Panel title={t("dash.so-far")} note={t("dash.so-far-note")} className={className} action={<TableSwitch table={table} onChange={setTable} t={t} />}>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2">
        <div>
          <p className="text-3xl font-bold tracking-tight">
            <span dir="ltr">
              <CountUp value={data.sales.now} format={(v) => `EGP ${wholeMoney(v)}`} />
            </span>
          </p>
          <p className="text-xs text-muted-foreground">
            {c == null ? t("dash.no-before") : fill(t(c >= 0 ? "dash.ahead" : "dash.behind"), { p: pct(Math.abs(c)) })}
          </p>
        </div>
        <Legend
          items={[
            { color: COLOR.cost, label: t("dash.this-period") },
            { color: "var(--muted-foreground)", label: t("dash.period-before") },
          ]}
        />
      </div>
      {data.sales.now + data.sales.before === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <BucketTable data={data} lang={lang} t={t} cols={[t("dash.this-period"), t("dash.period-before")]} rows={data.buckets.map((_, i) => [now[i], before[i]])} />
      ) : (
        <div ref={box} className="relative" dir="ltr" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${t("dash.so-far")}: ${t("dash.this-period")} EGP ${wholeMoney(data.sales.now)}, ${t("dash.period-before")} EGP ${wholeMoney(data.sales.before)}`}>
            <defs>
              <linearGradient id={`sf${id}`} x1="0" x2="0" y1="0" y2="1">
                <stop offset="0%" stopColor={COLOR.cost} stopOpacity={0.34} />
                <stop offset="100%" stopColor={COLOR.cost} stopOpacity={0.02} />
              </linearGradient>
            </defs>
            {ticks(max, 4).map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={LEFT + plotW} y1={y(v)} y2={y(v)} stroke="var(--dash-grid)" />
                <text x={LEFT - 6} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--muted-foreground)">
                  {shortMoney(v)}
                </text>
              </g>
            ))}
            <path d={`${lineNow} L${x(n)} ${y(0)} L${x(0)} ${y(0)} Z`} fill={`url(#sf${id})`} className="dash-rise" />
            <path d={monotonePath(ptsBefore)} fill="none" stroke="var(--muted-foreground)" strokeOpacity={0.8} strokeWidth={2} strokeDasharray="6 5" />
            <path d={lineNow} fill="none" stroke={COLOR.cost} strokeWidth={2.5} strokeLinecap="round" strokeLinejoin="round" pathLength={1} strokeDasharray={1} className="dash-line" />
            {n > 0 && (
              <g className="dash-late">
                <circle cx={x(n)} cy={y(now[n - 1])} r={5} fill={COLOR.cost} stroke="var(--background)" strokeWidth={2} />
                <text x={x(n) + 8} y={y(now[n - 1]) + 4} fontSize={12} fontWeight={700} fill="var(--foreground)">
                  {shortMoney(now[n - 1])}
                </text>
                {Math.abs(y(before[n - 1]) - y(now[n - 1])) > 14 && (
                  <text x={x(n) + 8} y={y(before[n - 1]) + 4} fontSize={12} fill="var(--muted-foreground)">
                    {shortMoney(before[n - 1])}
                  </text>
                )}
              </g>
            )}
            {hover != null && (
              <g>
                <line x1={x(hover + 1)} x2={x(hover + 1)} y1={TOP} y2={TOP + plotH} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
                <circle cx={x(hover + 1)} cy={y(now[hover])} r={4.5} fill={COLOR.cost} />
                <circle cx={x(hover + 1)} cy={y(before[hover])} r={4} fill="var(--muted-foreground)" />
              </g>
            )}
            <line x1={LEFT} x2={LEFT + plotW} y1={y(0)} y2={y(0)} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
            {data.buckets.map((b, i) =>
              i % every === 0 ? (
                <text key={b.from} x={x(i + 0.5)} y={H - 6} textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">
                  {bucketLabel(b, lang)}
                </text>
              ) : null,
            )}
            {data.buckets.map((b, i) => (
              <rect key={`h${b.from}`} x={x(i)} y={0} width={plotW / n} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            ))}
          </svg>
          <Tip at={hover} n={n} g={{ W, H }}>
            {hover != null && (
              <>
                <p className="mb-1 font-semibold">{fill(t("dash.up-to"), { d: bucketTitle(data, hover, lang, t) })}</p>
                <TipRow color={COLOR.cost} label={t("dash.this-period")} value={now[hover]} />
                <TipRow color="var(--muted-foreground)" label={t("dash.period-before")} value={before[hover]} />
              </>
            )}
          </Tip>
        </div>
      )}
    </Panel>
  )
}

// ——— where the sales money went ———

export function MoneySplit({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  const sum = (a: number[]) => a.reduce((s, v) => s + (v || 0), 0)
  const parts = [
    { label: t("dash.cost"), value: sum(data.profit.cost), color: COLOR.cost },
    { label: t("dash.profit-part"), value: Math.max(0, sum(data.profit.profit)), color: COLOR.profit },
    { label: t("dash.cost-pending"), value: sum(data.profit.unknown), color: COLOR.unknown },
  ].filter((p, i) => i < 2 || p.value > 0)
  const unknown = parts.length > 2
  return (
    <Panel title={t("dash.split")} note={t("dash.split-note")} className={className}>
      {data.sales.now === 0 ? (
        <Empty t={t} />
      ) : (
        <div className="flex flex-col items-center gap-5 sm:flex-row lg:flex-col">
          <Donut
            parts={parts}
            shares={!unknown}
            label={t("dash.split")}
            center={
              <>
                <span className="text-lg font-bold" dir="ltr">
                  {shortMoney(data.sales.now)}
                </span>
                <span className="text-xs text-muted-foreground">{t("dash.sales")}</span>
              </>
            }
          />
          <PartRows parts={parts} shares={!unknown} />
        </div>
      )}
    </Panel>
  )
}

// ——— cash flow: received above the line, paid below, the running balance as a line ———

export function CashFlow({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const [table, setTable] = useState(false)
  const [hover, setHover] = useState<number | null>(null)
  const [box, g] = useGeo()
  const { W } = g
  const H = g.H + 30
  const m = data.money
  const n = data.buckets.length
  const running = cumulative(data.buckets.map((_, i) => (m.in[i] || 0) - (m.out[i] || 0)))
  const max = niceMax(Math.max(...m.in, ...m.out, ...running.map(Math.abs), 0))
  const plotW = W - LEFT
  const plotH = H - TOP - BOTTOM
  const mid = TOP + plotH / 2
  const y = (v: number) => mid - (v / max) * (plotH / 2)
  const slots = barSlots(n, plotW, 1, 0.55, 40)
  const net = m.inTotal - m.outTotal
  const line = monotonePath(running.map((v, i) => [LEFT + slots[i][0].center, y(v)] as [number, number]))
  return (
    <Panel title={t("dash.cash")} note={t("dash.cash-note")} className={className} action={<TableSwitch table={table} onChange={setTable} t={t} />}>
      <div className="grid grid-cols-3 gap-2">
        {[
          { label: t("dash.money-in"), value: m.inTotal, icon: <ArrowDownLeft className="size-4" aria-hidden="true" />, tint: COLOR.in },
          { label: t("dash.money-out"), value: m.outTotal, icon: <ArrowUpRight className="size-4" aria-hidden="true" />, tint: COLOR.out },
          { label: t("dash.net"), value: net, icon: null, tint: "var(--foreground)" },
        ].map((s) => (
          <div key={s.label} className="min-w-0 rounded-xl bg-muted/60 px-3 py-2">
            <p className="flex items-center gap-1 text-xs text-muted-foreground">
              {s.icon && (
                <span className="flex size-5 items-center justify-center rounded-full" style={{ background: `color-mix(in oklab, ${s.tint} 22%, transparent)` }}>
                  {s.icon}
                </span>
              )}
              {s.label}
            </p>
            <p className={cn("truncate text-base font-bold tabular-nums", s.value < 0 && "text-red-700 dark:text-red-300")} dir="ltr" style={{ textAlign: "start" }}>
              {`${s.value < 0 ? "-" : ""}${wholeMoney(Math.abs(s.value))}`}
            </p>
          </div>
        ))}
      </div>
      <Legend
        items={[
          { color: COLOR.in, label: t("dash.money-in") },
          { color: COLOR.out, label: t("dash.money-out") },
          { color: "var(--foreground)", label: t("dash.balance") },
        ]}
      />
      {m.inTotal + m.outTotal === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <BucketTable data={data} lang={lang} t={t} cols={[t("dash.money-in"), t("dash.money-out"), t("dash.balance")]} rows={data.buckets.map((_, i) => [m.in[i], m.out[i], running[i]])} />
      ) : (
        <div ref={box} className="relative" dir="ltr" onMouseLeave={() => setHover(null)}>
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${t("dash.cash")}: ${t("dash.money-in")} EGP ${wholeMoney(m.inTotal)}, ${t("dash.money-out")} EGP ${wholeMoney(m.outTotal)}, ${t("dash.net")} EGP ${wholeMoney(net)}`}>
            {[max, max / 2, 0, -max / 2, -max].map((v) => (
              <g key={v}>
                <line x1={LEFT} x2={W} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--muted-foreground)" : "var(--dash-grid)"} strokeOpacity={v === 0 ? 0.6 : 1} />
                <text x={LEFT - 6} y={y(v) + 4} textAnchor="end" fontSize={12} fill="var(--muted-foreground)">
                  {`${v < 0 ? "-" : ""}${shortMoney(Math.abs(v))}`}
                </text>
              </g>
            ))}
            <g className="dash-grow" style={{ transformOrigin: `0px ${mid}px` }}>
            {data.buckets.map((_, i) => {
              const inH = ((m.in[i] || 0) / max) * (plotH / 2)
              const outH = ((m.out[i] || 0) / max) * (plotH / 2)
              const s = slots[i][0]
              return (
                <g key={i} opacity={hover == null || hover === i ? 1 : 0.45}>
                  {inH > 0 && <path d={roundTop(LEFT + s.x, mid - 1, s.width, inH - 1, 4)} fill={COLOR.in} />}
                  {outH > 0 && <path d={roundBottom(LEFT + s.x, mid + 1, s.width, outH - 1, 4)} fill={COLOR.out} />}
                </g>
              )
            })}
            </g>
            <path d={line} fill="none" stroke="var(--foreground)" strokeWidth={2} strokeLinejoin="round" pathLength={1} strokeDasharray={1} className="dash-line" style={{ animationDelay: ".6s" }} />
            {running.map((v, i) => (
              <circle key={i} className="dash-late" cx={LEFT + slots[i][0].center} cy={y(v)} r={hover === i ? 5 : 3} fill="var(--foreground)" />
            ))}
            {data.buckets.map((b, i) =>
              i % Math.ceil(n / Math.max(3, Math.floor(plotW / 64))) === 0 ? (
                <text key={b.from} x={LEFT + slots[i][0].center} y={H - 6} textAnchor="middle" fontSize={12} fill="var(--muted-foreground)">
                  {bucketLabel(b, lang)}
                </text>
              ) : null,
            )}
            {data.buckets.map((b, i) => (
              <rect key={`h${b.from}`} x={LEFT + (plotW / n) * i} y={0} width={plotW / n} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onClick={() => setHover(i)} />
            ))}
          </svg>
          <Tip at={hover} n={n} g={{ W, H }}>
            {hover != null && (
              <>
                <p className="mb-1 font-semibold">{bucketTitle(data, hover, lang, t)}</p>
                <TipRow color={COLOR.in} label={t("dash.money-in")} value={m.in[hover] || 0} />
                <TipRow color={COLOR.out} label={t("dash.money-out")} value={m.out[hover] || 0} />
                <TipRow color="var(--foreground)" label={t("dash.balance")} value={running[hover]} />
              </>
            )}
          </Tip>
        </div>
      )}
    </Panel>
  )
}

function roundTop(x: number, base: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h)
  return `M${x} ${base} L${x} ${base - h + k} Q${x} ${base - h} ${x + k} ${base - h} L${x + w - k} ${base - h} Q${x + w} ${base - h} ${x + w} ${base - h + k} L${x + w} ${base} Z`
}
function roundBottom(x: number, base: number, w: number, h: number, r: number) {
  const k = Math.min(r, w / 2, h)
  return `M${x} ${base} L${x} ${base + h - k} Q${x} ${base + h} ${x + k} ${base + h} L${x + w - k} ${base + h} Q${x + w} ${base + h} ${x + w} ${base + h - k} L${x + w} ${base} Z`
}

// ——— quotation → cash: a funnel from quotations to orders, then rings for what happened to the orders ———

export function Funnel({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  const c = data.chain
  const won = share(c.won, c.quotations)
  // the lower part narrows with the share that became orders (never thinner than its number)
  const neck = Math.max(48, (224 * Math.max(won, 8)) / 100)
  return (
    <Panel title={t("dash.chain")} note={t("dash.chain-note")} className={className}>
      {c.quotations === 0 ? (
        <Empty t={t} />
      ) : (
        <div className="flex flex-col gap-4">
          <svg viewBox="0 0 300 118" className="block h-auto w-full" role="img" aria-label={`${t("dash.chain.quotations")} ${c.quotations}, ${t("dash.chain.won")} ${c.won} (${won}%)`}>
            <path d="M0 0 L300 0 L262 52 L38 52 Z" fill="var(--dash-funnel-a)" />
            <path d={`M38 58 L262 58 L${150 + neck / 2} 112 L${150 - neck / 2} 112 Z`} fill="var(--dash-funnel-b)" />
            <text x={150} y={24} textAnchor="middle" fontSize={15} fontWeight={700} fill="#fff">
              {c.quotations}
            </text>
            <text x={150} y={42} textAnchor="middle" fontSize={11} fill="#fff" opacity={0.9}>
              {t("dash.chain.quotations")}
            </text>
            <text x={150} y={82} textAnchor="middle" fontSize={15} fontWeight={700} fill="#fff">
              {c.won}
            </text>
            <text x={150} y={100} textAnchor="middle" fontSize={11} fill="#fff" opacity={0.95}>
              {`${won}%`}
            </text>
          </svg>
          <p className="-mt-2 text-center text-xs text-muted-foreground">{fill(t("dash.won-line"), { n: c.won, p: pct(won) })}</p>
          <div className="border-t pt-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">{t("dash.of-these-orders")}</p>
            <div className="grid grid-cols-3 gap-2">
              {(["delivered", "invoiced", "paid"] as const).map((k, i) => (
                <div key={k} className="flex flex-col items-center gap-1 text-center">
                  <MiniRing value={share(c[k], c.won)} color={["var(--dash-f2)", "var(--dash-f3)", "var(--dash-f4)"][i]} label={t(`dash.chain.${k}`)} />
                  <span className="text-xs leading-tight">{t(`dash.chain.${k}`)}</span>
                  <span className="text-xs tabular-nums text-muted-foreground">{fill(t("dash.of-orders"), { n: c[k], m: c.won })}</span>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </Panel>
  )
}

// ——— the calendar of sales days ———

const HEAT = ["var(--muted)", "var(--dash-f5)", "var(--dash-f4)", "var(--dash-f3)", "var(--dash-f1)"]

export function SalesCalendar({ data, t, lang, className }: { data: CeoDashboard; t: T; lang: Lang; className?: string }) {
  const [box, g] = useGeo()
  const cells = calendarCells(data.daily)
  const cols = cells.length ? cells[cells.length - 1].col + 1 : 0
  const best = data.daily.reduce((b, d) => (d.sales > b.sales ? d : b), { date: "", sales: 0 })
  const days = data.daily.filter((d) => d.sales > 0).length
  const labelW = 30
  const gap = 3
  const cell = Math.max(8, Math.min(34, Math.floor((g.W - labelW) / Math.max(cols, 1)) - gap))
  const w = labelW + cols * (cell + gap)
  const h = 18 + 7 * (cell + gap)
  const dayName = (row: number) => ({ en: ["Sat", "", "Mon", "", "Wed", "", "Fri"], ar: ["سبت", "", "اثنين", "", "أربعاء", "", "جمعة"] })[lang][row]
  const when = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
  const monthStarts = cells.filter((c, i) => i === 0 || c.date.slice(8) === "01")
  return (
    <Panel title={t("dash.calendar")} note={t("dash.calendar-note")} className={className}>
      <div className="flex flex-wrap gap-x-6 gap-y-1 text-xs text-muted-foreground">
        <span>{fill(t("dash.sale-days"), { n: days, m: data.daily.length })}</span>
        {best.sales > 0 && <span>{fill(t("dash.best-day"), { d: when(best.date), v: `EGP ${wholeMoney(best.sales)}` })}</span>}
      </div>
      {days === 0 ? (
        <Empty t={t} />
      ) : (
        <div ref={box} className="overflow-x-auto" dir="ltr">
          <svg width={w} height={h} viewBox={`0 0 ${w} ${h}`} className="block" role="img" aria-label={`${t("dash.calendar")}: ${fill(t("dash.sale-days"), { n: days, m: data.daily.length })}`}>
            {monthStarts.map((c) => (
              <text key={c.date} x={labelW + c.col * (cell + gap)} y={11} fontSize={11} fill="var(--muted-foreground)">
                {new Date(`${c.date}T00:00:00Z`).toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { month: "short", timeZone: "UTC" })}
              </text>
            ))}
            {[0, 2, 4, 6].map((r) => (
              <text key={r} x={0} y={18 + r * (cell + gap) + cell * 0.75} fontSize={10} fill="var(--muted-foreground)">
                {dayName(r)}
              </text>
            ))}
            {cells.map((c) => (
              <rect key={c.date} className="dash-cell" style={{ animationDelay: `${0.15 + c.col * 0.035}s` }} x={labelW + c.col * (cell + gap)} y={18 + c.row * (cell + gap)} width={cell} height={cell} rx={Math.min(4, cell / 4)} fill={HEAT[heatLevel(c.sales, best.sales)]}>
                <title>{`${when(c.date)}: ${c.sales > 0 ? `EGP ${wholeMoney(c.sales)}` : t("dash.no-sale")}`}</title>
              </rect>
            ))}
          </svg>
        </div>
      )}
      <div className="flex items-center gap-1.5 text-xs text-muted-foreground" aria-hidden="true">
        {t("dash.less")}
        {HEAT.map((c) => (
          <span key={c} className="size-3 rounded-[3px]" style={{ background: c }} />
        ))}
        {t("dash.more")}
      </div>
    </Panel>
  )
}

// ——— orders in progress as a pipeline ———

export function Pipeline({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const p = data.inProgress
  const steps = [
    { key: "approvals", n: p.approvals, icon: Stamp, go: "approve-sales-orders" },
    { key: "waiting-supplier", n: p.waitingSupplier, icon: PackageSearch, go: "purchase-orders" },
    { key: "ready", n: p.readyToDeliver, icon: FileCheck2, go: "delivery-permits" },
    { key: "out", n: p.outForDelivery, icon: Truck, go: "delivery-permits" },
    { key: "not-invoiced", n: p.notInvoiced, icon: AlertTriangle, go: "accounts-receivable", money: p.notInvoicedValue },
  ]
  const biggest = Math.max(...steps.map((s) => s.n), 1)
  return (
    <Panel title={t("dash.progress")} note={t("dash.progress-note")} className={className}>
      <ol className="relative grid grid-cols-1 gap-2 md:grid-cols-5 md:gap-3">
        <span className="absolute inset-x-[10%] top-7 hidden h-0.5 bg-border md:block" aria-hidden="true" />
        {steps.map(({ key, n, icon: Icon, go, money }, idx) => (
          <li key={key} className="relative">
            <button
              type="button"
              onClick={onNavigate && (() => onNavigate(go))}
              className="flex w-full items-center gap-3 rounded-2xl p-2 text-start hover:bg-muted/50 max-md:min-h-11 md:flex-col md:text-center"
            >
              <span
                className={cn("dash-pop relative flex size-14 shrink-0 items-center justify-center rounded-full border-2 bg-card", n > 0 ? "border-[var(--dash-1)]" : "border-border text-muted-foreground")}
                style={{ animationDelay: `${0.2 + idx * 0.08}s`, ...(n > 0 ? { boxShadow: `0 0 0 ${Math.round(2 + (n / biggest) * 6)}px color-mix(in oklab, var(--dash-1) 16%, transparent)` } : {}) }}
              >
                <b className="text-lg tabular-nums">{n}</b>
                <Icon className="absolute -bottom-1 -end-1 size-5 rounded-full bg-card p-0.5 text-muted-foreground" aria-hidden="true" />
              </span>
              <span className="min-w-0 text-sm leading-tight">
                {t(`dash.progress.${key}`)}
                {money != null && money > 0 && (
                  <span className="block text-xs text-muted-foreground">
                    <span dir="ltr">EGP {wholeMoney(money)}</span>
                  </span>
                )}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </Panel>
  )
}

// ——— the next 30 days of payments on a timeline ———

export function PaymentTimeline({ data, t, lang, className, today }: { data: CeoDashboard; t: T; lang: Lang; className?: string; today: string }) {
  const [box, g] = useGeo()
  const [table, setTable] = useState(false)
  const W = g.W
  const lateW = 72
  const plotW = W - lateW - 24
  const items = data.coming.map((c) => ({ ...c, days: daysBetween(today, c.date) }))
  // everything late sits in one circle per side (to receive / to pay), with how many and how much
  const late = (["in", "out"] as const)
    .map((kind) => {
      const list = items.filter((c) => c.kind === kind && c.days < 0)
      return { kind, count: list.length, amount: list.reduce((s, c) => s + c.amount, 0) }
    })
    .filter((l) => l.count > 0)
  const soon = items.filter((c) => c.days >= 0)
  const maxAmount = Math.max(...soon.map((c) => c.amount), ...late.map((l) => l.amount), 1)
  const x = (d: number) => lateW + 16 + (Math.min(30, d) / 30) * plotW
  const r = (a: number) => 6 + 14 * Math.sqrt(a / maxAmount)
  // circles on the same day and side stack away from the line
  const dots: { key: string; kind: "in" | "out"; cx: number; r: number; off: number; amount: number; title: string }[] = []
  const reach = { in: 0, out: 0 }
  const stack = new Map<string, number>()
  for (const l of late) {
    const rr = r(l.amount)
    dots.push({ key: `late-${l.kind}`, kind: l.kind, cx: lateW / 2, r: rr, off: 14 + rr, amount: l.amount, title: `${t("dash.late")} · ${fill(t("dash.invoices"), { n: l.count })} · ${wholeMoney(l.amount)}` })
    reach[l.kind] = Math.max(reach[l.kind], 14 + 2 * rr)
  }
  for (const c of [...soon].sort((p, q) => q.amount - p.amount)) {
    const k = `${c.kind}${Math.min(30, c.days)}`
    const at = stack.get(k) ?? 14
    const rr = r(c.amount)
    dots.push({ key: `${c.kind}-${c.number}`, kind: c.kind, cx: x(c.days), r: rr, off: at + rr, amount: c.amount, title: `${c.name} · ${c.number} · ${wholeMoney(c.amount)} · ${c.date}` })
    stack.set(k, at + 2 * rr + 4)
    reach[c.kind] = Math.max(reach[c.kind], at + 2 * rr)
  }
  const mid = 20 + Math.max(reach.in, 40)
  const H = mid + Math.max(reach.out, 40) + 26
  const inTotal = items.filter((c) => c.kind === "in").reduce((s, c) => s + c.amount, 0)
  const outTotal = items.filter((c) => c.kind === "out").reduce((s, c) => s + c.amount, 0)
  const top3 = new Set([...dots].sort((p, q) => q.amount - p.amount).slice(0, 4).map((d) => d.key))
  const when = (s: string) => new Date(`${s}T00:00:00Z`).toLocaleString(lang === "ar" ? "ar-EG-u-nu-latn" : "en-GB", { day: "numeric", month: "short", timeZone: "UTC" })
  return (
    <Panel title={t("dash.coming")} note={t("dash.coming-note")} className={className} action={<TableSwitch table={table} onChange={setTable} t={t} />}>
      <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-sm">
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: COLOR.in }} aria-hidden="true" />
          {t("dash.in")}: <b dir="ltr">{`EGP ${wholeMoney(inTotal)}`}</b>
        </span>
        <span className="flex items-center gap-1.5">
          <span className="size-2.5 rounded-full" style={{ background: COLOR.out }} aria-hidden="true" />
          {t("dash.out")}: <b dir="ltr">{`EGP ${wholeMoney(outTotal)}`}</b>
        </span>
      </div>
      {items.length === 0 ? (
        <Empty t={t} />
      ) : table ? (
        <ul className="flex flex-col divide-y">
          {items.map((c) => (
            <li key={`${c.kind}-${c.number}`} className="flex items-center gap-3 py-2">
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in oklab, ${c.kind === "in" ? COLOR.in : COLOR.out} 20%, transparent)` }}>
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
                <span className={cn("block text-xs", c.days < 0 ? "font-semibold text-red-700 dark:text-red-300" : "text-muted-foreground")}>{c.days < 0 ? `${t("dash.late")} · ${when(c.date)}` : when(c.date)}</span>
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <div ref={box} dir="ltr">
          <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block max-w-full" role="img" aria-label={`${t("dash.coming")}: ${t("dash.in")} EGP ${wholeMoney(inTotal)}, ${t("dash.out")} EGP ${wholeMoney(outTotal)}`}>
            <rect x={0} y={4} width={lateW} height={H - 30} rx={12} fill="color-mix(in oklab, var(--dash-critical) 10%, transparent)" />
            <text x={lateW / 2} y={H - 8} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--dash-critical)">
              {t("dash.late")}
            </text>
            <line x1={lateW + 8} x2={W - 8} y1={mid} y2={mid} stroke="var(--muted-foreground)" strokeOpacity={0.5} />
            {[0, 7, 14, 21, 28].map((d) => {
              const date = new Date(Date.parse(`${today}T00:00:00Z`) + d * 86400000).toISOString().slice(0, 10)
              return (
                <g key={d}>
                  <line x1={x(d)} x2={x(d)} y1={mid - 4} y2={mid + 4} stroke="var(--muted-foreground)" strokeOpacity={0.6} />
                  <text x={x(d)} y={H - 8} textAnchor="middle" fontSize={11} fill="var(--muted-foreground)">
                    {d === 0 ? t("dash.today") : when(date)}
                  </text>
                </g>
              )
            })}
            {dots.map((d) => {
              const cy = d.kind === "in" ? mid - d.off : mid + d.off
              const delay = `${0.25 + (d.cx / Math.max(W, 1)) * 0.6}s`
              const color = d.kind === "in" ? COLOR.in : COLOR.out
              return (
                <g key={d.key} className="dash-pop" style={{ animationDelay: delay }}>
                  <line x1={d.cx} x2={d.cx} y1={mid} y2={cy} stroke={color} strokeOpacity={0.6} />
                  <circle cx={d.cx} cy={cy} r={d.r} fill={color} fillOpacity={0.85} stroke="var(--background)" strokeWidth={2}>
                    <title>{d.title}</title>
                  </circle>
                  {top3.has(d.key) && (
                    <text x={d.cx} y={d.kind === "in" ? cy - d.r - 4 : cy + d.r + 12} textAnchor="middle" fontSize={11} fontWeight={600} fill="var(--foreground)">
                      {shortMoney(d.amount)}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        </div>
      )}
    </Panel>
  )
}
