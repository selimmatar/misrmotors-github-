"use client"

import { Fragment, useCallback, useEffect, useState } from "react"
import { ChevronDown, ChevronUp, Loader2, Plus, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Checkbox } from "@/components/ui/checkbox"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { PageHeader } from "@/components/erp/page-header"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import { api, errorText, useInFlight } from "@/components/job-orders/shared"

// إذن صرف (job orders A2b): the accountant hands a worker cash for their open jobs. Pick the worker, tick their jobs,
// the amount and the reason, «مراجعة» shows a summary, «تأكيد» saves it under the next ES number, «اطبع» opens the A5
// form for the worker to sign. CEO / admin / accountant make advances; the maintenance manager only looks.
// Settling: each open advance shows what is left with the worker («متبقي مع الفني») or what the company owes him
// («الشركة مدينة للفني»); «استلام الباقي» records money handed back, «صرف للفني» money paid to him, «تسوية» closes it.
// An advance may be for no job (owner 2026-12-01): then «مصروف» records what it was spent on, with a note.
type Worker = { id: number; name: string; jobs: { id: number; jobNumber: string }[] }
type Row = {
  id: number
  es_number: string
  created_at: string | null
  workerName: string
  jobNumbers: string[]
  amount: number
  reason: string
  state: string
  balance: { left: number; spent: number; spentNoJob?: number; owedToWorker: number }
  note?: string | null
  history?: { kind: string; amount: number; note: string | null; at: string; byName: string }[]
}

const KIND_KEY: Record<string, string> = {
  spent: "advances.kind.spent",
  worker_returned: "advances.kind.worker_returned",
  company_paid: "advances.kind.company_paid",
}

/** Under an advance, once «التفاصيل» is pressed: its own note, then every amount recorded on it (oldest first). */
function HistoryRow({ row, cols }: { row: Row; cols: number }) {
  const { t } = useI18n()
  const items = row.history ?? []
  if (!row.note && items.length === 0) return null
  return (
    <tr className="border-b bg-muted/30">
      <td colSpan={cols} className="p-2 text-xs">
        <b>{t("advances.history")}</b>
        <ul className="mt-1 flex flex-col gap-1">
          {row.note && (
            <li>
              {t("advances.note")}: {row.note}
            </li>
          )}
          {items.map((h, i) => (
            <li key={i}>
              <span dir="ltr">{h.at.slice(0, 10)}</span> · {t(KIND_KEY[h.kind] ?? "advances.kind.spent")}: <span dir="ltr">{money(h.amount)}</span>
              {h.note ? ` · ${h.note}` : ""}
              {h.byName ? ` · ${h.byName}` : ""}
            </li>
          ))}
        </ul>
      </td>
    </tr>
  )
}

const REASONS = ["parts", "transport", "parts_transport", "other"] as const
const REASON_KEY: Record<string, string> = {
  parts: "advances.reason.parts",
  transport: "advances.reason.transport",
  parts_transport: "advances.reason.parts_transport",
  other: "advances.reason.other",
}
const money = (n: number) => Number(n).toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
const printUrl = (id: number) => `/api/job-orders/advances/${id}/print`

type Kind = "worker_returned" | "company_paid" | "spent"

/** The balance cell: left with the worker, owed to the worker, or nothing. */
function BalanceCell({ b }: { b: Row["balance"] }) {
  const { t } = useI18n()
  if (b.owedToWorker > 0) {
    return (
      <span className="text-destructive">
        {t("advances.owed-to-worker")}: <span dir="ltr">{money(b.owedToWorker)}</span>
      </span>
    )
  }
  return (
    <span>
      {t("advances.left-with-worker")}: <span dir="ltr">{money(b.left)}</span>
    </span>
  )
}

/** «استلام الباقي» / «صرف للفني» / «تسوية» for one open advance. */
function SettleActions({ row, onChanged }: { row: Row; onChanged: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [kind, setKind] = useState<Kind | null>(null)
  const [amount, setAmount] = useState("")
  const [note, setNote] = useState("")
  const [busy, setBusy] = useState(false)
  const b = row.balance
  const noJob = row.jobNumbers.length === 0

  const guard = useInFlight()
  const send = (body: Record<string, unknown>, done: string) => guard(() => sendNow(body, done))
  const sendNow = async (body: Record<string, unknown>, done: string) => {
    setBusy(true)
    const r = await api(`/api/job-orders/advances/${row.id}`, { method: "PATCH", body })
    setBusy(false)
    if (!r.ok) {
      toast({ title: errorText(r.data, language, t("advances.action-failed")), variant: "destructive" })
      return
    }
    toast({ title: done })
    setKind(null)
    setAmount("")
    setNote("")
    onChanged()
  }
  const open = (k: Kind, full: number) => {
    setKind(k)
    setAmount(String(full))
  }
  const value = Number(amount)

  if (kind) {
    return (
      <div className="flex flex-wrap items-center gap-2">
        <Label htmlFor={`adv-pay-${row.id}`} className="sr-only">
          {t("advances.payment-amount")}
        </Label>
        <Input
          id={`adv-pay-${row.id}`}
          type="number"
          inputMode="decimal"
          min={0}
          step="0.01"
          value={amount}
          onChange={(e) => setAmount(e.target.value)}
          className="w-28"
        />
        {kind === "spent" && (
          <>
            <Label htmlFor={`adv-spend-note-${row.id}`} className="sr-only">
              {t("advances.spend-note")}
            </Label>
            <Input
              id={`adv-spend-note-${row.id}`}
              value={note}
              maxLength={500}
              placeholder={t("advances.spend-note")}
              onChange={(e) => setNote(e.target.value)}
              className="w-48"
            />
          </>
        )}
        <Button
          type="button"
          size="sm"
          disabled={busy || !(Number.isFinite(value) && value > 0) || (kind === "spent" && !note.trim())}
          onClick={() =>
            send(
              { action: "payment", kind, amount: value, ...(kind === "spent" ? { note: note.trim() } : {}) },
              kind === "spent" ? t("advances.spent-no-job") : t("advances.payment-saved"),
            )
          }
        >
          {busy && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
          {t("advances.payment-save")}
        </Button>
        <Button type="button" size="sm" variant="ghost" disabled={busy} onClick={() => setKind(null)}>
          {t("advances.cancel")}
        </Button>
      </div>
    )
  }
  return (
    <div className="flex flex-wrap gap-2">
      {noJob && b.left > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => open("spent", b.left)}>
          {t("advances.spend")}
        </Button>
      )}
      {b.left > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => open("worker_returned", b.left)}>
          {t("advances.take-back")}
        </Button>
      )}
      {b.owedToWorker > 0 && (
        <Button type="button" size="sm" variant="outline" onClick={() => open("company_paid", b.owedToWorker)}>
          {t("advances.pay-worker")}
        </Button>
      )}
      <Button
        type="button"
        size="sm"
        disabled={busy || b.left !== 0 || b.owedToWorker !== 0}
        onClick={() => {
          if (window.confirm(t("advances.settle-confirm"))) send({ action: "settle" }, `${t("advances.settled-ok")} ${row.es_number}`)
        }}
      >
        {t("advances.settle")}
      </Button>
    </div>
  )
}

function NewAdvance({ onDone }: { onDone: (id: number) => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [workers, setWorkers] = useState<Worker[] | null>(null)
  const [pickFailed, setPickFailed] = useState<{ data: any } | null>(null)
  const [workerId, setWorkerId] = useState("")
  const [jobIds, setJobIds] = useState<number[]>([])
  const [amount, setAmount] = useState("")
  const [reason, setReason] = useState("")
  const [note, setNote] = useState("")
  const [review, setReview] = useState(false)
  const [saving, setSaving] = useState(false)

  useEffect(() => {
    api("/api/job-orders/advances?view=pick").then((r) => {
      setPickFailed(r.ok ? null : { data: r.data })
      setWorkers(r.ok ? r.data?.workers ?? [] : [])
    })
  }, [])

  const worker = workers?.find((w) => String(w.id) === workerId)
  const value = Number(amount)
  // no job ticked is allowed: an advance for no job
  const ready = !!worker && Number.isFinite(value) && value > 0 && !!reason

  const guard = useInFlight()
  const confirm = () => guard(confirmNow)
  const confirmNow = async () => {
    setSaving(true)
    const r = await api("/api/job-orders/advances", { method: "POST", body: { workerId: Number(workerId), jobIds, amount: value, reason, note } })
    setSaving(false)
    if (!r.ok) {
      toast({ title: errorText(r.data, language, t("advances.save-failed")), variant: "destructive" })
      return
    }
    toast({ title: `${t("advances.saved")} ${r.data.advance.es_number}` })
    onDone(Number(r.data.advance.id))
  }

  if (!workers) return <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />

  if (review && worker) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>{t("advances.review-title")}</CardTitle>
        </CardHeader>
        <CardContent className="flex flex-col gap-2 text-sm">
          <p>
            <b>{t("advances.worker")}:</b> {worker.name}
          </p>
          <p>
            <b>{t("advances.jobs")}:</b> {jobIds.length ? <span dir="ltr">{worker.jobs.filter((j) => jobIds.includes(j.id)).map((j) => j.jobNumber).join(", ")}</span> : t("advances.no-job")}
          </p>
          <p>
            <b>{t("advances.amount")}:</b> <span dir="ltr">{money(value)}</span> {t("advances.egp")}
          </p>
          <p>
            <b>{t("advances.reason")}:</b> {t(REASON_KEY[reason])}
          </p>
          {note.trim() && (
            <p>
              <b>{t("advances.note")}:</b> {note.trim()}
            </p>
          )}
          <div className="flex flex-wrap gap-2 pt-2">
            <Button type="button" onClick={confirm} disabled={saving}>
              {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
              {t("advances.confirm")}
            </Button>
            <Button type="button" variant="outline" onClick={() => setReview(false)} disabled={saving}>
              {t("advances.edit")}
            </Button>
          </div>
        </CardContent>
      </Card>
    )
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("advances.new")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {pickFailed ? (
          <p className="text-sm text-destructive">{errorText(pickFailed.data, language, t("advances.load-failed"))}</p>
        ) : workers.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t("advances.no-workers")}</p>
        ) : (
          <>
            <div className="flex flex-col gap-2">
              <Label>{t("advances.worker")}</Label>
              <Select
                value={workerId}
                onValueChange={(v) => {
                  setWorkerId(v)
                  setJobIds([])
                }}
              >
                <SelectTrigger aria-label={t("advances.worker")}>
                  <SelectValue placeholder={t("advances.pick-worker")} />
                </SelectTrigger>
                <SelectContent>
                  {workers.map((w) => (
                    <SelectItem key={w.id} value={String(w.id)}>
                      {w.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            {worker && (
              <fieldset className="flex flex-col gap-2">
                <legend className="text-sm font-medium">{t("advances.jobs")}</legend>
                {jobIds.length === 0 && <p className="text-sm text-muted-foreground">{t("advances.no-job")}</p>}
                {worker.jobs.map((j) => (
                  <div key={j.id} className="flex items-center gap-2">
                    <Checkbox
                      id={`adv-job-${j.id}`}
                      checked={jobIds.includes(j.id)}
                      onCheckedChange={(on) => setJobIds((ids) => (on === true ? [...ids, j.id] : ids.filter((x) => x !== j.id)))}
                    />
                    <Label htmlFor={`adv-job-${j.id}`} dir="ltr">
                      {j.jobNumber}
                    </Label>
                  </div>
                ))}
              </fieldset>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="adv-amount">{t("advances.amount")}</Label>
              <Input id="adv-amount" type="number" inputMode="decimal" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} className="max-w-48" />
            </div>
            <div className="flex flex-col gap-2">
              <Label>{t("advances.reason")}</Label>
              <Select value={reason} onValueChange={setReason}>
                <SelectTrigger aria-label={t("advances.reason")} className="max-w-48">
                  <SelectValue placeholder={t("advances.pick-reason")} />
                </SelectTrigger>
                <SelectContent>
                  {REASONS.map((r) => (
                    <SelectItem key={r} value={r}>
                      {t(REASON_KEY[r])}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="flex flex-col gap-2">
              <Label htmlFor="adv-note">{t("advances.note")}</Label>
              <Textarea id="adv-note" value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} />
            </div>
            <div>
              <Button type="button" onClick={() => setReview(true)} disabled={!ready}>
                {t("advances.review")}
              </Button>
            </div>
          </>
        )}
      </CardContent>
    </Card>
  )
}

type Owed = { id: number; pur_number: string; jobNumber: string; workerName: string; bought_on: string; total: number }

/** «مستحق للفنيين»: purchases a worker paid with his own money; «تم الصرف» records that he was paid back. */
function OwedToWorkers({ mayPay }: { mayPay: boolean }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const [rows, setRows] = useState<Owed[] | null>(null)
  const [failed, setFailed] = useState<{ data: any } | null>(null)
  const [busy, setBusy] = useState<number | null>(null)
  const guard = useInFlight()
  const load = useCallback(async () => {
    const r = await api("/api/job-orders/owed-to-workers")
    if (r.ok) {
      setFailed(null)
      setRows(r.data?.owed ?? [])
    } else {
      setFailed({ data: r.data })
      setRows([])
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])
  const pay = (row: Owed) =>
    guard(async () => {
      if (!window.confirm(`${t("owed.paid-confirm")} ${row.workerName} — ${money(row.total)}`)) return
      setBusy(row.id)
      const r = await api("/api/job-orders/owed-to-workers", { method: "POST", body: { purchaseId: row.id } })
      setBusy(null)
      if (!r.ok) {
        toast({ title: errorText(r.data, language, t("owed.failed")), variant: "destructive" })
        return
      }
      toast({ title: `${t("owed.paid-ok")} ${row.pur_number}` })
      load()
    })
  // nothing owed and nothing wrong: keep the screen short
  if (rows !== null && rows.length === 0 && !failed) return null
  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("owed.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-3 text-sm">
        <p className="text-muted-foreground">{t("owed.hint")}</p>
        {failed ? (
          <p className="text-destructive">{errorText(failed.data, language, t("owed.load-failed"))}</p>
        ) : rows === null ? (
          <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full">
              <thead>
                <tr className="border-b">
                  <th className="p-2 text-start">{t("advances.worker")}</th>
                  <th className="p-2 text-start">{t("owed.purchase")}</th>
                  <th className="p-2 text-start">{t("owed.job")}</th>
                  <th className="p-2 text-start">{t("advances.date")}</th>
                  <th className="p-2 text-end">{t("advances.amount")}</th>
                  {mayPay && (
                    <th className="p-2">
                      <span className="sr-only">{t("owed.paid")}</span>
                    </th>
                  )}
                </tr>
              </thead>
              <tbody>
                {rows.map((o) => (
                  <tr key={o.id} className="border-b">
                    <td className="p-2">{o.workerName}</td>
                    <td className="p-2" dir="ltr">{o.pur_number}</td>
                    <td className="p-2" dir="ltr">{o.jobNumber}</td>
                    <td className="p-2" dir="ltr">{String(o.bought_on).slice(0, 10)}</td>
                    <td className="p-2 text-end" dir="ltr">{money(o.total)}</td>
                    {mayPay && (
                      <td className="p-2">
                        <Button type="button" size="sm" onClick={() => pay(o)} disabled={busy !== null}>
                          {busy === o.id && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                          {t("owed.paid")}
                        </Button>
                      </td>
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

export function AdvancesScreen({ roles }: { roles: readonly string[] }) {
  const { t, language } = useI18n()
  const mayMake = roles.includes("ceo") || roles.includes("admin") || roles.includes("accountant")
  const [state, setState] = useState<"open" | "settled">("open")
  const [rows, setRows] = useState<Row[] | null>(null)
  // the raw answer of a failed read; the text is built at render time so a language change needs no reload
  const [failed, setFailed] = useState<{ data: any } | null>(null)
  const [creating, setCreating] = useState(false)
  const [justMade, setJustMade] = useState<number | null>(null)
  // the advances whose details («التفاصيل») are open; all closed at first so the list stays short
  const [openDetails, setOpenDetails] = useState<Set<number>>(new Set())
  const toggleDetails = (id: number) =>
    setOpenDetails((s) => {
      const next = new Set(s)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })

  const load = useCallback(async () => {
    setRows(null)
    const r = await api(`/api/job-orders/advances?state=${state}`)
    if (r.ok) {
      setFailed(null)
      setRows(r.data?.advances ?? [])
    } else {
      setFailed({ data: r.data })
      setRows([])
    }
  }, [state])
  useEffect(() => {
    load()
  }, [load])

  return (
    <div className="flex flex-col gap-4">
      <PageHeader
        title={t("module.job-advances")}
        subtitle={t("advances.subtitle")}
        actions={
          mayMake && !creating ? (
            <Button type="button" onClick={() => { setCreating(true); setJustMade(null) }}>
              <Plus className="me-2 h-4 w-4" />
              {t("advances.new")}
            </Button>
          ) : undefined
        }
      />

      {justMade !== null && (
        <Card>
          <CardContent className="flex flex-wrap items-center gap-3 pt-6">
            <span className="text-sm">{t("advances.print-now")}</span>
            <Button type="button" onClick={() => window.open(printUrl(justMade), "_blank", "noopener")}>
              <Printer className="me-2 h-4 w-4" />
              {t("advances.print")}
            </Button>
          </CardContent>
        </Card>
      )}

      {creating && (
        <div className="flex flex-col gap-2">
          <NewAdvance
            onDone={(id) => {
              setCreating(false)
              setJustMade(id)
              load()
            }}
          />
          <div>
            <Button type="button" variant="ghost" onClick={() => setCreating(false)}>
              {t("advances.cancel")}
            </Button>
          </div>
        </div>
      )}

      <OwedToWorkers mayPay={mayMake} />

      <div className="flex gap-2" role="group" aria-label={t("advances.filter")}>
        <Button type="button" variant={state === "open" ? "default" : "outline"} aria-pressed={state === "open"} onClick={() => setState("open")}>
          {t("advances.state.open")}
        </Button>
        <Button type="button" variant={state === "settled" ? "default" : "outline"} aria-pressed={state === "settled"} onClick={() => setState("settled")}>
          {t("advances.state.settled")}
        </Button>
      </div>

      {failed ? (
        <p className="text-sm text-destructive">{errorText(failed.data, language, t("advances.load-failed"))}</p>
      ) : rows === null ? (
        <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />
      ) : rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t("advances.empty")}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-start">
                <th className="p-2 text-start">{t("advances.number")}</th>
                <th className="p-2 text-start">{t("advances.date")}</th>
                <th className="p-2 text-start">{t("advances.worker")}</th>
                <th className="p-2 text-start">{t("advances.jobs")}</th>
                <th className="p-2 text-start">{t("advances.reason")}</th>
                <th className="p-2 text-end">{t("advances.amount")}</th>
                <th className="p-2 text-end">{t("advances.spent")}</th>
                <th className="p-2 text-start">{t("advances.balance")}</th>
                {mayMake && state === "open" && (
                  <th className="p-2">
                    <span className="sr-only">{t("advances.settle")}</span>
                  </th>
                )}
                <th className="p-2">
                  <span className="sr-only">{t("advances.print")}</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((a) => (
                <Fragment key={a.id}>
                <tr className="border-b">
                  <td className="p-2" dir="ltr">{a.es_number}</td>
                  <td className="p-2" dir="ltr">{(a.created_at ?? "").slice(0, 10)}</td>
                  <td className="p-2">{a.workerName}</td>
                  <td className="p-2" dir={a.jobNumbers.length ? "ltr" : undefined}>{a.jobNumbers.length ? a.jobNumbers.join(", ") : t("advances.no-job")}</td>
                  <td className="p-2">{t(REASON_KEY[a.reason] ?? "advances.reason.other")}</td>
                  <td className="p-2 text-end" dir="ltr">{money(a.amount)}</td>
                  <td className="p-2 text-end" dir="ltr">{money(a.balance.spent + (a.balance.spentNoJob ?? 0))}</td>
                  <td className="p-2">
                    <BalanceCell b={a.balance} />
                  </td>
                  {mayMake && state === "open" && (
                    <td className="p-2">{a.state === "open" && <SettleActions row={a} onChanged={load} />}</td>
                  )}
                  <td className="p-2">
                    <div className="flex flex-wrap gap-2">
                      {(a.note || (a.history ?? []).length > 0) && (
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          aria-expanded={openDetails.has(a.id)}
                          onClick={() => toggleDetails(a.id)}
                        >
                          {openDetails.has(a.id) ? <ChevronUp className="me-2 h-4 w-4" /> : <ChevronDown className="me-2 h-4 w-4" />}
                          {t("advances.details")}
                        </Button>
                      )}
                      <Button type="button" variant="outline" size="sm" onClick={() => window.open(printUrl(a.id), "_blank", "noopener")}>
                        <Printer className="me-2 h-4 w-4" />
                        {t("advances.print")}
                      </Button>
                    </div>
                  </td>
                </tr>
                {openDetails.has(a.id) && <HistoryRow row={a} cols={mayMake && state === "open" ? 10 : 9} />}
                </Fragment>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  )
}
