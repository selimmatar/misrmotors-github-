"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, Printer, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader } from "@/components/erp/page-header"
import { useI18n } from "@/lib/i18n-context"
import { JOB_STATUSES, type Assignment, type JobOrder } from "@/lib/job-orders/types"
import { JOB_STATUS_KEY, api } from "@/components/job-orders/shared"
import { JobStatusChip } from "@/components/job-orders/status-chip"
import { NewJobForm } from "@/components/job-orders/new-job-form"
import { SlipCheck } from "@/components/job-orders/slip-check"
import { OrderPage } from "@/components/job-orders/order-page"
import { JobOrdersLiveSwitch } from "@/components/job-orders/live-switch"
import type { JobTab } from "@/components/modules/maintenance-dashboard-module"

const ALL = "all"

// CEO / admin: the booklet initials (MH by default), from and to slip numbers (at most 200 pages), opens /api/job-orders/booklets/print in a new tab.
// The purchase-slip booklet (MH-P, A2b) takes the same from / to and opens /api/job-orders/booklets/purchase.
function BookletPrint() {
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

// Job orders (maintenance): the jobs, the slips waiting for the manager's check, and what needs follow-up.
// CEO / admin also get a small form that opens the printable A5 slip booklet (a range of MH numbers) in a new tab.
export function JobOrdersModule({ roles, initialTab = "jobs", todayOnly = false }: { roles: readonly string[]; initialTab?: JobTab; todayOnly?: boolean }) {
  const { t } = useI18n()
  const [tab, setTab] = useState<JobTab>(initialTab)
  const [openJob, setOpenJob] = useState<number | null>(null)
  const [creating, setCreating] = useState(false)
  const [today, setToday] = useState(todayOnly)
  const [slipCount, setSlipCount] = useState<number | null>(null)
  const mayFlip = roles.includes("ceo") || roles.includes("admin")

  const refreshCount = useCallback(async () => {
    const r = await api("/api/job-orders/attention")
    if (r.ok) setSlipCount(Number(r.data?.slipsToCheck ?? 0))
  }, [])
  useEffect(() => {
    refreshCount()
  }, [refreshCount])

  if (openJob !== null) return <OrderPage jobId={openJob} onBack={() => setOpenJob(null)} />

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("module.job-orders")}
        actions={
          <>
            {mayFlip && <BookletPrint />}
            {mayFlip && <JobOrdersLiveSwitch />}
            <Button type="button" onClick={() => { setCreating(true); setTab("jobs") }}>
              <Plus className="me-2 h-4 w-4" />
              {t("jobs.new-job")}
            </Button>
          </>
        }
      />
      <Tabs value={tab} onValueChange={(v) => setTab(v as JobTab)}>
        <TabsList className="h-auto w-full flex-wrap justify-start">
          <TabsTrigger value="jobs">{t("jobs.tab.jobs")}</TabsTrigger>
          <TabsTrigger value="slips">
            {t("jobs.tab.slips")}
            {slipCount ? ` (${slipCount})` : ""}
          </TabsTrigger>
          <TabsTrigger value="attention">{t("jobs.tab.attention")}</TabsTrigger>
        </TabsList>
        <TabsContent value="jobs" className="flex flex-col gap-4">
          {creating && <NewJobForm onCancel={() => setCreating(false)} onCreated={(id) => { setCreating(false); setOpenJob(id) }} />}
          <JobsList onOpen={setOpenJob} todayOnly={today} onClearToday={() => setToday(false)} />
        </TabsContent>
        <TabsContent value="slips">
          <SlipCheck onChanged={refreshCount} />
        </TabsContent>
        <TabsContent value="attention">
          <AttentionList onOpen={setOpenJob} onSlips={() => setTab("slips")} />
        </TabsContent>
      </Tabs>
    </div>
  )
}

function JobsList({ onOpen, todayOnly, onClearToday }: { onOpen: (id: number) => void; todayOnly: boolean; onClearToday: () => void }) {
  const { t, language } = useI18n()
  const [status, setStatus] = useState(ALL)
  const [q, setQ] = useState("")
  const [jobs, setJobs] = useState<JobOrder[] | null>(null)
  const [names, setNames] = useState<Record<number, string>>({})
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    let on = true
    const timer = setTimeout(async () => {
      const params = new URLSearchParams()
      if (status !== ALL) params.set("status", status)
      if (q.trim()) params.set("q", q.trim())
      if (todayOnly) params.set("today", "1")
      const r = await api(`/api/job-orders?${params}`)
      if (!on) return
      if (!r.ok) return setFailed(true)
      setFailed(false)
      const list: JobOrder[] = r.data?.jobs || []
      setJobs(list)
      const ids = [...new Set(list.map((j) => j.customer_id))].slice(0, 200)
      if (ids.length > 0) {
        const c = await api(`/api/job-orders/lookups?kind=customers&ids=${ids.join(",")}`)
        if (on && c.ok) setNames(Object.fromEntries((c.data?.customers || []).map((x: { id: number; name: string }) => [x.id, x.name])))
      }
    }, 250)
    return () => {
      on = false
      clearTimeout(timer)
    }
  }, [status, q, todayOnly])

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        <Input className="sm:max-w-xs" aria-label={t("jobs.search")} placeholder={t("jobs.search")} value={q} onChange={(e) => setQ(e.target.value)} />
        <Select value={status} onValueChange={setStatus}>
          <SelectTrigger className="w-48" aria-label={t("jobs.status")}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t("jobs.all-statuses")}</SelectItem>
            {JOB_STATUSES.map((s) => (
              <SelectItem key={s} value={s}>
                {t(JOB_STATUS_KEY[s])}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      {todayOnly && (
        <div className="flex">
          <button
            type="button"
            onClick={onClearToday}
            aria-label={t("jobs.today-clear")}
            className="inline-flex items-center gap-1 rounded-full border bg-muted px-3 py-1 text-xs font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            {t("jobs.today-chip")}
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>
      )}
      {failed && <p className="text-sm text-muted-foreground">{t("jobs.load-failed")}</p>}
      {!jobs && !failed && <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />}
      {jobs && jobs.length === 0 && <p className="text-sm text-muted-foreground">{t("jobs.no-jobs")}</p>}
      <ul className="flex flex-col gap-2">
        {(jobs || []).map((j) => (
          <li key={j.id}>
            <button
              type="button"
              onClick={() => onOpen(j.id)}
              className="flex w-full flex-col gap-1 rounded-xl border bg-card p-3 text-start transition-colors hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <span className="flex flex-wrap items-center gap-2">
                <span className="font-semibold" dir="ltr">{j.job_number}</span>
                <JobStatusChip status={j.status} />
                <span className="text-sm text-muted-foreground">{new Date(j.created_at).toLocaleDateString(language === "ar" ? "ar-EG" : "en-GB")}</span>
              </span>
              <span className="text-sm">{names[j.customer_id] ?? `#${j.customer_id}`}</span>
              {(j.machine || j.problem) && <span className="text-sm text-muted-foreground">{[j.machine, j.problem].filter(Boolean).join(" - ")}</span>}
            </button>
          </li>
        ))}
      </ul>
    </div>
  )
}

function AttentionList({ onOpen, onSlips }: { onOpen: (id: number) => void; onSlips: () => void }) {
  const { t } = useI18n()
  const [data, setData] = useState<{
    unassigned: JobOrder[]
    slipsToCheck: number
    declined: Assignment[]
    quotesNoAnswer?: { jobId: number; jobNumber: string; quoteId: number; sentAt: string }[]
    stockCountToCheck?: { moveId: number; jobId: number; jobNumber: string; name: string; quantity: number }[]
  } | null>(null)
  const [people, setPeople] = useState<Record<number, string>>({})
  const [failed, setFailed] = useState(false)

  useEffect(() => {
    api("/api/job-orders/attention").then((r) => (r.ok ? setData(r.data) : setFailed(true)))
    api("/api/job-orders/lookups?kind=employees").then((r) => r.ok && setPeople(Object.fromEntries((r.data?.employees || []).map((p: { id: number; name: string }) => [p.id, p.name]))))
  }, [])

  if (failed) return <p className="text-sm text-muted-foreground">{t("jobs.load-failed")}</p>
  if (!data) return <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />
  const noAnswer = data.quotesNoAnswer ?? []
  const countCheck = data.stockCountToCheck ?? []
  const nothing = data.unassigned.length === 0 && data.declined.length === 0 && data.slipsToCheck === 0 && noAnswer.length === 0 && countCheck.length === 0
  return (
    <div className="flex flex-col gap-4">
      {nothing && <p className="text-sm text-muted-foreground">{t("jobs.nothing-late")}</p>}
      {data.slipsToCheck > 0 && (
        <Button type="button" variant="outline" className="self-start" onClick={onSlips}>
          {t("jobs.slips-waiting")} ({data.slipsToCheck})
        </Button>
      )}
      {data.unassigned.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("jobs.unassigned")}</h2>
          <ul className="flex flex-col gap-2">
            {data.unassigned.map((j) => (
              <li key={j.id}>
                <button type="button" onClick={() => onOpen(j.id)} className="flex w-full flex-wrap gap-2 rounded-xl border bg-card p-3 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="font-semibold" dir="ltr">{j.job_number}</span>
                  <span className="text-sm text-muted-foreground">{[j.machine, j.problem].filter(Boolean).join(" - ")}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {noAnswer.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("jobs.quotes-no-answer")}</h2>
          <ul className="flex flex-col gap-2">
            {noAnswer.map((q) => (
              <li key={q.quoteId}>
                <button type="button" onClick={() => onOpen(q.jobId)} className="flex w-full flex-wrap gap-2 rounded-xl border bg-card p-3 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="font-semibold" dir="ltr">{q.jobNumber}</span>
                  <span className="text-sm text-muted-foreground" dir="ltr">{q.sentAt.slice(0, 10)}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {countCheck.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("jobs.stock-count-check")}</h2>
          <ul className="flex flex-col gap-2">
            {countCheck.map((c) => (
              <li key={c.moveId}>
                <button type="button" onClick={() => onOpen(c.jobId)} className="flex w-full flex-wrap gap-2 rounded-xl border bg-card p-3 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="font-semibold" dir="ltr">{c.jobNumber}</span>
                  <span className="text-sm">{c.name}</span>
                  <span className="text-sm text-muted-foreground" dir="ltr">x{c.quantity}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
      {data.declined.length > 0 && (
        <section className="flex flex-col gap-2">
          <h2 className="text-sm font-semibold">{t("jobs.declined")}</h2>
          <ul className="flex flex-col gap-2">
            {data.declined.map((a) => (
              <li key={a.id}>
                <button type="button" onClick={() => onOpen(a.job_id)} className="flex w-full flex-wrap gap-2 rounded-xl border bg-card p-3 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                  <span className="font-semibold">{people[a.employee_id] ?? `#${a.employee_id}`}</span>
                  <span className="text-sm">{a.visit_date}</span>
                  {a.decline_reason && <span className="text-sm text-muted-foreground">{a.decline_reason}</span>}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
