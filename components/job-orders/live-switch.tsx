"use client"

import { useEffect, useState } from "react"
import { Switch } from "@/components/ui/switch"
import { Label } from "@/components/ui/label"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import { api, errorText } from "@/components/job-orders/shared"

// CEO / admin only: the "job orders live" switch (company_settings.job_orders_live, through /api/settings).
// Off: the maintenance role does not see job orders and its routes answer 404. On: they open for maintenance.
// /api/settings refuses to turn it on while the job_orders table is missing; the toast shows that message.
export function JobOrdersLiveSwitch() {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [live, setLive] = useState<boolean | null>(null)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    let on = true
    api("/api/settings?key=job_orders_live").then((r) => {
      if (on) setLive(r.ok ? r.data?.setting_value === "true" : null)
    })
    return () => {
      on = false
    }
  }, [])

  const change = async (next: boolean) => {
    setSaving(true)
    const r = await api("/api/settings", { method: "PUT", body: { key: "job_orders_live", value: next ? "true" : "false" } })
    setSaving(false)
    // e.g. "the job orders tables are not in the database" (409), in the person's language
    if (!r.ok) return toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
    setLive(next)
    toast({ title: next ? t("jobs.live-on") : t("jobs.live-off") })
  }

  if (live === null) return null
  return (
    <div className="flex items-center gap-2 rounded-md border px-3 py-2">
      <Switch id="job-orders-live" checked={live} disabled={saving} onCheckedChange={change} />
      <Label htmlFor="job-orders-live" className="text-sm">
        {t("jobs.live-switch")}
      </Label>
    </div>
  )
}
