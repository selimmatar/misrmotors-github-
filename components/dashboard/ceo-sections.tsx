"use client"
// The parts of the old Analytics kept in the CEO Dashboard (owner, 2027-01-02: "leave, I will feed this data soon"):
// stock (health, running out, slow), items bought together, lost sales, the suppliers' delivery record, and the
// smart suggestions (what needs attention now, worked out from the numbers, plus the AI tools). Each says plainly
// what fills it while its data is still empty.
import type { ReactNode } from "react"
import { AlertTriangle, Boxes, CheckCircle2, Clock, Link2, PackageX, Sparkles, TrendingUp, UserX, XOctagon } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card } from "@/components/ui/card"
import { cn } from "@/lib/utils"
import type { CeoDashboard } from "@/lib/ceo-dashboard/types"
import { share, wholeMoney } from "./ceo-dashboard-view"
import { Donut, MiniRing } from "./ceo-charts"
import { COLOR, Panel, fill, type T } from "./ceo-parts"

/** an empty part: what will fill it, and where to enter it */
function Waiting({ text, go, onNavigate, t }: { text: string; go?: string; onNavigate?: (m: string) => void; t: T }) {
  return (
    <div className="flex flex-col items-center gap-2 rounded-xl border border-dashed px-4 py-8 text-center">
      <p className="max-w-sm text-sm text-muted-foreground">{text}</p>
      {go && onNavigate && (
        <Button variant="outline" size="sm" onClick={() => onNavigate(go)}>
          {t("dash.open-screen")}
        </Button>
      )}
    </div>
  )
}

function Stat({ label, value, icon, tone }: { label: string; value: string; icon: ReactNode; tone?: string }) {
  return (
    <Card className="min-w-0 flex-row items-center gap-3 p-4">
      <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-muted" style={tone ? { color: tone } : undefined}>
        {icon}
      </span>
      <span className="min-w-0">
        <span className="block text-xs text-muted-foreground">{label}</span>
        <span className="block truncate text-xl font-bold tabular-nums" dir="ltr" style={{ textAlign: "start" }}>
          {value}
        </span>
      </span>
    </Card>
  )
}

// ——— stock ———

export function StockSection({ data, t, onNavigate }: { data: CeoDashboard; t: T; onNavigate?: (m: string) => void }) {
  const s = data.stock
  const health = [
    { label: t("dash.stock.healthy"), value: s.health.healthy, color: COLOR.good, icon: <CheckCircle2 className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> },
    { label: t("dash.stock.low"), value: s.health.low, color: COLOR.warn, icon: <Clock className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> },
    { label: t("dash.stock.out"), value: s.health.out, color: COLOR.critical, icon: <XOctagon className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> },
    { label: t("dash.stock.slow"), value: s.health.slow, color: COLOR.serious, icon: <AlertTriangle className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" /> },
  ]
  const urgency = (d: number | null) => (d == null ? COLOR.unknown : d <= 7 ? COLOR.critical : d <= 14 ? COLOR.serious : d <= 30 ? COLOR.warn : COLOR.good)
  const longest = Math.max(...s.runningOut.map((r) => r.daysLeft ?? 0), 30)
  const oldest = Math.max(...s.slow.map((r) => r.daysSinceSale ?? 0), 90)
  return (
    <div data-dash-in="" className="grid gap-4 md:gap-5 lg:grid-cols-12">
      <div data-dash-in="" className="grid grid-cols-2 gap-3 md:gap-4 lg:col-span-12 lg:grid-cols-4">
        <Stat label={t("dash.stock.value")} value={`EGP ${wholeMoney(s.value)}`} icon={<Boxes className="size-5" aria-hidden="true" />} />
        <Stat label={t("dash.stock.items")} value={String(s.items)} icon={<Boxes className="size-5" aria-hidden="true" />} />
        <Stat label={t("dash.stock.low")} value={String(s.health.low)} icon={<Clock className="size-5" aria-hidden="true" />} tone={COLOR.warn} />
        <Stat label={t("dash.stock.out")} value={String(s.health.out)} icon={<PackageX className="size-5" aria-hidden="true" />} tone={COLOR.critical} />
      </div>
      <Panel title={t("dash.stock.health")} note={t("dash.stock.health-note")} className="lg:col-span-5">
        {s.items === 0 ? (
          <Waiting text={t("dash.stock.empty")} go="inventory" onNavigate={onNavigate} t={t} />
        ) : (
          <div className="flex flex-col items-center gap-5 sm:flex-row">
            <Donut
              parts={health}
              label={t("dash.stock.health")}
              center={
                <>
                  <span className="text-xl font-bold">{s.items}</span>
                  <span className="text-xs text-muted-foreground">{t("dash.stock.items")}</span>
                </>
              }
            />
            <ul className="flex min-w-0 flex-1 flex-col gap-2.5">
              {health.map((h) => (
                <li key={h.label} className="flex items-center gap-2 text-sm">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: h.color }} aria-hidden="true" />
                  {h.icon}
                  <span className="min-w-0 flex-1 truncate">{h.label}</span>
                  <b className="tabular-nums">{h.value}</b>
                </li>
              ))}
            </ul>
          </div>
        )}
      </Panel>
      <Panel title={t("dash.stock.running-out")} note={t("dash.stock.running-out-note")} className="lg:col-span-7">
        {s.runningOut.length === 0 ? (
          <Waiting text={t("dash.stock.running-out-empty")} go="inventory" onNavigate={onNavigate} t={t} />
        ) : (
          <ul className="flex flex-col gap-3">
            {s.runningOut.map((r) => (
              <li key={r.name} className="flex flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">{r.name}</span>
                  <b className="shrink-0 tabular-nums" style={{ color: r.daysLeft != null && r.daysLeft <= 7 ? "var(--dash-critical)" : undefined }}>
                    {r.daysLeft == null ? t("dash.stock.no-rate") : fill(t("dash.stock.days-left"), { n: r.daysLeft })}
                  </b>
                </span>
                <span className="h-2.5 w-full rounded-full bg-muted" aria-hidden="true">
                  <span className="dash-bar block h-full rounded-full" style={{ width: `${Math.max(4, share(r.daysLeft ?? 0, longest))}%`, background: urgency(r.daysLeft) }} />
                </span>
                <span className="text-xs text-muted-foreground">{fill(t("dash.stock.qty"), { n: r.qty })}</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title={t("dash.stock.slow-title")} note={t("dash.stock.slow-note")} className="lg:col-span-12">
        {s.slow.length === 0 ? (
          <Waiting text={t("dash.stock.slow-empty")} go="inventory" onNavigate={onNavigate} t={t} />
        ) : (
          <ul className="grid gap-x-8 gap-y-3 md:grid-cols-2">
            {s.slow.map((r) => (
              <li key={r.name} className="flex flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">{r.name}</span>
                  <b className="shrink-0 tabular-nums" dir="ltr">
                    {wholeMoney(r.value)}
                  </b>
                </span>
                <span className="h-2 w-full rounded-full bg-muted" aria-hidden="true">
                  <span className="dash-bar block h-full rounded-full" style={{ width: `${Math.max(4, share(r.daysSinceSale ?? oldest, oldest))}%`, background: COLOR.serious }} />
                </span>
                <span className="text-xs text-muted-foreground">
                  {r.daysSinceSale == null ? t("dash.stock.never-sold") : fill(t("dash.stock.since-sale"), { n: r.daysSinceSale })} · {fill(t("dash.stock.qty"), { n: r.qty })}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  )
}

// ——— sales extras: lost sales, items bought together ———

export function LostSales({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const l = data.lost
  const biggest = Math.max(...l.reasons.map((r) => r.value), 1)
  return (
    <Panel title={t("dash.lost")} note={t("dash.lost-note")} className={className}>
      {l.count === 0 ? (
        <Waiting text={t("dash.lost-empty")} go="lost-sales" onNavigate={onNavigate} t={t} />
      ) : (
        <div className="flex flex-col gap-3">
          <p className="text-sm">
            <b className="text-2xl tabular-nums" dir="ltr">{`EGP ${wholeMoney(l.value)}`}</b>{" "}
            <span className="text-muted-foreground">{fill(t("dash.lost-count"), { n: l.count })}</span>
          </p>
          <ul className="flex flex-col gap-2.5">
            {l.reasons.map((r) => (
              <li key={r.reason} className="flex flex-col gap-1">
                <span className="flex items-baseline justify-between gap-2 text-sm">
                  <span className="truncate">{r.reason}</span>
                  <b className="shrink-0 tabular-nums" dir="ltr">
                    {wholeMoney(r.value)}
                  </b>
                </span>
                <span className="dash-bar h-2 rounded-full" style={{ width: `${Math.max(3, share(r.value, biggest))}%`, background: COLOR.serious }} aria-hidden="true" />
                <span className="text-xs text-muted-foreground">{r.count === 1 ? t("dash.times-1") : fill(t("dash.times"), { n: r.count })}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  )
}

export function Together({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const most = Math.max(...data.together.map((p) => p.times), 1)
  return (
    <Panel title={t("dash.together")} note={t("dash.together-note")} className={className}>
      {data.together.length === 0 ? (
        <Waiting text={t("dash.together-empty")} go="products" onNavigate={onNavigate} t={t} />
      ) : (
        <ul className="flex flex-col gap-2">
          {data.together.map((p) => (
            <li key={`${p.a}|${p.b}`} className="flex items-center gap-2 rounded-xl bg-muted/50 px-3 py-2 text-sm">
              <span className="min-w-0 flex-1 truncate">{p.a}</span>
              <Link2 className="size-4 shrink-0 text-muted-foreground" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{p.b}</span>
              <span className="flex shrink-0 items-center gap-1.5">
                <span className="h-1.5 w-12 rounded-full bg-muted" aria-hidden="true">
                  <span className="dash-bar block h-full rounded-full" style={{ width: `${share(p.times, most)}%`, background: COLOR.cost }} />
                </span>
                <b className="w-8 text-end tabular-nums">{`×${p.times}`}</b>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// ——— suppliers' delivery record ———

export function SupplierScores({ data, t, className }: { data: CeoDashboard; t: T; className?: string }) {
  return (
    <Panel title={t("dash.scores")} note={t("dash.scores-note")} className={className}>
      {data.supplierScores.length === 0 ? (
        <Waiting text={t("dash.scores-empty")} t={t} />
      ) : (
        <ul className="flex flex-col divide-y">
          {data.supplierScores.map((s) => (
            <li key={s.name} className="flex items-center gap-3 py-2.5">
              {s.onTime == null ? (
                <span className="flex size-14 shrink-0 items-center justify-center rounded-full bg-muted text-xs text-muted-foreground">—</span>
              ) : (
                <MiniRing value={s.onTime} color={s.onTime >= 85 ? COLOR.good : s.onTime >= 60 ? COLOR.warn : COLOR.critical} label={t("dash.on-time")} />
              )}
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-medium">{s.name}</span>
                <span className="block text-xs text-muted-foreground">
                  {s.onTime == null
                    ? t("dash.no-receipts")
                    : [t("dash.on-time"), s.leadDays != null && fill(t("dash.lead-days"), { n: s.leadDays }), s.orders === 1 ? t("dash.receipts-1") : fill(t("dash.receipts"), { n: s.orders })].filter(Boolean).join(" · ")}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  )
}

// ——— smart suggestions ———

type Tone = "critical" | "serious" | "warn" | "info"
export interface AttentionItem {
  key: string
  tone: Tone
  text: string
  go: string
}

/** what needs the CEO now, worked out from the numbers on this screen (no AI needed, always up to date) */
export function attentionItems(data: CeoDashboard, t: T): AttentionItem[] {
  const out: AttentionItem[] = []
  const money = (v: number) => `EGP ${wholeMoney(v)}`
  for (const a of data.aging) {
    if (a.others) continue
    if (a.lateMore > 0) out.push({ key: `more-${a.customer}`, tone: "critical", text: fill(t("dash.att.late-more"), { c: a.customer, v: money(a.lateMore) }), go: "accounts-receivable" })
    else if (a.late60 > 0) out.push({ key: `60-${a.customer}`, tone: "serious", text: fill(t("dash.att.late-60"), { c: a.customer, v: money(a.late60) }), go: "accounts-receivable" })
  }
  if (data.inProgress.notInvoiced > 0) out.push({ key: "not-invoiced", tone: "serious", text: fill(t("dash.att.not-invoiced"), { n: data.inProgress.notInvoiced, v: money(data.inProgress.notInvoicedValue) }), go: "accounts-receivable" })
  for (const r of data.stock.runningOut) if (r.daysLeft != null && r.daysLeft <= 7) out.push({ key: `stock-${r.name}`, tone: "serious", text: fill(t("dash.att.stock"), { p: r.name, n: r.daysLeft }), go: "inventory" })
  if (data.inProgress.approvals > 0) out.push({ key: "approvals", tone: "warn", text: fill(t("dash.att.approvals"), { n: data.inProgress.approvals }), go: "approve-sales-orders" })
  if (data.weOwe.dueIn7Days > 0) out.push({ key: "due", tone: "warn", text: fill(t("dash.att.due"), { v: money(data.weOwe.dueIn7Days) }), go: "accounts-payable" })
  if (data.profit.ordersCostUnknown > 0) out.push({ key: "cost", tone: "info", text: fill(t("dash.att.cost"), { n: data.profit.ordersCostUnknown }), go: "sales-orders" })
  const rank: Record<Tone, number> = { critical: 0, serious: 1, warn: 2, info: 3 }
  return out.map((item, i) => ({ item, i })).sort((a, b) => rank[a.item.tone] - rank[b.item.tone] || a.i - b.i).map((x) => x.item)
}

const TONE: Record<Tone, { color: string; icon: typeof XOctagon }> = {
  critical: { color: COLOR.critical, icon: XOctagon },
  serious: { color: COLOR.serious, icon: AlertTriangle },
  warn: { color: COLOR.warn, icon: Clock },
  info: { color: COLOR.cost, icon: Sparkles },
}

export function Attention({ data, t, className, onNavigate }: { data: CeoDashboard; t: T; className?: string; onNavigate?: (m: string) => void }) {
  const items = attentionItems(data, t)
  return (
    <Panel title={t("dash.attention")} note={t("dash.attention-note")} className={className}>
      {items.length === 0 ? (
        <p className="flex items-center gap-2 py-6 text-sm text-muted-foreground">
          <CheckCircle2 className="size-4" style={{ color: COLOR.good }} aria-hidden="true" />
          {t("dash.att.none")}
        </p>
      ) : (
        <ul data-dash-in="" className="flex flex-col gap-2">
          {items.map((i) => {
            const { color, icon: Icon } = TONE[i.tone]
            return (
              <li key={i.key}>
                <button type="button" onClick={onNavigate && (() => onNavigate(i.go))} className="flex w-full items-center gap-3 rounded-xl border px-3 py-2.5 text-start hover:bg-muted/40 max-md:min-h-11">
                  <span className="flex size-8 shrink-0 items-center justify-center rounded-full" style={{ background: `color-mix(in oklab, ${color} 18%, transparent)`, color }}>
                    <Icon className="size-4" aria-hidden="true" />
                  </span>
                  <span className="min-w-0 flex-1 text-sm">{i.text}</span>
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </Panel>
  )
}

export type AiTool = "demand" | "pricing" | "churn"

/** the AI tools kept from the old Analytics; each runs on request (it costs an AI call), on this screen's numbers */
export function AiTools({ t, className, busy, results, onAsk }: { t: T; className?: string; busy?: AiTool | null; results?: Partial<Record<AiTool, ReactNode>>; onAsk?: (tool: AiTool) => void }) {
  const tools: { key: AiTool; icon: typeof TrendingUp }[] = [
    { key: "demand", icon: TrendingUp },
    { key: "pricing", icon: Sparkles },
    { key: "churn", icon: UserX },
  ]
  return (
    <div className={cn("grid gap-4 md:grid-cols-3", className)}>
      {tools.map(({ key, icon: Icon }) => (
        <Panel key={key} title={t(`dash.ai.${key}`)} note={t(`dash.ai.${key}-note`)}>
          <div className="flex flex-1 flex-col justify-end gap-3">
            {results?.[key] ?? (
              <span className="flex size-10 items-center justify-center rounded-full bg-muted" aria-hidden="true">
                <Icon className="size-5" />
              </span>
            )}
            <Button variant="outline" className="w-full max-md:min-h-11" disabled={!onAsk || busy === key} onClick={() => onAsk?.(key)}>
              <Sparkles className="size-4" aria-hidden="true" />
              {busy === key ? t("dash.ai.busy") : t("dash.ai.ask")}
            </Button>
          </div>
        </Panel>
      ))}
    </div>
  )
}

