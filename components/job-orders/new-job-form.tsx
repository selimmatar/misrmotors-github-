"use client"

import { useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import { ZONES } from "@/lib/job-orders/types"
import { ZONE_KEY, api, errorText } from "@/components/job-orders/shared"

type Customer = { id: number; name: string }
type Site = { id: number; name: string; zone: string | null }
const NEW_SITE = "new"
const NO_SITE = "none"

// Opening a job: pick the customer, pick or add the site (with its zone), then the machine and the problem.
export function NewJobForm({ onCreated, onCancel }: { onCreated: (jobId: number) => void; onCancel: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [query, setQuery] = useState("")
  const [matches, setMatches] = useState<Customer[]>([])
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [sites, setSites] = useState<Site[]>([])
  const [siteChoice, setSiteChoice] = useState(NO_SITE)
  const [siteName, setSiteName] = useState("")
  const [siteAddress, setSiteAddress] = useState("")
  const [siteZone, setSiteZone] = useState("")
  const [machine, setMachine] = useState("")
  const [problem, setProblem] = useState("")
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    if (customer || query.trim().length < 2) {
      setMatches([])
      return
    }
    let on = true
    const timer = setTimeout(async () => {
      const r = await api(`/api/job-orders/lookups?kind=customers&q=${encodeURIComponent(query.trim())}`)
      if (on && r.ok) setMatches(r.data?.customers || [])
    }, 250)
    return () => {
      on = false
      clearTimeout(timer)
    }
  }, [query, customer])

  useEffect(() => {
    setSites([])
    setSiteChoice(NO_SITE)
    if (!customer) return
    let on = true
    api(`/api/job-orders/lookups?kind=sites&customerId=${customer.id}`).then((r) => {
      if (on && r.ok) setSites(r.data?.sites || [])
    })
    return () => {
      on = false
    }
  }, [customer])

  const save = async () => {
    if (!customer) return
    const body: Record<string, unknown> = { customerId: customer.id, machine, problem }
    if (siteChoice === NEW_SITE) body.site = { name: siteName, address: siteAddress, ...(siteZone ? { zone: siteZone } : {}) }
    else if (siteChoice !== NO_SITE) body.siteId = Number(siteChoice)
    setSaving(true)
    const r = await api("/api/job-orders", { method: "POST", body })
    setSaving(false)
    if (!r.ok) return toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
    toast({ title: t("jobs.created") })
    onCreated(Number(r.data?.job?.id))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("jobs.new-job")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        <div className="flex flex-col gap-2">
          <Label htmlFor="job-customer">{t("jobs.customer")}</Label>
          {customer ? (
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{customer.name}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => setCustomer(null)}>
                {t("jobs.change-customer")}
              </Button>
            </div>
          ) : (
            <>
              <Input id="job-customer" value={query} onChange={(e) => setQuery(e.target.value)} placeholder={t("jobs.customer-search")} />
              {matches.length > 0 && (
                <ul className="flex flex-col rounded-md border">
                  {matches.map((c) => (
                    <li key={c.id}>
                      <button
                        type="button"
                        className="w-full px-3 py-2 text-start text-sm hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                        onClick={() => {
                          setCustomer(c)
                          setQuery("")
                        }}
                      >
                        {c.name}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
        </div>

        {customer && (
          <div className="flex flex-col gap-2">
            <Label>{t("jobs.site")}</Label>
            <Select value={siteChoice} onValueChange={setSiteChoice}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NO_SITE}>{t("jobs.no-site")}</SelectItem>
                {sites.map((s) => (
                  <SelectItem key={s.id} value={String(s.id)}>
                    {s.name}
                  </SelectItem>
                ))}
                <SelectItem value={NEW_SITE}>{t("jobs.new-site")}</SelectItem>
              </SelectContent>
            </Select>
            {siteChoice === NEW_SITE && (
              <div className="grid gap-3 md:grid-cols-3">
                <div className="flex flex-col gap-1">
                  <Label htmlFor="site-name">{t("jobs.site-name")}</Label>
                  <Input id="site-name" value={siteName} onChange={(e) => setSiteName(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor="site-address">{t("jobs.site-address")}</Label>
                  <Input id="site-address" value={siteAddress} onChange={(e) => setSiteAddress(e.target.value)} />
                </div>
                <div className="flex flex-col gap-1">
                  <Label>{t("jobs.zone")}</Label>
                  <Select value={siteZone || NO_SITE} onValueChange={(v) => setSiteZone(v === NO_SITE ? "" : v)}>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_SITE}>{t("jobs.zone-unknown")}</SelectItem>
                      {ZONES.map((z) => (
                        <SelectItem key={z} value={z}>
                          {t(ZONE_KEY[z])}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              </div>
            )}
          </div>
        )}

        <div className="grid gap-3 md:grid-cols-2">
          <div className="flex flex-col gap-1">
            <Label htmlFor="job-machine">{t("jobs.machine")}</Label>
            <Input id="job-machine" value={machine} onChange={(e) => setMachine(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1 md:col-span-2">
            <Label htmlFor="job-problem">{t("jobs.problem")}</Label>
            <Textarea id="job-problem" value={problem} onChange={(e) => setProblem(e.target.value)} />
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          <Button type="button" onClick={save} disabled={!customer || saving}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t("jobs.create")}
          </Button>
          <Button type="button" variant="outline" onClick={onCancel}>
            {t("jobs.cancel")}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}
