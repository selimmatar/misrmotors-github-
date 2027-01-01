"use client"

// Delivery on a quotation / sales order (owner approved 2026-12-14): the zone (or no delivery), its amount (filled from
// the zone, can be changed) and «إضافة التوصيل إلى أسعار الأصناف». The CEO / admin set the zones and their amounts from
// the same place. The rules are in lib/delivery-cost.ts.
import { useCallback, useEffect, useState } from "react"
import { Plus, Settings2, Truck } from "lucide-react"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { type DeliveryChoice, type DeliveryZone, NO_DELIVERY, spreadShare } from "@/lib/delivery-cost"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Switch } from "@/components/ui/switch"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog"

let cache: Promise<DeliveryZone[]> | null = null
const loadZones = (fresh = false) => {
  if (!cache || fresh)
    cache = fetch("/api/delivery-zones")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((b) => (Array.isArray(b?.zones) ? (b.zones as DeliveryZone[]) : []))
      .catch((e) => {
        cache = null
        throw e
      })
  return cache
}

export function useDeliveryZones() {
  const [zones, setZones] = useState<DeliveryZone[] | null>(null)
  const [failed, setFailed] = useState(false)
  const reload = useCallback((fresh = false) => {
    setFailed(false)
    loadZones(fresh).then(setZones, () => setFailed(true))
  }, [])
  useEffect(() => reload(), [reload])
  return { zones, failed, reload, setZones }
}

export const zoneName = (z: DeliveryZone | undefined, language: string) => (z ? (language === "ar" ? z.nameAr || z.nameEn : z.nameEn || z.nameAr) : "")

const fmt = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 0, maximumFractionDigits: 2 })

export function DeliveryFields({
  value,
  onChange,
  itemsValue,
  canEditZones = false,
  disabled = false,
}: {
  value: DeliveryChoice
  onChange: (v: DeliveryChoice) => void
  /** the items' value before any delivery is spread into them (for the "prices go up by" note) */
  itemsValue: number
  canEditZones?: boolean
  disabled?: boolean
}) {
  const { t, language } = useI18n()
  const { zones, failed, reload, setZones } = useDeliveryZones()
  const [editing, setEditing] = useState(false)
  const shown = (zones || []).filter((z) => z.active || z.id === value.zoneId)
  const amount = value.amount ?? 0
  const share = spreadShare(itemsValue, amount)

  const pickZone = (raw: string) => {
    if (raw === "none") return onChange(NO_DELIVERY)
    const z = (zones || []).find((x) => String(x.id) === raw)
    if (z) onChange({ zoneId: z.id, amount: z.defaultAmount, inPrices: value.zoneId !== null && value.inPrices && z.defaultAmount > 0 })
  }

  return (
    <div className="space-y-3 rounded-lg border p-3">
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-2 text-sm font-semibold">
          <Truck className="size-4 text-primary" aria-hidden="true" /> {t("delivery.title")}
        </p>
        {canEditZones && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(true)} className="max-md:min-h-11">
            <Settings2 className="size-4" aria-hidden="true" /> {t("delivery.edit-zones")}
          </Button>
        )}
      </div>
      {failed && (
        <p className="text-xs text-destructive">
          {t("delivery.load-failed")}{" "}
          <button type="button" className="underline" onClick={() => reload(true)}>
            {t("delivery.try-again")}
          </button>
        </p>
      )}
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1">
          <Label htmlFor="delivery-zone">{t("delivery.zone")}</Label>
          <Select value={value.zoneId === null ? "none" : String(value.zoneId)} onValueChange={pickZone} disabled={disabled || !zones}>
            <SelectTrigger id="delivery-zone" className="w-full max-md:min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">{t("delivery.none")}</SelectItem>
              {shown.map((z) => (
                <SelectItem key={z.id} value={String(z.id)}>
                  {zoneName(z, language)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {value.zoneId !== null && (
          <div className="space-y-1">
            <Label htmlFor="delivery-amount">{t("delivery.amount")}</Label>
            <Input
              id="delivery-amount"
              type="number"
              inputMode="decimal"
              min={0}
              step="0.01"
              dir="ltr"
              className="max-md:min-h-11"
              value={value.amount ?? ""}
              disabled={disabled}
              onChange={(e) => {
                const n = e.target.value === "" ? null : Math.max(0, Number(e.target.value) || 0)
                onChange({ ...value, amount: n, inPrices: value.inPrices && (n ?? 0) > 0 })
              }}
            />
          </div>
        )}
      </div>
      {value.zoneId !== null && (
        <div className="space-y-1">
          <div className="flex items-center gap-3">
            <Switch
              id="delivery-in-prices"
              checked={value.inPrices}
              disabled={disabled || !(amount > 0)}
              onCheckedChange={(on) => onChange({ ...value, inPrices: on === true })}
            />
            <Label htmlFor="delivery-in-prices" className="cursor-pointer">
              {t("delivery.in-prices")}
            </Label>
          </div>
          <p className="text-xs text-muted-foreground">
            {value.inPrices
              ? fill(t("delivery.in-prices-on"), { pct: (share * 100).toFixed(1), amount: fmt(amount) })
              : t("delivery.in-prices-off")}
          </p>
        </div>
      )}
      {canEditZones && editing && zones && (
        <ZonesDialog
          zones={zones}
          onClose={() => setEditing(false)}
          onSaved={(z) => {
            setZones(z)
            cache = Promise.resolve(z)
            setEditing(false)
          }}
        />
      )}
    </div>
  )
}

type Row = { id: number | null; nameAr: string; nameEn: string; defaultAmount: string; active: boolean }

export function ZonesDialog({ zones, onClose, onSaved }: { zones: DeliveryZone[]; onClose: () => void; onSaved: (z: DeliveryZone[]) => void }) {
  const { t } = useI18n()
  const [rows, setRows] = useState<Row[]>(() => zones.map((z) => ({ id: z.id, nameAr: z.nameAr, nameEn: z.nameEn, defaultAmount: String(z.defaultAmount), active: z.active })))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState("")
  const set = (i: number, patch: Partial<Row>) => setRows((r) => r.map((x, j) => (j === i ? { ...x, ...patch } : x)))

  const save = async () => {
    setSaving(true)
    setError("")
    try {
      const res = await fetch("/api/delivery-zones", { method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ zones: rows }) })
      const body = await res.json().catch(() => ({}))
      if (!res.ok) throw new Error(body?.error || t("message.error"))
      onSaved(body.zones)
    } catch (e: any) {
      setError(e?.message || t("message.error"))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open onOpenChange={(o) => !o && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>{t("delivery.zones-title")}</DialogTitle>
        </DialogHeader>
        <p className="text-sm text-muted-foreground">{t("delivery.zones-help")}</p>
        <div className="space-y-3">
          {rows.map((r, i) => (
            <div key={r.id ?? `new-${i}`} className="grid gap-2 rounded-md border p-2 sm:grid-cols-[1fr_1fr_8rem_auto] sm:items-end">
              <div className="space-y-1">
                <Label htmlFor={`zone-ar-${i}`}>{t("delivery.zone-name-ar")}</Label>
                <Input id={`zone-ar-${i}`} dir="rtl" value={r.nameAr} onChange={(e) => set(i, { nameAr: e.target.value })} className="max-md:min-h-11" />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`zone-en-${i}`}>{t("delivery.zone-name-en")}</Label>
                <Input id={`zone-en-${i}`} dir="ltr" value={r.nameEn} onChange={(e) => set(i, { nameEn: e.target.value })} className="max-md:min-h-11" />
              </div>
              <div className="space-y-1">
                <Label htmlFor={`zone-amount-${i}`}>{t("delivery.zone-amount")}</Label>
                <Input id={`zone-amount-${i}`} type="number" inputMode="decimal" min={0} step="0.01" dir="ltr" value={r.defaultAmount} onChange={(e) => set(i, { defaultAmount: e.target.value })} className="max-md:min-h-11" />
              </div>
              <div className="flex items-center gap-2 pb-2">
                <Switch id={`zone-on-${i}`} checked={r.active} onCheckedChange={(on) => set(i, { active: on === true })} />
                <Label htmlFor={`zone-on-${i}`}>{t("delivery.zone-active")}</Label>
              </div>
            </div>
          ))}
        </div>
        <Button type="button" variant="outline" onClick={() => setRows((r) => [...r, { id: null, nameAr: "", nameEn: "", defaultAmount: "0", active: true }])} className="max-md:min-h-11">
          <Plus className="size-4" aria-hidden="true" /> {t("delivery.add-zone")}
        </Button>
        {error && <p className="text-sm text-destructive">{error}</p>}
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={saving} className="max-md:min-h-11">
            {t("action.cancel")}
          </Button>
          <Button type="button" onClick={save} disabled={saving} className="max-md:min-h-11">
            {t("action.save")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
