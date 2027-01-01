"use client"

// The real delivery cost of a delivery permit (owner 2026-12-14): the accountant, the CEO and admin enter what the
// delivery actually cost; the order's estimate is shown next to it. Rules: lib/delivery-cost-db.ts.
import { useEffect, useState } from "react"
import { Truck } from "lucide-react"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import type { PermitDeliveryCost } from "@/lib/delivery-cost-db"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function PermitDeliveryCostBox({ permitId }: { permitId: string | number }) {
  const { t, language } = useI18n()
  const [view, setView] = useState<PermitDeliveryCost | null>(null)
  const [failed, setFailed] = useState(false)
  const [amount, setAmount] = useState("")
  const [saving, setSaving] = useState(false)
  const [note, setNote] = useState<"" | "saved" | "failed">("")

  useEffect(() => {
    let live = true
    setView(null)
    setFailed(false)
    fetch(`/api/delivery-permits/delivery-cost?permitId=${encodeURIComponent(String(permitId))}`)
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((v: PermitDeliveryCost) => {
        if (!live) return
        setView(v)
        setAmount(v.actual != null ? String(v.actual) : "")
      })
      .catch(() => live && setFailed(true))
    return () => {
      live = false
    }
  }, [permitId])

  if (failed) return <p className="text-xs text-destructive">{t("delivery.load-failed")}</p>
  if (!view) return null

  const save = async () => {
    setSaving(true)
    setNote("")
    try {
      const r = await fetch("/api/delivery-permits/delivery-cost", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ permitId: view.permitId, amount: amount.trim() === "" ? null : Number(amount) }),
      })
      if (!r.ok) throw new Error(String(r.status))
      const v: PermitDeliveryCost = await r.json()
      setView(v)
      setAmount(v.actual != null ? String(v.actual) : "")
      setNote("saved")
    } catch {
      setNote("failed")
    } finally {
      setSaving(false)
    }
  }

  const zone = language === "ar" ? view.zoneNameAr || view.zoneNameEn : view.zoneNameEn || view.zoneNameAr
  const unchanged = (view.actual != null ? String(view.actual) : "") === amount.trim()

  return (
    <div className="space-y-2 rounded-lg border p-3">
      <p className="flex items-center gap-2 text-sm font-semibold">
        <Truck className="size-4 text-primary" aria-hidden="true" /> {t("delivery.real-title")}
      </p>
      <p className="text-xs text-muted-foreground">
        {view.zoneId === null
          ? t("delivery.real-no-delivery")
          : fill(t("delivery.real-estimate"), { zone, amount: fmt(view.estimate ?? 0) })}
        {view.inPrices ? ` ${t("delivery.real-in-prices")}` : ""}
      </p>
      <div className="flex flex-wrap items-end gap-2">
        <div className="space-y-1">
          <Label htmlFor={`real-cost-${view.permitId}`}>{t("delivery.real-amount")}</Label>
          <Input
            id={`real-cost-${view.permitId}`}
            type="number"
            inputMode="decimal"
            min={0}
            step="0.01"
            dir="ltr"
            className="w-40 max-md:min-h-11"
            value={amount}
            onChange={(e) => {
              setAmount(e.target.value)
              setNote("")
            }}
          />
        </div>
        <Button type="button" onClick={save} disabled={saving || unchanged} className="max-md:min-h-11">
          {t("delivery.real-save")}
        </Button>
        {note === "saved" && <span className="text-xs text-green-700">{t("delivery.real-saved")}</span>}
        {note === "failed" && <span className="text-xs text-destructive">{t("delivery.real-failed")}</span>}
      </div>
      {view.orderCost.source !== "none" && (
        <p className="text-xs text-muted-foreground">
          {fill(t("delivery.real-order-total"), {
            amount: fmt(view.orderCost.amount),
            source: t(view.orderCost.source === "actual" ? "delivery.source-actual" : "delivery.source-estimate"),
          })}
        </p>
      )}
      <p className="text-xs text-muted-foreground">{t("delivery.real-help")}</p>
    </div>
  )
}
