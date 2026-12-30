"use client"

// The CEO asks the accountant to make a delivery permit (owner-approved 2026-12-30, "B ok"; lib/dp-requests.ts):
// pick the items and quantities still to deliver, a note and the date wanted. The accountant sees it on their home
// page. Also lists this order's earlier requests, and lets the CEO cancel an open one. No e-mail.
import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { formatDate } from "@/lib/format"
import { isPlannedPermit } from "@/lib/dp-planned"
import { DP_REQUEST_NOTE_MAX, lineRemaining, type DpRequestItem } from "@/lib/dp-requests"

export interface DpRequestView {
  requestId: number
  soId: number
  soNumber: string
  customerName: string
  items: DpRequestItem[]
  note: string | null
  wantedDate: string | null
  status: string
  requestedBy: string | null
  createdAt: string
  permitNo: string | null
}

const lineName = (item: any) => String(item?.productName || item?.product_name || item?.outsourcedName || item?.outsourced_name || "")

export function DpRequestDialog(props: { order: any; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, language } = useI18n()
  const ar = language === "ar"
  const order = props.order
  const soId = Number(order?.so_id || order?.soId || order?.id)
  const [permits, setPermits] = useState<any[]>([])
  const [requests, setRequests] = useState<DpRequestView[]>([])
  const [dbReady, setDbReady] = useState(true)
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [qty, setQty] = useState<Record<string, string>>({})
  const [note, setNote] = useState("")
  const [wanted, setWanted] = useState("")
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)

  const load = async () => {
    const [p, r] = await Promise.all([
      fetch(`/api/delivery-permits?soId=${soId}`).then((x) => (x.ok ? x.json() : [])).catch(() => []),
      fetch(`/api/dp-requests?soId=${soId}`).then((x) => (x.ok ? x.json() : null)).catch(() => null),
    ])
    // the same permits the Create delivery permit window counts (sales-order-module.tsx): this order's, not rejected
    setPermits((Array.isArray(p) ? p : []).filter((dp: any) => (String(dp.sales_order_id) === String(soId) || String(dp.salesOrderId) === String(soId)) && isPlannedPermit(dp)))
    setRequests(r?.requests || [])
    setDbReady(r?.dbReady !== false)
  }

  useEffect(() => {
    if (!props.open || !soId) return
    let live = true
    setLoading(true)
    setMessage(null)
    setQty({})
    setNote("")
    setWanted("")
    load().finally(() => live && setLoading(false))
    return () => {
      live = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.open, soId])

  const lines = (order?.items || []).map((item: any) => ({ item, id: String(item.id || item.so_item_id), name: lineName(item), ...lineRemaining(item, permits) }))
  const askable = lines.filter((l: any) => l.open > 0)

  const fillAll = () => setQty(Object.fromEntries(askable.map((l: any) => [l.id, String(l.open)])))

  const send = async () => {
    const items = askable.map((l: any) => ({ soItemId: Number(l.id), quantity: Number(qty[l.id] || 0) })).filter((i: any) => i.quantity > 0)
    if (!items.length) {
      setMessage({ text: t("dpr.choose-items"), ok: false })
      return
    }
    const over = askable.find((l: any) => Number(qty[l.id] || 0) > l.open)
    if (over) {
      setMessage({ text: fill(t("dpr.too-many"), { item: over.name, open: over.open }), ok: false })
      return
    }
    setSaving(true)
    setMessage(null)
    try {
      const r = await fetch("/api/dp-requests", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ soId, items, note, wantedDate: wanted || null }),
      })
      const body = await r.json().catch(() => null)
      if (!r.ok) {
        setMessage({ text: (ar ? body?.errorAr : body?.error) || body?.error || t("dpr.failed"), ok: false })
        return
      }
      setMessage({ text: t("dpr.sent"), ok: true })
      setQty({})
      setNote("")
      setWanted("")
      await load()
    } catch {
      setMessage({ text: t("dpr.failed"), ok: false })
    } finally {
      setSaving(false)
    }
  }

  const cancel = async (requestId: number) => {
    if (!window.confirm(t("dpr.cancel-confirm"))) return
    const r = await fetch("/api/dp-requests", { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ requestId, action: "cancel" }) })
    const body = await r.json().catch(() => null)
    if (!r.ok) setMessage({ text: (ar ? body?.errorAr : body?.error) || body?.error || t("dpr.failed"), ok: false })
    await load()
  }

  return (
    <Dialog open={props.open} onOpenChange={(o) => !saving && props.onOpenChange(o)}>
      <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{fill(t("dpr.title"), { so: order?.soNumber || order?.so_number || "" })}</DialogTitle>
          <DialogDescription>{t("dpr.description")}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <div className="space-y-4">
            {!dbReady && <p className="text-sm text-amber-700 dark:text-amber-300">{t("dpr.db-update-needed")}</p>}
            {askable.length === 0 ? (
              <p className="text-sm text-muted-foreground">{t("dpr.nothing-left")}</p>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <p className="text-sm font-medium">{t("dpr.items")}</p>
                  <Button type="button" size="sm" variant="outline" onClick={fillAll} disabled={saving}>{t("dpr.all-left")}</Button>
                </div>
                {askable.map((l: any) => (
                  <div key={l.id} className="flex flex-wrap items-center gap-3 rounded border p-2">
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium">{l.name || t("common.unknown-item")}</p>
                      <p className="text-xs text-muted-foreground">
                        {fill(t("dpr.line-left"), { ordered: l.ordered, open: l.open })}
                        {l.partlyReceived && <> · {fill(t("dpr.arrived"), { n: Number(l.item.receivedQuantity) || 0 })}</>}
                      </p>
                    </div>
                    <Input
                      type="number"
                      min="0"
                      max={l.open}
                      step="1"
                      className="w-24"
                      aria-label={fill(t("dpr.quantity-for"), { item: l.name })}
                      value={qty[l.id] ?? ""}
                      placeholder="0"
                      onChange={(e) => setQty((q) => ({ ...q, [l.id]: e.target.value }))}
                      disabled={saving}
                    />
                  </div>
                ))}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="space-y-1">
                <Label htmlFor="dpr-wanted">{t("dpr.wanted-date")}</Label>
                <Input id="dpr-wanted" type="date" value={wanted} onChange={(e) => setWanted(e.target.value)} disabled={saving} />
              </div>
              <div className="space-y-1 sm:col-span-2">
                <Label htmlFor="dpr-note">{t("dpr.note")}</Label>
                <Textarea id="dpr-note" rows={2} maxLength={DP_REQUEST_NOTE_MAX} value={note} onChange={(e) => setNote(e.target.value)} disabled={saving} />
              </div>
            </div>
            {requests.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">{t("dpr.earlier")}</p>
                <ul className="space-y-1 text-xs">
                  {requests.map((r) => (
                    <li key={r.requestId} className="flex flex-wrap items-center gap-2 rounded border px-2 py-1">
                      <span>{formatDate(r.createdAt, language)}</span>
                      <span>{r.items.map((i) => `${i.name} × ${i.quantity}`).join("، ")}</span>
                      <span className="font-medium">
                        {r.status === "done" ? fill(t("dpr.status-done"), { dp: r.permitNo || "" }) : t(`dpr.status-${r.status}`)}
                      </span>
                      {r.status === "open" && (
                        <Button type="button" size="sm" variant="ghost" className="h-6 px-2 text-xs" onClick={() => cancel(r.requestId)}>
                          {t("dpr.cancel")}
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {message && (
              <p role="status" className={`text-sm ${message.ok ? "text-emerald-800 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>{message.text}</p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={saving}>{t("action.close")}</Button>
          <Button onClick={send} disabled={loading || saving || !dbReady || askable.length === 0}>
            {saving && <Loader2 className="h-4 w-4 me-1 animate-spin" />}
            {t("dpr.send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Shown at the top of the "Create delivery permit" window when it was opened from the CEO's request. */
export function DpRequestBanner({ request }: { request: DpRequestView }) {
  const { t, language } = useI18n()
  return (
    <div className="rounded-md border border-violet-300 bg-violet-50 p-3 text-sm text-violet-900 dark:border-violet-700 dark:bg-violet-950 dark:text-violet-100">
      <p className="font-medium">{fill(t("dpr.banner"), { who: request.requestedBy || t("dpr.the-ceo") })}</p>
      <p>{request.items.map((i) => `${i.name} × ${i.quantity}`).join("، ")}</p>
      {request.wantedDate && <p>{fill(t("dpr.banner-wanted"), { date: formatDate(request.wantedDate, language) })}</p>}
      {request.note && <p className="whitespace-pre-wrap">{request.note}</p>}
      <p className="text-xs opacity-80">{t("dpr.banner-help")}</p>
    </div>
  )
}
