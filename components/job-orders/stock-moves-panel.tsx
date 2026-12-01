"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import type { PanelMove, PanelReservation, StockMovesPanel as PanelData } from "@/lib/job-orders/stock-moves"
import { api, errorText, useInFlight } from "@/components/job-orders/shared"

// Job orders A2b (manager): parts reserved for the job. The manager (or the office, for the worker) presses «خدته»,
// «رجعت» or «مش موجود»; each is a move «to check» until the manager confirms it (stock moves only then) or refuses it.
// A confirmed «مش موجود» asks for a stock count check. The worker's own WhatsApp button is Phase B. No cost shown here.
type Kind = "take" | "return" | "missing"
type Draft = { reservation: PanelReservation; kind: Kind; quantity: string }

const KIND_KEY: Record<string, string> = { take: "stockmoves.kind.take", return: "stockmoves.kind.return", missing: "stockmoves.kind.missing" }
const STATE_KEY: Record<string, string> = { to_check: "stockmoves.state.to_check", confirmed: "stockmoves.state.confirmed", refused: "stockmoves.state.refused" }
const RES_KEY: Record<string, string> = { reserved: "stockmoves.res.reserved", taken: "stockmoves.res.taken" }
const STATE_TONE: Record<string, string> = {
  to_check: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  confirmed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  refused: "bg-muted text-muted-foreground line-through",
}

export function StockMovesPanel({ jobId, onChanged }: { jobId: number; onChanged: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const guard = useInFlight()
  const [data, setData] = useState<PanelData | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    const r = await api(`/api/job-orders/${jobId}/stock-moves`)
    if (!r.ok) return setFailed(true)
    setFailed(false)
    setData(r.data as PanelData)
  }, [jobId])
  useEffect(() => {
    load()
  }, [load])

  const oops = (d: any) => toast({ title: t("message.error"), description: errorText(d, language, t("jobs.save-failed")), variant: "destructive" })
  const refresh = () => {
    load()
    onChanged()
  }

  // «خدته» and «مش موجود» are for the whole reserved quantity; what is left over comes back with «رجعت»
  const max = (d: Draft) => (d.kind === "return" ? d.reservation.returnable : d.reservation.quantity)
  const openDraft = (reservation: PanelReservation, kind: Kind) =>
    setDraft({ reservation, kind, quantity: String(kind === "return" ? reservation.returnable : reservation.quantity) })

  const say = () => guard(sayNow)
  const sayNow = async () => {
    if (!draft) return
    setBusy("say")
    const r = await api(`/api/job-orders/${jobId}/stock-moves`, {
      method: "POST",
      body: { reservationId: draft.reservation.id, kind: draft.kind, quantity: Number(draft.quantity) },
    })
    setBusy(null)
    if (!r.ok) return oops(r.data)
    toast({ title: t("stockmoves.said-done") })
    setDraft(null)
    refresh()
  }

  const act = (m: PanelMove, action: "confirm" | "refuse" | "count-checked") => guard(() => actNow(m, action))
  const actNow = async (m: PanelMove, action: "confirm" | "refuse" | "count-checked") => {
    let reason: string | undefined
    if (action === "refuse") {
      const typed = window.prompt(t("stockmoves.refuse-reason"))
      if (typed === null) return
      reason = typed
    }
    setBusy(`${action}-${m.id}`)
    const r = await api(`/api/job-orders/stock-moves/${m.id}`, { method: "PATCH", body: { action, ...(reason ? { reason } : {}) } })
    setBusy(null)
    if (!r.ok) return oops(r.data)
    toast({ title: t(action === "confirm" ? "stockmoves.confirmed-done" : action === "refuse" ? "stockmoves.refused-done" : "stockmoves.count-done") })
    refresh()
  }

  const qty = Number(draft?.quantity)
  const canSay = !!draft && Number.isInteger(qty) && qty > 0 && qty <= max(draft) && busy === null

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("stockmoves.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {failed && <p className="text-sm text-muted-foreground">{t("stockmoves.load-failed")}</p>}
        {!failed && !data && <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />}
        {data && data.reservations.length === 0 && <p className="text-sm text-muted-foreground">{t("stockmoves.empty")}</p>}
        {data && data.reservations.length > 0 && (
          <ul className="flex flex-col gap-2">
            {data.reservations.map((r) => (
              <li key={r.id} className="flex flex-wrap items-center gap-2 rounded-xl border p-3">
                <span className="font-semibold">{r.name}</span>
                <span className="text-sm" dir="ltr">x{r.quantity}</span>
                <span className="text-sm text-muted-foreground">{t(RES_KEY[r.state] ?? "stockmoves.res.reserved")}</span>
                {r.open && <span className="text-sm text-amber-700 dark:text-amber-300">{t("stockmoves.waiting")}</span>}
                <span className="ms-auto flex flex-wrap gap-2">
                  {r.state === "reserved" && !r.open && (
                    <>
                      <Button type="button" size="sm" onClick={() => openDraft(r, "take")}>{t("stockmoves.kind.take")}</Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => openDraft(r, "missing")}>{t("stockmoves.kind.missing")}</Button>
                    </>
                  )}
                  {r.state === "taken" && !r.open && r.returnable > 0 && (
                    <Button type="button" size="sm" variant="outline" onClick={() => openDraft(r, "return")}>{t("stockmoves.kind.return")}</Button>
                  )}
                </span>
              </li>
            ))}
          </ul>
        )}

        {draft && (
          <div className="flex flex-wrap items-end gap-2 rounded-xl border bg-muted/40 p-3">
            <span className="font-semibold">{t(KIND_KEY[draft.kind])}: {draft.reservation.name}</span>
            <label className="flex flex-col gap-1 text-sm">
              {t("stockmoves.quantity")}
              <Input
                type="number"
                inputMode="numeric"
                min={1}
                max={max(draft)}
                step={1}
                className="w-24"
                dir="ltr"
                value={draft.quantity}
                readOnly={draft.kind !== "return"}
                onChange={(e) => setDraft({ ...draft, quantity: e.target.value })}
              />
            </label>
            <Button type="button" onClick={say} disabled={!canSay}>
              {busy === "say" && <Loader2 className="h-4 w-4 animate-spin" />}
              {t("stockmoves.save")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setDraft(null)} disabled={busy === "say"}>
              {t("stockmoves.cancel")}
            </Button>
          </div>
        )}

        {data && data.moves.length > 0 && (
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">{t("stockmoves.moves")}</h3>
            <ul className="flex flex-col gap-2">
              {data.moves.map((m) => (
                <li key={m.id} className="flex flex-wrap items-center gap-2 rounded-xl border p-3 text-sm">
                  <span className="font-semibold">{t(KIND_KEY[m.kind])}</span>
                  <span>{m.name}</span>
                  <span dir="ltr">x{m.quantity}</span>
                  <span className={`rounded-full px-2 py-0.5 text-xs ${STATE_TONE[m.state] ?? ""}`}>{t(STATE_KEY[m.state] ?? "stockmoves.state.to_check")}</span>
                  {m.kind === "missing" && m.state === "confirmed" && !m.count_checked_at && (
                    <span className="text-amber-700 dark:text-amber-300">{t("stockmoves.check-count")}</span>
                  )}
                  <span className="ms-auto flex flex-wrap gap-2">
                    {m.state === "to_check" && (
                      <>
                        <Button type="button" size="sm" onClick={() => act(m, "confirm")} disabled={busy !== null}>
                          {busy === `confirm-${m.id}` && <Loader2 className="h-4 w-4 animate-spin" />}
                          {t("stockmoves.confirm")}
                        </Button>
                        <Button type="button" size="sm" variant="outline" onClick={() => act(m, "refuse")} disabled={busy !== null}>
                          {t("stockmoves.refuse")}
                        </Button>
                      </>
                    )}
                    {m.kind === "missing" && m.state === "confirmed" && !m.count_checked_at && (
                      <Button type="button" size="sm" variant="outline" onClick={() => act(m, "count-checked")} disabled={busy !== null}>
                        {t("stockmoves.count-checked")}
                      </Button>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
        )}
      </CardContent>
    </Card>
  )
}
