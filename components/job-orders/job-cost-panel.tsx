"use client"

import { useEffect, useState } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { useI18n } from "@/lib/i18n-context"
import type { JobCost } from "@/lib/job-orders/job-cost"
import { api } from "@/components/job-orders/shared"

// Job orders A2b (manager): what the job cost against the approved quote, and the printable cost report.
// Internal only: workers never see this panel (it carries costs and transport).
const amount = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const WARNING_KEY: Record<string, string> = {
  cost_above_quote: "cost.warn.cost_above_quote",
  unconfirmed_purchases: "cost.warn.unconfirmed_purchases",
  open_advance: "cost.warn.open_advance",
}

export function JobCostPanel({ jobId, refreshKey }: { jobId: number; refreshKey?: unknown }) {
  const { t } = useI18n()
  const [data, setData] = useState<JobCost | null>(null)
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let live = true
    api(`/api/job-orders/${jobId}/cost`).then((r) => {
      if (!live) return
      setFailed(!r.ok)
      setData(r.ok ? (r.data as JobCost) : null)
    })
    return () => {
      live = false
    }
  }, [jobId, refreshKey])

  const row = (label: string, value: number | null, strong = false) => (
    <div className={`flex justify-between gap-4 ${strong ? "font-semibold" : ""}`}>
      <span className={strong ? "" : "text-muted-foreground"}>{label}</span>
      <span dir="ltr">{value === null ? "—" : amount(value)}</span>
    </div>
  )

  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between gap-2">
        <CardTitle>{t("cost.title")}</CardTitle>
        <Button type="button" variant="outline" size="sm" onClick={() => window.open(`/api/job-orders/${jobId}/cost/print`, "_blank", "noopener")}>
          <Printer className="me-1 h-4 w-4" />
          {t("cost.print")}
        </Button>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {failed && <p className="text-destructive">{t("cost.load-failed")}</p>}
        {data && (
          <>
            {data.warnings.map((w) => (
              <p key={w} className="rounded-md bg-amber-100 px-3 py-2 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100">{t(WARNING_KEY[w] ?? w)}</p>
            ))}
            {data.stockParts.length > 0 && (
              <div>
                <p className="font-medium">{t("cost.stock-parts")}</p>
                {data.stockParts.map((s, i) => (
                  <div key={i} className="flex justify-between gap-4">
                    <span>{s.name} × {s.quantity}</span>
                    <span dir="ltr">{amount(s.total)}</span>
                  </div>
                ))}
              </div>
            )}
            {data.boughtParts.length > 0 && (
              <div>
                <p className="font-medium">{t("cost.bought-parts")}</p>
                {data.boughtParts.map((b, i) => (
                  <div key={i} className="flex justify-between gap-4">
                    <span>{b.name} × {b.quantity} <span className="text-muted-foreground" dir="ltr">{b.purNumber}</span></span>
                    <span dir="ltr">{amount(b.total)}</span>
                  </div>
                ))}
              </div>
            )}
            {data.transport.length > 0 && (
              <div>
                <p className="font-medium">{t("cost.transport")}</p>
                {data.transport.map((x, i) => (
                  <div key={i} className="flex justify-between gap-4">
                    <span>{x.name} <span className="text-muted-foreground" dir="ltr">{x.purNumber}</span></span>
                    <span dir="ltr">{amount(x.total)}</span>
                  </div>
                ))}
              </div>
            )}
            <div className="space-y-1 border-t pt-2">
              {row(t("cost.total"), data.cost, true)}
              {row(t("cost.quoted"), data.quoted)}
              {row(t("cost.quoted-profit"), data.quotedProfit, true)}
              {row(t("cost.invoiced"), data.invoiced)}
              {row(t("cost.profit"), data.profit)}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}
