"use client"

// "Send to customer" (owner request 2026-11-27): the window behind the Send button of a quotation or a sales order.
// Shows who the e-mail will go to (the customer's purchasing contact and main e-mail, editable) and earlier sends.
// Nothing is sent until the person presses Send. The document goes as a PDF (POST /api/document-email).
// A sales order also offers "Everything for this order" (2026-12-31): the order, its invoices, their e-invoices and the
// signed delivery permits in one e-mail (/api/document-email/everything), with the list of what goes shown first.
import { useEffect, useState } from "react"
import { Mail, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { formatDateTime } from "@/lib/format"
import type { DocEmailView, DocKind } from "@/lib/email/document-email"
import type { OrderPackView } from "@/lib/email/order-pack"

export function SendToCustomerButton(props: { kind: DocKind; id: number | string; size?: "sm" | "default"; className?: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <>
      <Button type="button" size={props.size || "sm"} variant="outline" className={`gap-2 ${props.className || ""}`} onClick={() => setOpen(true)}>
        <Mail className="h-4 w-4" />
        {t("send.to-customer")}
      </Button>
      {open && <SendToCustomerDialog kind={props.kind} id={props.id} open={open} onOpenChange={setOpen} />}
    </>
  )
}

export function SendToCustomerDialog(props: { kind: DocKind; id: number | string; open: boolean; onOpenChange: (open: boolean) => void }) {
  const { t, language } = useI18n()
  const [view, setView] = useState<(DocEmailView & Partial<Pick<OrderPackView, "invoices" | "permits" | "parts">>) | null>(null)
  const [mode, setMode] = useState<"one" | "all">("one")
  const all = props.kind === "sales-order" && mode === "all"
  const [to, setTo] = useState("")
  const [loading, setLoading] = useState(true)
  const [sending, setSending] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  // a big order goes in several e-mails: after a failed one, Send continues from it (same addresses)
  const [resume, setResume] = useState<{ part: number; to: string } | null>(null)
  const ar = language === "ar"

  useEffect(() => {
    if (!props.open) return
    let live = true
    setLoading(true)
    setMessage(null)
    setView(null)
    setResume(null)
    const id = encodeURIComponent(String(props.id))
    fetch(all ? `/api/document-email/everything?id=${id}` : `/api/document-email?kind=${props.kind}&id=${id}`)
      .then(async (r) => {
        const body = await r.json().catch(() => null)
        if (!live) return
        if (!r.ok || !body) {
          setMessage({ text: r.status === 403 && all ? t("send.all-not-allowed") : t("send.load-failed"), ok: false })
          return
        }
        setView(body)
        setTo((body.suggested || []).join(", "))
      })
      .catch(() => live && setMessage({ text: t("send.load-failed"), ok: false }))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [props.open, props.kind, props.id, all, t])

  const sentBefore = (view?.history || []).some((h) => h.status === "sent")

  const send = async () => {
    if (!to.trim()) {
      setMessage({ text: t("send.need-address"), ok: false })
      return
    }
    const continuing = all && resume && resume.to === to ? resume.part : 0
    if (!continuing && sentBefore && !window.confirm(t("send.again-confirm"))) return
    setSending(true)
    setMessage(null)
    let part = continuing || 1
    let parts = 1
    let linkedCount = 0
    try {
      // one request per e-mail: "everything" of a big order goes in several (the answer says how many)
      for (;;) {
        if (parts > 1) setMessage({ text: fill(t("send.all-part-sending"), { part, parts }), ok: true })
        const r = await fetch(all ? "/api/document-email/everything" : "/api/document-email", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(all ? { id: Number(props.id), to, part } : { kind: props.kind, id: Number(props.id), to }),
        })
        const body = await r.json().catch(() => null)
        if (body?.email) setView(body.email)
        if (!r.ok || body?.status !== "sent") {
          const reason = (ar ? body?.errorAr : body?.error) || body?.error || t("send.failed")
          if (all && parts > 1) {
            setResume({ part, to })
            setMessage({ text: `${fill(t("send.all-part-failed"), { part, parts })} ${reason}`, ok: false })
          } else setMessage({ text: reason, ok: false })
          return
        }
        linkedCount += Array.isArray(body.linked) ? body.linked.length : 0
        parts = Number(body.parts) || 1
        if (!all || part >= parts) {
          setResume(null)
          const many = parts > 1 ? ` ${fill(t("send.all-parts-sent"), { parts })}` : ""
          const linked = linkedCount ? ` ${fill(t("send.all-linked"), { n: linkedCount })}` : ""
          setMessage({ text: fill(t("send.sent"), { to: (body.to || []).join(", ") }) + many + linked, ok: true })
          return
        }
        part += 1
      }
    } catch {
      if (all && parts > 1) setResume({ part, to })
      setMessage({ text: all && parts > 1 ? fill(t("send.all-part-failed"), { part, parts }) : t("send.failed"), ok: false })
    } finally {
      setSending(false)
    }
  }

  const title = props.kind === "quotation" ? t("send.title-quotation") : all ? t("send.title-all") : t("send.title-sales-order")
  const description = all ? "send.all-description" : "send.description"
  return (
    <Dialog open={props.open} onOpenChange={(o) => !sending && props.onOpenChange(o)}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{view ? `${title} ${view.number}` : title}</DialogTitle>
          <DialogDescription>{view?.customerName ? fill(t(description), { customer: view.customerName }) : t("send.description-plain")}</DialogDescription>
        </DialogHeader>
        {props.kind === "sales-order" && (
          <div className="flex flex-wrap gap-2" role="group" aria-label={t("send.title-sales-order")}>
            {(["one", "all"] as const).map((m) => (
              <Button key={m} type="button" size="sm" variant={mode === m ? "default" : "outline"} aria-pressed={mode === m} disabled={sending} onClick={() => setMode(m)}>
                {t(m === "one" ? "send.mode-one" : "send.mode-all")}
              </Button>
            ))}
          </div>
        )}
        {loading ? (
          <div className="flex justify-center py-6"><Loader2 className="h-5 w-5 animate-spin" /></div>
        ) : (
          <div className="space-y-3">
            {view && !view.dbReady && <p className="text-sm text-amber-700 dark:text-amber-300">{t("send.db-update-needed")}</p>}
            {view && !view.configured && <p className="text-sm text-amber-700 dark:text-amber-300">{t("send.not-configured")}</p>}
            <div className="space-y-1">
              <Label htmlFor="send-to">{t("send.to")}</Label>
              <Input id="send-to" dir="ltr" value={to} onChange={(e) => setTo(e.target.value)} placeholder="purchasing@example.com, info@example.com" />
              <p className="text-xs text-muted-foreground">{view && !view.suggested.length ? t("send.no-suggested") : t(all ? "send.all-to-hint" : "send.to-hint")}</p>
            </div>
            {all && view ? <PackContents view={view} /> : <p className="text-xs text-muted-foreground">{t("send.pdf-note")}</p>}
            {view && view.history.length > 0 && (
              <div className="space-y-1">
                <p className="text-sm font-medium">{t("send.history")}</p>
                <ul className="text-xs space-y-1 max-h-32 overflow-y-auto">
                  {view.history.map((h, i) => (
                    <li key={i} className={h.status === "sent" ? "text-emerald-800 dark:text-emerald-300" : "text-muted-foreground"}>
                      {formatDateTime(h.at, language)} — {h.status === "sent" ? fill(t("send.history-sent"), { to: h.sentTo }) : fill(t("send.history-failed"), { reason: h.error || h.status })}
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {message && (
              <p role="status" className={`text-sm ${message.ok ? "text-emerald-800 dark:text-emerald-300" : "text-red-700 dark:text-red-300"}`}>
                {message.text}
              </p>
            )}
          </div>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)} disabled={sending}>
            {t("action.close")}
          </Button>
          <Button onClick={send} disabled={loading || sending || !view || !view.dbReady || !view.configured} className="gap-2">
            {sending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Mail className="h-4 w-4" />}
            {sending ? t("send.sending") : all && resume && resume.to === to ? fill(t("send.all-continue"), { part: resume.part }) : sentBefore ? t("send.again") : t("send.send")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** "Everything for this order": what goes, and what is left out (and why), before Send is pressed. */
function PackContents({ view }: { view: { number: string } & Partial<Pick<OrderPackView, "invoices" | "permits" | "parts">> }) {
  const { t } = useI18n()
  const muted = "text-muted-foreground"
  const invoices = view.invoices || []
  return (
    <div className="space-y-1">
      <p className="text-sm font-medium">{t("send.all-contents")}</p>
      <ul className="text-xs space-y-1 max-h-40 overflow-y-auto">
        <li>{fill(t("send.all-so"), { no: view.number })}</li>
        {invoices.map((i) => (
          <li key={`i-${i.number}`} className={i.eInvoice === "reversed" ? muted : ""}>
            {fill(t(i.eInvoice === "issued" ? "send.all-inv-issued" : i.eInvoice === "reversed" ? "send.all-inv-reversed" : "send.all-inv-not-issued"), { no: i.number })}
          </li>
        ))}
        {!invoices.length && <li className={muted}>{t("send.all-no-invoices")}</li>}
        {(view.permits || []).map((p) => (
          <li key={`p-${p.number}`} className={p.signed ? "" : muted}>
            {fill(t(p.signed ? "send.all-dp-signed" : "send.all-dp-unsigned"), { no: p.number })}
          </li>
        ))}
      </ul>
      {(view.parts || 1) > 1 && <p className="text-xs font-medium">{fill(t("send.all-parts"), { parts: view.parts! })}</p>}
      <p className="text-xs text-muted-foreground">{t("send.all-note")}</p>
    </div>
  )
}
