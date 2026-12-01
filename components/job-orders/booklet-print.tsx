"use client"

import { useState } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useI18n } from "@/lib/i18n-context"

// Moved from the job orders screen to the upload links page (owner, 2026-12-01); that page is CEO / admin only.
// CEO / admin: the booklet initials (MH by default), from and to slip numbers (at most 200 pages), opens /api/job-orders/booklets/print in a new tab.
// The purchase-slip booklet (MH-P, A2b) takes the same from / to and opens /api/job-orders/booklets/purchase.
export function BookletPrint() {
  const { t } = useI18n()
  const [kind, setKind] = useState<"slip" | "purchase">("slip")
  const [prefix, setPrefix] = useState("MH")
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const f = Number(from)
  const e = Number(to)
  const initials = prefix.trim().toUpperCase()
  const valid = (kind === "purchase" || /^[A-Z]{1,4}$/.test(initials)) && Number.isInteger(f) && Number.isInteger(e) && f >= 1 && e >= f && e - f <= 199
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!valid) return
        if (kind === "purchase") window.open(`/api/job-orders/booklets/purchase?from=${f}&to=${e}`, "_blank", "noopener")
        else window.open(`/api/job-orders/booklets/print?from=${f}&to=${e}&prefix=${initials}`, "_blank", "noopener")
      }}
    >
      <Select value={kind} onValueChange={(v) => setKind(v as "slip" | "purchase")}>
        <SelectTrigger aria-label={t("jobs.booklet-kind")} className="w-48">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="slip">{t("jobs.booklet-kind.slip")}</SelectItem>
          <SelectItem value="purchase">{t("jobs.booklet-kind.purchase")}</SelectItem>
        </SelectContent>
      </Select>
      {kind === "slip" && <Input value={prefix} maxLength={4} dir="ltr" autoCapitalize="characters" onChange={(ev) => setPrefix(ev.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase())} placeholder={t("jobs.booklet-prefix")} aria-label={t("jobs.booklet-prefix")} title={t("jobs.booklet-prefix-hint")} className="w-20 uppercase" />}
      <Input type="number" inputMode="numeric" min={1} value={from} onChange={(ev) => setFrom(ev.target.value)} placeholder={t("jobs.booklet-from")} aria-label={t("jobs.booklet-from")} className="w-24" />
      <Input type="number" inputMode="numeric" min={1} value={to} onChange={(ev) => setTo(ev.target.value)} placeholder={t("jobs.booklet-to")} aria-label={t("jobs.booklet-to")} className="w-24" />
      <Button type="submit" variant="outline" disabled={!valid} title={t("jobs.booklet-max")}>
        <Printer className="me-2 h-4 w-4" />
        {t("jobs.booklet-print")}
      </Button>
    </form>
  )
}
