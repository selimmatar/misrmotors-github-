"use client"

import { useEffect, useMemo, useState } from "react"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import { ZONES, type SlipRead } from "@/lib/job-orders/types"
import { unsureFields } from "@/lib/job-orders/unsure"
import { fixedButPartsNeeded } from "@/lib/job-orders/slip-warnings"
import { RESULT_KEY, ZONE_KEY, api, clock, errorText } from "@/components/job-orders/shared"
import { WorkerPicker, type Person } from "@/components/job-orders/worker-picker"
import { cn } from "@/lib/utils"

type Slip = {
  id: number
  created_at: string
  read_status: string | null
  read: SlipRead | null
  photoUrl: string
  suggestedJob: { id: number; job_number: string } | null
  suggestedBy?: "number" | "follow_up" | "customer" | null
}
type JobRow = { id: number; job_number: string; machine: string | null; status: string }
type PartRow = { name: string; quantity: string; state: "needed" | "installed" }

const NONE = "none"
const MAX_REASON = 300
const UNSURE = "bg-yellow-100 dark:bg-yellow-900/40"
const FINISHED = ["closed", "cancelled"]

// Slips waiting for the manager's check: the photo on one side, what the reading found as an editable form on the other.
export function SlipCheck({ onChanged }: { onChanged: () => void }) {
  const { t, language } = useI18n()
  const [slips, setSlips] = useState<Slip[] | null>(null)
  const [jobs, setJobs] = useState<JobRow[]>([])
  const [people, setPeople] = useState<Person[]>([])
  const [failed, setFailed] = useState(false)

  const load = async () => {
    const [s, j, e] = await Promise.all([api("/api/job-orders/slips"), api("/api/job-orders"), api("/api/job-orders/lookups?kind=employees")])
    if (!s.ok) return setFailed(true)
    setFailed(false)
    setSlips(s.data?.slips || [])
    setJobs(((j.ok ? j.data?.jobs : []) || []).filter((x: JobRow) => !FINISHED.includes(x.status)))
    setPeople(e.ok ? e.data?.employees || [] : [])
  }
  useEffect(() => {
    load()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  if (failed) return <p className="text-sm text-muted-foreground">{t("jobs.load-failed")}</p>
  if (!slips) return <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />
  if (slips.length === 0) return <p className="text-sm text-muted-foreground">{t("jobs.no-slips")}</p>
  return (
    <div className="flex flex-col gap-4">
      {slips.map((s) => (
        <SlipCard
          key={s.id}
          slip={s}
          jobs={jobs}
          people={people}
          language={language}
          onDone={async () => {
            await load()
            onChanged()
          }}
        />
      ))}
    </div>
  )
}

function SlipCard({ slip, jobs, people, onDone }: { slip: Slip; jobs: JobRow[]; people: Person[]; language: string; onDone: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const read = slip.read ?? {}
  // older stored readings may still carry the reader's camelCase names
  const unsure = new Set(unsureFields(read.unsure))
  const hot = (field: string) => (unsure.has(field) ? UNSURE : "")

  const [jobId, setJobId] = useState(slip.suggestedJob ? String(slip.suggestedJob.id) : NONE)
  const [slipNumber, setSlipNumber] = useState(read.slip_number ?? "")
  const [followsSlipNumber, setFollowsSlipNumber] = useState(read.follows_slip_number ?? "")
  const [visitDate, setVisitDate] = useState(read.visit_date ?? "")
  const [arrived, setArrived] = useState(clock(read.arrived_at))
  const [finished, setFinished] = useState(clock(read.finished_at))
  const [zone, setZone] = useState(read.zone ?? NONE)
  const [found, setFound] = useState(read.found ?? "")
  const [workDone, setWorkDone] = useState(read.work_done ?? "")
  const [signed, setSigned] = useState(read.customer_signed_name ?? "")
  const [result, setResult] = useState<string>(read.result ?? NONE)
  const guessed = useMemo(() => {
    const names = (read.worker_names ?? []).map((n) => n.trim().toLowerCase())
    return people.filter((p) => names.includes(p.name.trim().toLowerCase())).map((p) => p.id).slice(0, 4)
  }, [people, read.worker_names])
  const [workerIds, setWorkerIds] = useState<number[] | null>(null)
  const workers = workerIds ?? guessed
  const [parts, setParts] = useState<PartRow[]>((read.parts ?? []).map((p) => ({ name: p.name ?? "", quantity: String(p.quantity ?? 1), state: p.state === "installed" ? "installed" : "needed" })))
  const [reason, setReason] = useState("")
  const [busy, setBusy] = useState<"confirm" | "reject" | null>(null)
  const partsWarning = fixedButPartsNeeded(result, parts)

  const fail = (data: any) => toast({ title: t("message.error"), description: errorText(data, language, t("jobs.save-failed")), variant: "destructive" })

  const confirm = async () => {
    setBusy("confirm")
    const r = await api(`/api/job-orders/slips/${slip.id}`, {
      method: "POST",
      body: {
        jobId: jobId === NONE ? null : Number(jobId),
        slipNumber,
        followsSlipNumber: followsSlipNumber.trim() || null,
        visitDate,
        arrived: arrived || null,
        finished: finished || null,
        zone: zone === NONE ? null : zone,
        found,
        workDone,
        customerSignedName: signed.trim() || null,
        result: result === NONE ? null : result,
        workerIds: workers,
        parts: parts.filter((p) => p.name.trim()).map((p) => ({ name: p.name.trim(), quantity: Number(p.quantity) || 1, state: p.state })),
      },
    })
    setBusy(null)
    if (!r.ok) return fail(r.data)
    toast({ title: t("jobs.slip-confirmed") })
    onDone()
  }

  const reject = async () => {
    setBusy("reject")
    const r = await api(`/api/job-orders/slips/${slip.id}`, { method: "DELETE", body: { reason: reason.trim().slice(0, MAX_REASON) } })
    setBusy(null)
    if (!r.ok) return fail(r.data)
    toast({ title: t("jobs.slip-rejected") })
    onDone()
  }

  const id = `slip-${slip.id}`
  return (
    <Card>
      <CardContent className="grid gap-4 p-4 md:grid-cols-2">
        <div className="flex flex-col gap-2">
          <a href={slip.photoUrl} target="_blank" rel="noreferrer">
            <img src={slip.photoUrl} alt={t("jobs.slip-photo")} className="max-h-[70vh] w-full rounded-md border object-contain" />
          </a>
          {slip.read_status === "pending" && <p className="text-xs text-muted-foreground">{t("jobs.reading-pending")}</p>}
          {unsure.size > 0 && <p className={cn("rounded px-2 py-1 text-xs", UNSURE)}>{t("jobs.unsure-hint")}</p>}
        </div>

        <div className="flex flex-col gap-3">
          <div className="flex flex-col gap-1">
            <Label>{t("jobs.job")}</Label>
            <Select value={jobId} onValueChange={setJobId}>
              <SelectTrigger className={hot("job_number")}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={NONE}>{t("jobs.choose-job")}</SelectItem>
                {jobs.map((j) => (
                  <SelectItem key={j.id} value={String(j.id)}>
                    {j.job_number}
                    {j.machine ? ` - ${j.machine}` : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {slip.suggestedBy === "follow_up" && slip.suggestedJob && jobId === String(slip.suggestedJob.id) && (
              <p className="text-xs text-muted-foreground">
                {t("jobs.suggested-by-follow-up")} <span dir="ltr">{read.follows_slip_number}</span>
              </p>
            )}
            {slip.suggestedBy === "customer" && slip.suggestedJob && jobId === String(slip.suggestedJob.id) && <p className="text-xs text-muted-foreground">{t("jobs.suggested-by-customer")}</p>}
            {read.job_number && <p className="text-xs text-muted-foreground">{t("jobs.read-job-number")} {read.job_number}</p>}
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-no`}>{t("jobs.slip-number")}</Label>
              <Input id={`${id}-no`} className={hot("slip_number")} value={slipNumber} onChange={(e) => setSlipNumber(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-follows`}>{t("jobs.follows-slip")}</Label>
              <Input id={`${id}-follows`} dir="ltr" className={hot("follows_slip_number")} value={followsSlipNumber} onChange={(e) => setFollowsSlipNumber(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-date`}>{t("jobs.visit-date")}</Label>
              <Input id={`${id}-date`} type="date" className={hot("visit_date")} value={visitDate} onChange={(e) => setVisitDate(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-arr`}>{t("jobs.arrived")}</Label>
              <Input id={`${id}-arr`} type="time" className={hot("arrived_at")} value={arrived} onChange={(e) => setArrived(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor={`${id}-fin`}>{t("jobs.finished")}</Label>
              <Input id={`${id}-fin`} type="time" className={hot("finished_at")} value={finished} onChange={(e) => setFinished(e.target.value)} />
            </div>
            <div className="flex flex-col gap-1">
              <Label>{t("jobs.zone")}</Label>
              <Select value={zone} onValueChange={setZone}>
                <SelectTrigger className={hot("zone")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("jobs.zone-unknown")}</SelectItem>
                  {ZONES.map((z) => (
                    <SelectItem key={z} value={z}>
                      {t(ZONE_KEY[z])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-1">
              <Label>{t("jobs.result")}</Label>
              <Select value={result} onValueChange={setResult}>
                <SelectTrigger className={hot("result")}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>{t("jobs.result-choose")}</SelectItem>
                  {Object.keys(RESULT_KEY).map((k) => (
                    <SelectItem key={k} value={k}>
                      {t(RESULT_KEY[k])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-found`}>{t("jobs.found")}</Label>
            <Textarea id={`${id}-found`} className={hot("found")} value={found} onChange={(e) => setFound(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-done`}>{t("jobs.work-done")}</Label>
            <Textarea id={`${id}-done`} className={hot("work_done")} value={workDone} onChange={(e) => setWorkDone(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label htmlFor={`${id}-signed`}>{t("jobs.customer-signed")}</Label>
            <Input id={`${id}-signed`} className={hot("customer_signed_name")} value={signed} onChange={(e) => setSigned(e.target.value)} />
          </div>

          <div className={cn("flex flex-col gap-1 rounded-md", hot("worker_names") && "p-1", hot("worker_names"))}>
            <Label>{t("jobs.workers")}</Label>
            <WorkerPicker people={people} value={workers} onChange={setWorkerIds} idPrefix={id} />
            {(read.worker_names?.length ?? 0) > 0 && <p className="text-xs text-muted-foreground">{t("jobs.read-names")} {read.worker_names!.join("، ")}</p>}
          </div>

          <div className={cn("flex flex-col gap-2 rounded-md", hot("parts") && "p-1", hot("parts"))}>
            <Label>{t("jobs.parts")}</Label>
            {parts.map((p, i) => (
              <div key={i} className="grid grid-cols-[1fr_5rem_auto_auto] items-center gap-2">
                <Input aria-label={t("jobs.part-name")} value={p.name} onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, name: e.target.value } : x)))} />
                <Input aria-label={t("jobs.part-qty")} type="number" min="1" value={p.quantity} onChange={(e) => setParts(parts.map((x, j) => (j === i ? { ...x, quantity: e.target.value } : x)))} />
                <Select value={p.state} onValueChange={(v) => setParts(parts.map((x, j) => (j === i ? { ...x, state: v as PartRow["state"] } : x)))}>
                  <SelectTrigger aria-label={t("jobs.part-state")} className="w-28">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="needed">{t("jobs.part-needed")}</SelectItem>
                    <SelectItem value="installed">{t("jobs.part-installed")}</SelectItem>
                  </SelectContent>
                </Select>
                <Button type="button" variant="ghost" size="icon" aria-label={t("jobs.part-remove")} onClick={() => setParts(parts.filter((_, j) => j !== i))}>
                  <Trash2 className="h-4 w-4" />
                </Button>
              </div>
            ))}
            <Button type="button" variant="outline" size="sm" className="self-start" onClick={() => setParts([...parts, { name: "", quantity: "1", state: "installed" }])}>
              <Plus className="me-2 h-4 w-4" />
              {t("jobs.part-add")}
            </Button>
          </div>

          {partsWarning && (
            <p role="alert" className="rounded-md border border-amber-400 bg-amber-50 p-2 text-sm text-amber-900 dark:bg-amber-950 dark:text-amber-100">
              {t("jobs.fixed-needed-warning")}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="button" onClick={confirm} disabled={busy !== null || jobId === NONE}>
              {busy === "confirm" && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {partsWarning ? t("jobs.confirm-anyway") : t("jobs.confirm")}
            </Button>
          </div>

          <div className="flex flex-col gap-1 border-t pt-3">
            <Label htmlFor={`${id}-reason`}>{t("jobs.reject-reason")}</Label>
            <Input id={`${id}-reason`} maxLength={MAX_REASON} value={reason} onChange={(e) => setReason(e.target.value)} />
            <Button type="button" variant="outline" className="self-start" onClick={reject} disabled={busy !== null || !reason.trim()}>
              {busy === "reject" && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("jobs.reject")}
            </Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
