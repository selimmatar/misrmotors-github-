"use client"

import { useCallback, useEffect, useState } from "react"
import { ArrowLeft, ArrowRight, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import type { OrderPage as OrderPageData } from "@/lib/job-orders/order-page"
import { EVENT_KEY, JOB_STATUS_KEY, RESULT_KEY, ZONE_KEY, api, clock, errorText } from "@/components/job-orders/shared"
import { JobStatusChip } from "@/components/job-orders/status-chip"
import { WorkerPicker, type Person } from "@/components/job-orders/worker-picker"
import { PartsQuotePanel } from "@/components/job-orders/parts-quote-panel"
import { JobCostPanel } from "@/components/job-orders/job-cost-panel"
import { PurchasesPanel } from "@/components/job-orders/purchases-panel"
import { StockMovesPanel } from "@/components/job-orders/stock-moves-panel"

const ANSWER_KEY: Record<string, string> = { pending: "jobs.answer.pending", accepted: "jobs.answer.accepted", declined: "jobs.answer.declined" }

// One job: header, status line, the assign box, who was assigned (and what they answered), the visits and the history.
export function OrderPage({ jobId, onBack }: { jobId: number; onBack: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [page, setPage] = useState<OrderPageData | null>(null)
  const [failed, setFailed] = useState(false)
  const [people, setPeople] = useState<Person[]>([])
  const [picked, setPicked] = useState<number[]>([])
  const [date, setDate] = useState("")
  const [saving, setSaving] = useState(false)
  // Close / cancel (owner, 2026-11-30): a reason is required and the person confirms first.
  const [ending, setEnding] = useState<"closed" | "cancelled" | null>(null)
  const [reason, setReason] = useState("")
  // The worker's answer, recorded by the office from a phone call (owner, 2026-12-02: a way that works without WhatsApp).
  const [declining, setDeclining] = useState<number | null>(null)
  const [declineWhy, setDeclineWhy] = useState("")
  const BackIcon = language === "ar" ? ArrowRight : ArrowLeft

  const load = useCallback(async () => {
    const r = await api(`/api/job-orders/${jobId}`)
    if (!r.ok) return setFailed(true)
    setFailed(false)
    setPage(r.data)
  }, [jobId])
  useEffect(() => {
    load()
    api("/api/job-orders/lookups?kind=employees").then((r) => r.ok && setPeople(r.data?.employees || []))
  }, [load])

  const name = (id: number) => people.find((p) => p.id === id)?.name ?? `#${id}`
  const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString(language === "ar" ? "ar-EG" : "en-GB") : "")

  const assign = async () => {
    setSaving(true)
    const r = await api(`/api/job-orders/${jobId}/assign`, { method: "POST", body: { employeeIds: picked, visitDate: date } })
    setSaving(false)
    if (!r.ok) return toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
    toast({ title: t("jobs.assigned") })
    setPicked([])
    load()
  }

  const answerFor = async (assignmentId: number, answer: "accepted" | "declined") => {
    if (answer === "declined" && !declineWhy.trim()) return
    setSaving(true)
    const r = await api(`/api/job-orders/assignments/${assignmentId}`, { method: "PATCH", body: { answer, reason: answer === "declined" ? declineWhy.trim() : undefined } })
    setSaving(false)
    if (!r.ok) return toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
    toast({ title: t("jobs.answer.saved") })
    setDeclining(null)
    setDeclineWhy("")
    load()
  }

  const openEnd = (to: "closed" | "cancelled") => {
    setReason("")
    setEnding(to)
  }
  const endJob = async () => {
    if (!ending || !reason.trim()) return
    setSaving(true)
    const r = await api(`/api/job-orders/${jobId}/close`, { method: "POST", body: { to: ending, reason: reason.trim() } })
    setSaving(false)
    if (!r.ok) return toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
    toast({ title: ending === "closed" ? t("jobs.closed-done") : t("jobs.cancelled-done") })
    setEnding(null)
    load()
  }

  const back = (
    <Button type="button" variant="outline" size="sm" className="self-start" onClick={onBack}>
      <BackIcon className="me-2 h-4 w-4" />
      {t("jobs.back")}
    </Button>
  )
  if (failed) return <div className="flex flex-col gap-3">{back}<p className="text-sm text-muted-foreground">{t("jobs.load-failed")}</p></div>
  if (!page) return <div className="flex flex-col gap-3">{back}<Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} /></div>

  const { job, site, customer } = page
  const ended = job.status === "closed" || job.status === "cancelled"
  return (
    <div className="flex flex-col gap-4">
      {back}
      <Card>
        <CardHeader>
          <CardTitle className="flex flex-wrap items-center gap-2">
            <span dir="ltr">{job.job_number}</span>
            <JobStatusChip status={job.status} />
          </CardTitle>
        </CardHeader>
        <CardContent className="grid gap-2 text-sm md:grid-cols-2">
          <p>
            <span className="text-muted-foreground">{t("jobs.customer")}: </span>
            {customer?.customer_name ?? `#${job.customer_id}`}
          </p>
          <p>
            <span className="text-muted-foreground">{t("jobs.site")}: </span>
            {site ? site.name : t("jobs.no-site")}
            {site?.zone ? ` (${t(ZONE_KEY[site.zone] ?? "jobs.zone-unknown")})` : ""}
          </p>
          <p>
            <span className="text-muted-foreground">{t("jobs.machine")}: </span>
            {job.machine || "-"}
          </p>
          <p>
            <span className="text-muted-foreground">{t("jobs.problem")}: </span>
            {job.problem || "-"}
          </p>
          {ended && job.close_reason && (
            <p className="md:col-span-2">
              <span className="text-muted-foreground">{t("jobs.close-reason-label")}: </span>
              {job.close_reason}
            </p>
          )}
          {!ended && (
            <div className="flex flex-wrap gap-2 md:col-span-2">
              <Button type="button" variant="outline" onClick={() => openEnd("closed")} disabled={saving}>
                {t("jobs.close-job")}
              </Button>
              <Button type="button" variant="outline" className="text-destructive" onClick={() => openEnd("cancelled")} disabled={saving}>
                {t("jobs.cancel-job")}
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <AlertDialog open={ending !== null} onOpenChange={(open) => !open && !saving && setEnding(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{ending === "cancelled" ? t("jobs.cancel-title") : t("jobs.close-title")}</AlertDialogTitle>
            <AlertDialogDescription>{t("jobs.close-help")}</AlertDialogDescription>
          </AlertDialogHeader>
          <div className="flex flex-col gap-1">
            <Label htmlFor="job-end-reason">{t("jobs.close-reason")}</Label>
            <Textarea id="job-end-reason" value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} required />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={saving}>{t("jobs.close-back")}</AlertDialogCancel>
            <AlertDialogAction
              disabled={saving || !reason.trim()}
              onClick={(e) => {
                e.preventDefault() // stay open until the server answers
                endJob()
              }}
            >
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {ending === "cancelled" ? t("jobs.cancel-confirm") : t("jobs.close-confirm")}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      <Card>
        <CardHeader>
          <CardTitle>{t("jobs.timeline")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ol className="flex flex-col gap-1 text-sm">
            {page.timeline.map((s, i) => (
              <li key={i} className="flex flex-wrap gap-2">
                <span className="font-semibold">{t(JOB_STATUS_KEY[s.status])}</span>
                <span className="text-muted-foreground">{when(s.at)}</span>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("jobs.assign")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <WorkerPicker people={people} value={picked} onChange={setPicked} idPrefix="assign" />
          <div className="flex flex-col gap-1 sm:max-w-xs">
            <Label htmlFor="assign-date">{t("jobs.visit-date")}</Label>
            <Input id="assign-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <Button type="button" className="self-start" onClick={assign} disabled={saving || picked.length === 0 || !date}>
            {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
            {t("jobs.assign-button")}
          </Button>
          {page.assignments.length > 0 && (
            <ul className="flex flex-col gap-1 border-t pt-3 text-sm">
              {page.assignments.map((a) => (
                <li key={a.id} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{name(a.employee_id)}</span>
                    <span>{a.visit_date}</span>
                    <span className="text-muted-foreground">{t(ANSWER_KEY[a.answer] ?? "jobs.answer.pending")}</span>
                    {a.answer === "declined" && a.decline_reason && <span>{a.decline_reason}</span>}
                    {!ended && a.answer !== "accepted" && (
                      <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => answerFor(a.id, "accepted")}>
                        {t("jobs.answer.mark-accepted")}
                      </Button>
                    )}
                    {!ended && a.answer !== "declined" && declining !== a.id && (
                      <Button type="button" size="sm" variant="outline" disabled={saving} onClick={() => { setDeclining(a.id); setDeclineWhy("") }}>
                        {t("jobs.answer.mark-declined")}
                      </Button>
                    )}
                  </div>
                  {declining === a.id && (
                    <div className="flex flex-wrap items-center gap-2">
                      <Input value={declineWhy} onChange={(e) => setDeclineWhy(e.target.value)} placeholder={t("jobs.answer.reason")} aria-label={t("jobs.answer.reason")} className="max-w-xs" autoFocus />
                      <Button type="button" size="sm" disabled={saving || !declineWhy.trim()} onClick={() => answerFor(a.id, "declined")}>
                        {t("jobs.answer.save")}
                      </Button>
                      <Button type="button" size="sm" variant="ghost" onClick={() => setDeclining(null)}>
                        {t("jobs.answer.cancel")}
                      </Button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>{t("jobs.visits")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {page.visits.length === 0 && <p className="text-sm text-muted-foreground">{t("jobs.no-visits")}</p>}
          {page.visits.map((v) => (
            <div key={v.id} className="flex flex-col gap-1 rounded-md border p-3 text-sm">
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold">{v.visit_date}</span>
                {v.slip_number && <span dir="ltr">{v.slip_number}</span>}
                {v.follows_slip_number && (
                  <span className="rounded bg-muted px-1.5 text-xs">
                    {t("jobs.follows-slip")} <span dir="ltr">{v.follows_slip_number}</span>
                  </span>
                )}
                {(v.arrived_at || v.finished_at) && (
                  <span dir="ltr">
                    {clock(v.arrived_at)} - {clock(v.finished_at)}
                  </span>
                )}
                {v.result && <span className="text-muted-foreground">{t(RESULT_KEY[v.result])}</span>}
                {v.slip_photo_id && (
                  <a className="text-primary underline" href={`/api/job-orders/slips/${v.slip_photo_id}/photo`} target="_blank" rel="noreferrer">
                    {t("jobs.slip-photo")}
                  </a>
                )}
              </div>
              {v.found && <p><span className="text-muted-foreground">{t("jobs.found")}: </span>{v.found}</p>}
              {v.work_done && <p><span className="text-muted-foreground">{t("jobs.work-done")}: </span>{v.work_done}</p>}
              {v.workers.length > 0 && <p><span className="text-muted-foreground">{t("jobs.workers")}: </span>{v.workers.map(name).join("، ")}</p>}
              {v.parts.length > 0 && (
                <p>
                  <span className="text-muted-foreground">{t("jobs.parts")}: </span>
                  {v.parts.map((p) => `${p.name} x${p.quantity}`).join("، ")}
                </p>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <PartsQuotePanel jobId={jobId} jobStatus={page.job.status} onChanged={load} />

      <StockMovesPanel jobId={jobId} onChanged={load} />

      <PurchasesPanel jobId={jobId} jobStatus={page.job.status} onChanged={load} />

      <JobCostPanel jobId={jobId} refreshKey={page} />

      <Card>
        <CardHeader>
          <CardTitle>{t("jobs.history")}</CardTitle>
        </CardHeader>
        <CardContent>
          <ul className="flex flex-col gap-1 text-sm">
            {page.events.map((e) => (
              <li key={e.id} className="flex flex-wrap gap-2">
                <span className="font-semibold">{EVENT_KEY[e.action] ? t(EVENT_KEY[e.action]) : e.action}</span>
                {e.actor_name && <span>{e.actor_name}</span>}
                <span className="text-muted-foreground">{when(e.created_at)}</span>
              </li>
            ))}
          </ul>
        </CardContent>
      </Card>
    </div>
  )
}
