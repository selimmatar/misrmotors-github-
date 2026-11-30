"use client"

import { useEffect, useState } from "react"
import { KpiTile } from "@/components/erp/kpi-tile"
import { PageHeader } from "@/components/erp/page-header"
import { useI18n } from "@/lib/i18n-context"
import { api } from "@/components/job-orders/shared"

export type JobTab = "jobs" | "slips" | "attention"

// Maintenance dashboard: three numbers, each opens the matching tab of the job-orders screen.
export function MaintenanceDashboardModule({ onOpenTab }: { onOpenTab: (tab: JobTab, today?: boolean) => void }) {
  const { t } = useI18n()
  const [counts, setCounts] = useState<{ todayOpen: number; slipsToCheck: number; late: number } | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let on = true
    api("/api/job-orders/summary").then((r) => {
      if (!on) return
      if (r.ok) setCounts(r.data)
      else setFailed(true)
    })
    return () => {
      on = false
    }
  }, [])

  const value = (n: number | undefined) => (counts ? String(n ?? 0) : "-")
  return (
    <div className="flex flex-col gap-4">
      <PageHeader title={t("module.maintenance-dashboard")} subtitle={t("jobs.dash.subtitle")} />
      {failed && <p className="text-sm text-muted-foreground">{t("jobs.load-failed")}</p>}
      <div className="grid gap-3 sm:grid-cols-3">
        <KpiTile strong label={t("jobs.dash.today-open")} value={value(counts?.todayOpen)} onClick={() => onOpenTab("jobs", true)} />
        <KpiTile label={t("jobs.dash.slips")} value={value(counts?.slipsToCheck)} onClick={() => onOpenTab("slips")} />
        <KpiTile label={t("jobs.dash.late")} value={value(counts?.late)} onClick={() => onOpenTab("attention")} />
      </div>
    </div>
  )
}
