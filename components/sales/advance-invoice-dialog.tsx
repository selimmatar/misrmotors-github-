"use client"

// Advance invoice (owner 2026-12-21): invoice chosen lines of a sales order before (or without) a delivery permit,
// e.g. a blanket order paid first and delivered later. Accountant / CEO / admin. Each line shows what is still free to
// invoice; nothing is created until the person presses Create. Rules: lib/invoicing.ts (createAdvanceInvoice).
import { useEffect, useState } from "react"
import { Loader2, Receipt } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"

interface Line {
  soItemId: number
  name: string
  ordered: number
  left: number
  unitPrice: number
}

export function AdvanceInvoiceDialog(props: { soId: number; soNumber?: string; open: boolean; onOpenChange: (open: boolean) => void; onCreated?: () => void }) {
  const { t, language } = useI18n()
  const [lines, setLines] = useState<Line[]>([])
  const [qty, setQty] = useState<Record<number, string>>({})
  const [loading, setLoading] = useState(true)
  const [saving, setSaving] = useState(false)
  const [message, setMessage] = useState<{ text: string; ok: boolean } | null>(null)
  const [overpaid, setOverpaid] = useState(false)
  const ar = language === "ar"

  useEffect(() => {
    if (!props.open) return
    let live = true
    setLoading(true)
    setMessage(null)
    fetch(`/api/accounts-receivable/create-advance?so_id=${props.soId}`)
      .then(async (r) => {
        const body = await r.json().catch(() => null)
        if (!live) return
        if (!r.ok || !body) {
          setMessage({ text: body?.error || t("adv.load-failed"), ok: false })
          return
        }
        setLines(body.lines || [])
        setQty({})
      })
      .catch(() => live && setMessage({ text: t("adv.load-failed"), ok: false }))
      .finally(() => live && setLoading(false))
    return () => {
      live = false
    }
  }, [props.open, props.soId, t])

  const chosen = lines
    .map((l) => ({ line: l, quantity: Number(qty[l.soItemId] || 0) }))
    .filter((c) => Number.isFinite(c.quantity) && c.quantity > 0)
  const beforeVat = Math.round(chosen.reduce((s, c) => s + c.quantity * c.line.unitPrice, 0) * 100) / 100
  const money = (n: number) => n.toLocaleString(ar ? "ar-EG" : "en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

  const create = async (confirmOverpaid = false) => {
    setSaving(true)
    setMessage(null)
    try {
      const r = await fetch("/api/accounts-receivable/create-advance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ so_id: props.soId, lines: chosen.map((c) => ({ so_item_id: c.line.soItemId, quantity: c.quantity })), confirmOverpaid }),
      })
      const body = await r.json().catch(() => null)
      if (!r.ok) {
        setOverpaid(body?.code === "REISSUE_OVERPAID")
        setMessage({ text: (ar && body?.errorAr) || body?.error || t("adv.failed"), ok: false })
        return
      }
      setOverpaid(false)
      setMessage({ text: fill(t("adv.created"), { number: body?.invoiceNumber || "" }), ok: true })
      setQty({})
      props.onCreated?.()
    } catch {
      setMessage({ text: t("adv.failed"), ok: false })
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle className="flex items-center gap-2">
            <Receipt className="h-5 w-5" /> {t("adv.title")} {props.soNumber ? `· ${props.soNumber}` : ""}
          </DialogTitle>
          <DialogDescription>{t("adv.explain")}</DialogDescription>
        </DialogHeader>
        {loading ? (
          <div className="flex justify-center py-6">
            <Loader2 className="h-5 w-5 animate-spin" />
          </div>
        ) : (
          <div className="max-h-[50vh] overflow-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-muted-foreground">
                  <th className="text-start p-2">{t("adv.item")}</th>
                  <th className="text-end p-2">{t("adv.ordered")}</th>
                  <th className="text-end p-2">{t("adv.left")}</th>
                  <th className="text-end p-2">{t("adv.unit-price")}</th>
                  <th className="text-end p-2">{t("adv.invoice-now")}</th>
                </tr>
              </thead>
              <tbody>
                {lines.map((l) => (
                  <tr key={l.soItemId} className="border-t">
                    <td className="p-2">{l.name}</td>
                    <td className="p-2 text-end">{l.ordered}</td>
                    <td className="p-2 text-end">{l.left}</td>
                    <td className="p-2 text-end">{money(l.unitPrice)}</td>
                    <td className="p-2 text-end">
                      <Input
                        type="number"
                        min={0}
                        max={l.left}
                        step="any"
                        className="w-24 ms-auto text-end"
                        aria-label={fill(t("adv.qty-for"), { item: l.name })}
                        disabled={l.left <= 0}
                        value={qty[l.soItemId] ?? ""}
                        onChange={(e) => setQty((q) => ({ ...q, [l.soItemId]: e.target.value }))}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
            {lines.length === 0 && !message && <p className="p-2 text-muted-foreground">{t("adv.nothing-left")}</p>}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <Button type="button" variant="ghost" size="sm" disabled={loading || lines.every((l) => l.left <= 0)} onClick={() => setQty(Object.fromEntries(lines.map((l) => [l.soItemId, l.left > 0 ? String(l.left) : ""])))}>
            {t("adv.fill-all")}
          </Button>
          <span>
            {t("adv.before-vat")}: <b>{money(beforeVat)}</b>
          </span>
        </div>
        {message && <p className={message.ok ? "text-sm text-green-700 dark:text-green-400" : "text-sm text-destructive"}>{message.text}</p>}
        <DialogFooter>
          <Button variant="outline" onClick={() => props.onOpenChange(false)}>
            {t("action.close")}
          </Button>
          {overpaid ? (
            <Button disabled={saving} onClick={() => create(true)}>
              {t("adv.confirm-credit")}
            </Button>
          ) : (
            <Button disabled={saving || chosen.length === 0} onClick={() => create(false)}>
              {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : t("adv.create")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
