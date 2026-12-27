"use client"

import { useState } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useI18n } from "@/lib/i18n-context"

// Moved from the job orders screen to the upload links page (owner, 2026-12-01); that page is CEO / admin only.
// Only the purchase-slip booklet (MH-P, A2b) is printed here: from / to (at most 200 pages), opens
// /api/job-orders/booklets/purchase. Job slips are printed per worker from «دفاتر أوامر الشغل لكل فني»; the job-slip print
// with free numbering is removed so slip numbers are never given twice (owner, 2026-12-27).
export function BookletPrint() {
  const { t } = useI18n()
  const [from, setFrom] = useState("")
  const [to, setTo] = useState("")
  const f = Number(from)
  const e = Number(to)
  const valid = Number.isInteger(f) && Number.isInteger(e) && f >= 1 && e >= f && e - f <= 199
  return (
    <form
      className="flex flex-wrap items-center gap-2"
      onSubmit={(ev) => {
        ev.preventDefault()
        if (!valid) return
        window.open(`/api/job-orders/booklets/purchase?from=${f}&to=${e}`, "_blank", "noopener")
      }}
    >
      <span className="text-sm font-medium">{t("jobs.booklet-kind.purchase")}</span>
      <Input type="number" inputMode="numeric" min={1} value={from} onChange={(ev) => setFrom(ev.target.value)} placeholder={t("jobs.booklet-from")} aria-label={t("jobs.booklet-from")} className="w-24" />
      <Input type="number" inputMode="numeric" min={1} value={to} onChange={(ev) => setTo(ev.target.value)} placeholder={t("jobs.booklet-to")} aria-label={t("jobs.booklet-to")} className="w-24" />
      <Button type="submit" variant="outline" disabled={!valid} title={t("jobs.booklet-max")}>
        <Printer className="me-2 h-4 w-4" />
        {t("jobs.booklet-print-purchase")}
      </Button>
    </form>
  )
}
