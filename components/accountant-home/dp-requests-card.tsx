"use client"
// The CEO's delivery permit requests on the accountant's home (owner 2026-12-30, "B ok"; lib/dp-requests.ts).
// "Make the permit" opens the sales order's Create delivery permit window filled in with what was asked; saving it
// closes the request. "Already made" closes a request whose permit was made another way.
import { useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { DP_REQUEST_HANDOFF_KEY } from "@/lib/dp-requests"
import { Card } from "./cards"
import { COPY, fill, num, type HomeDpRequest, type Lang } from "./copy"

const TAG = "text-[11px] font-semibold tracking-wide"

function RequestRow({ r, lang, onMake, onClosed }: { r: HomeDpRequest; lang: Lang; onMake: (r: HomeDpRequest) => void; onClosed: (r: HomeDpRequest) => void }) {
  const c = COPY[lang]
  // nothing on it can go out yet (not received, or no purchase order): the permit window would only refuse
  const canMake = r.items.length === 0 || r.items.some((i) => i.ready !== false)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const already = async () => {
    if (!window.confirm(c.dprAlreadyConfirm)) return
    setSaving(true)
    setError(null)
    try {
      const res = await fetch("/api/dp-requests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId: r.requestId, action: "done" }) })
      if (!res.ok) {
        const body = await res.json().catch(() => null)
        setError((lang === "ar" ? body?.errorAr : body?.error) || c.dprFailed)
        return
      }
      onClosed(r)
    } catch {
      setError(c.dprFailed)
    } finally {
      setSaving(false)
    }
  }
  return (
    <div className="space-y-2 rounded-xl border p-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <strong dir="ltr">{r.soNumber}</strong>
        <span className="text-sm text-muted-foreground">{r.customerName}</span>
      </div>
      <ul className="text-sm">
        {r.items.map((i) => (
          <li key={i.soItemId}>
            {i.name} × <span dir="ltr">{num(i.quantity, lang)}</span>
            {i.ready === false && (
              <span className="block text-xs text-amber-700 dark:text-amber-400">
                {i.waitingOnPos?.length ? (
                  <>
                    {c.dprOnPo} <bdi dir="ltr">{i.waitingOnPos.join(", ")}</bdi>
                  </>
                ) : (
                  c.dprNoPo
                )}
              </span>
            )}
          </li>
        ))}
      </ul>
      {(r.wantedDate || r.requestedBy) && (
        <p className="text-xs text-muted-foreground">
          {r.wantedDate && <span dir="auto">{fill(c.dprWanted, { d: r.wantedDate })}</span>}
          {r.wantedDate && r.requestedBy && " · "}
          {r.requestedBy && fill(c.dprFrom, { who: r.requestedBy })}
        </p>
      )}
      {r.note && <p className="whitespace-pre-wrap text-sm">{r.note}</p>}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {!canMake && <p className="text-xs text-muted-foreground">{c.dprNothingYet}</p>}
      <div className="flex flex-wrap gap-2">
        <Button size="sm" onClick={() => onMake(r)} disabled={saving || !canMake}>{c.dprMake}</Button>
        <Button size="sm" variant="ghost" onClick={already} disabled={saving}>
          {saving && <Loader2 className="h-4 w-4 me-1 animate-spin" />}
          {c.dprAlready}
        </Button>
      </div>
    </div>
  )
}

export function DpRequestsCard({ requests, lang, onNavigate, onClosed, onLater }: { requests: HomeDpRequest[]; lang: Lang; onNavigate: (moduleId: string) => void; onClosed: (r: HomeDpRequest) => void; onLater: () => void }) {
  const c = COPY[lang]
  const make = (r: HomeDpRequest) => {
    try {
      window.sessionStorage.setItem(DP_REQUEST_HANDOFF_KEY, JSON.stringify(r))
    } catch {
      /* the Sales Orders screen still opens; the accountant opens the window from the order */
    }
    onNavigate("sales-orders")
  }
  return (
    <Card label={c.dprTag}>
      <div>
        <span className={`${TAG} text-violet-700 dark:text-violet-300`}>{c.dprTag}</span>
        <h3 className="text-lg font-semibold">{requests.length === 1 ? c.dprTitleOne : fill(c.dprTitle, { n: num(requests.length, lang) })}</h3>
        <p className="text-sm text-muted-foreground">{c.dprWhy}</p>
      </div>
      {requests.map((r) => <RequestRow key={r.requestId} r={r} lang={lang} onMake={make} onClosed={onClosed} />)}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={onLater}>{c.later}</Button>
      </div>
    </Card>
  )
}
