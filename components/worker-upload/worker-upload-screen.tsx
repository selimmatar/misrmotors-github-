"use client"

import { useEffect, useRef, useState, type ChangeEvent } from "react"
import { AlertCircle, Camera, Check, ImageUp, Loader2 } from "lucide-react"
import { WORKER_TEXT, useWorkerLanguage, type WorkerErrorCode } from "./worker-text"
import { WorkerCancelNumber, WorkerReservedCard, WorkerStartCard } from "./worker-number-card"
import type { WorkerNumberState } from "@/lib/shared-invoice-numbers"
import type { SentItem } from "@/lib/worker-sent-list"
import { WorkerSentList } from "./worker-sent-list"

type Stage = { kind: "idle" } | { kind: "sending" } | { kind: "done" } | { kind: "error"; code: WorkerErrorCode }

const MAX_SIDE = 2000

/** Makes the photo smaller on the phone so it sends fast on weak mobile data. Keeps the original when it cannot. */
async function shrinkPhoto(file: File): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" })
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.round(bitmap.width * scale)
    canvas.height = Math.round(bitmap.height * scale)
    canvas.getContext("2d")?.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    bitmap.close()
    const small = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/jpeg", 0.82))
    return small && small.size > 0 ? small : file
  } catch {
    return file
  }
}

const CODE_BY_STATUS: Record<number, WorkerErrorCode> = { 404: "inactive", 413: "too_big", 415: "not_photo", 429: "limit" }

const bumpMinv = (number: string | null) => {
  const match = number ? /^MINV(\d{2})(\d+)$/.exec(number) : null
  return match ? `MINV${match[1]}${Number(match[2]) + 1}` : number
}

export function WorkerUploadScreen({
  secret,
  workerName,
  nextNumber: initialNext,
  numbers: initialNumbers,
  sent: initialSent = null,
  jobSlips = false,
  linkKind = "both",
}: {
  secret: string
  workerName: string
  nextNumber: string | null
  numbers: WorkerNumberState | null
  sent?: SentItem[] | null
  /** True once the owner switched job orders on: the worker may then pick «ورقة شغل» as well as «فاتورة». */
  jobSlips?: boolean
  /** What this link may send: invoices only (the manager), job slips only (a worker), or both (links made before the kind existed). */
  linkKind?: "invoices" | "slips" | "both"
}) {
  const [kind, setKind] = useState<"invoice" | "job-slip">(linkKind === "slips" ? "job-slip" : "invoice")
  const slipMode = jobSlips && linkKind !== "invoices" && kind === "job-slip"
  const slipsClosed = linkKind === "slips" && !jobSlips
  const [sent, setSent] = useState<SentItem[] | null>(initialSent)
  const [sentLoading, setSentLoading] = useState(false)
  const [sentFailed, setSentFailed] = useState(initialSent == null)
  const refreshSent = async () => {
    setSentLoading(true)
    try {
      const response = await fetch(`/api/worker-upload/${secret}/sent`, { cache: "no-store" })
      const data = await response.json().catch(() => null)
      if (response.ok && Array.isArray(data?.items)) {
        setSent(data.items)
        setSentFailed(false)      } else setSentFailed(true)
    } catch {
      setSentFailed(true)
    } finally {
      setSentLoading(false)
    }
  }
  const { lang, toggle } = useWorkerLanguage()
  const text = WORKER_TEXT[lang]
  const input = useRef<HTMLInputElement>(null)
  const [stage, setStage] = useState<Stage>({ kind: "idle" })
  const [nextNumber, setNextNumber] = useState(initialNext)
  const [numbers, setNumbers] = useState(initialNumbers)
  const [busy, setBusy] = useState(false)
  const shared = numbers?.enabled ? numbers : null
  const reserved = shared?.reserved ?? null

  const numberAction = async (action: "take" | "cancel" | "undo") => {
    setBusy(true)
    try {
      const response = await fetch(`/api/worker-upload/${secret}/number`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action }),
      })
      const data = await response.json().catch(() => null)
      if (data?.state) setNumbers(data.state)
      if (response.ok) setStage({ kind: "idle" })
      else setStage({ kind: "error", code: response.status === 404 ? "inactive" : response.status === 409 ? "taken" : "failed" })
    } catch {
      setStage({ kind: "error", code: "offline" })
    } finally {
      setBusy(false)
    }
  }

  const nextNumberCard = nextNumber ? (
    <section
      aria-label={text.nextNumber}
      className="flex w-full flex-col items-center gap-1 rounded-2xl border-2 border-primary bg-primary/10 px-4 py-4"
    >
      <span className="text-lg font-bold">{text.nextNumber}</span>
      <span dir="ltr" className="font-mono text-4xl font-extrabold tracking-wide text-primary">
        {nextNumber}
      </span>
      <span className="text-base leading-relaxed text-muted-foreground text-pretty">{text.nextNumberHint}</span>
    </section>
  ) : null

  useEffect(() => {
    if (stage.kind === "done") navigator.vibrate?.(120)
  }, [stage.kind])

  const gallery = useRef<HTMLInputElement>(null)
  const openCamera = () => input.current?.click()
  const openGallery = () => gallery.current?.click()
  const uploadButton = (
    <button
      type="button"
      onClick={openGallery}
      disabled={stage.kind === "sending"}
      className="flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl border-2 border-border px-6 text-xl font-bold disabled:opacity-60"
    >
      <ImageUp className="size-7" aria-hidden="true" />
      {text.upload}
    </button>
  )

  const kindChooser = jobSlips && linkKind === "both" ? (
    <div role="group" aria-label={text.kindTitle} className="flex w-full gap-3">
      {(["invoice", "job-slip"] as const).map((value) => (
        <button
          key={value}
          type="button"
          aria-pressed={kind === value}
          disabled={stage.kind === "sending"}
          onClick={() => {
            setKind(value)
            setStage({ kind: "idle" })
          }}
          className={`min-h-16 flex-1 rounded-2xl border-2 px-4 text-2xl font-bold disabled:opacity-60 ${
            kind === value ? "border-primary bg-primary text-primary-foreground" : "border-border"
          }`}
        >
          {value === "invoice" ? text.kindInvoice : text.kindSlip}
        </button>
      ))}
    </div>
  ) : null

  const send = async (event: ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    event.target.value = ""
    if (!file) return
    setStage({ kind: "sending" })
    try {
      const photo = await shrinkPhoto(file)
      const form = new FormData()
      form.append("photo", photo, photo === file ? file.name : slipMode ? "job-slip.jpg" : "invoice.jpg")
      if (slipMode) form.append("kind", "job-slip")
      else if (!shared && nextNumber) form.append("number", nextNumber)
      const response = await fetch(`/api/worker-upload/${secret}`, { method: "POST", body: form })
      if (response.ok) {
        const data = await response.json().catch(() => null)
        setStage({ kind: "done" })
        if (slipMode) return
        if (linkKind !== "slips") void refreshSent()
        if (shared) setNumbers({ ...shared, reserved: null, crossOut: [], undoable: null })
        // The server's next number (a freed number goes first, so it is not always +1); +1 when it has none.
        else setNextNumber(typeof data?.nextNumber === "string" && data.nextNumber && data.nextNumber !== nextNumber ? data.nextNumber : bumpMinv(nextNumber))
      } else if (response.status === 409) setStage({ kind: "error", code: "no_number" })
      else setStage({ kind: "error", code: CODE_BY_STATUS[response.status] ?? "failed" })
    } catch {
      setStage({ kind: "error", code: "offline" })
    }
  }

  return (
    <div dir={text.dir} lang={lang} className="flex min-h-dvh flex-col bg-background text-foreground">
      <header className="flex items-center justify-between gap-4 border-b border-border px-4 py-3">
        <div className="flex flex-col">
          <span className="text-lg font-bold leading-tight">{text.company}</span>
          <span className="text-base leading-tight text-muted-foreground">{text.hello(workerName)}</span>
        </div>
        <button
          type="button"
          onClick={toggle}
          className="min-h-11 rounded-lg border border-border px-4 text-base font-bold"
          lang={lang === "ar" ? "en" : "ar"}
        >
          {text.switchTo}
        </button>
      </header>

      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-6 py-8 text-center">
        <input
          ref={input}
          type="file"
          accept="image/*"
          capture="environment"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={send}
        />
        <input
          ref={gallery}
          type="file"
          accept="image/*"
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={send}
        />

        {slipsClosed ? (
          <p role="status" className="max-w-sm text-2xl font-bold leading-relaxed text-pretty">{text.slipsNotOpen}</p>
        ) : stage.kind === "done" ? (
          <div role="status" className="flex w-full max-w-sm flex-col items-center gap-6">
            <div className="flex size-40 items-center justify-center rounded-full bg-success text-success-foreground">
              <Check className="size-24" strokeWidth={3} aria-hidden="true" />
            </div>
            <div className="flex flex-col gap-2">
              <h1 className="text-4xl font-extrabold text-balance">{text.received}</h1>
              <p className="text-xl leading-relaxed text-muted-foreground text-pretty">{text.receivedHint}</p>
            </div>
            {shared && !slipMode ? (
              <WorkerStartCard lang={lang} numbers={shared} busy={busy} next onAction={numberAction} />
            ) : (
              <>
                {slipMode ? null : nextNumberCard}
                <button
                  type="button"
                  onClick={openCamera}
                  className="flex min-h-16 w-full items-center justify-center gap-3 rounded-2xl border-2 border-primary px-6 text-2xl font-bold text-primary"
                >
                  <Camera className="size-7" aria-hidden="true" />
                  {text.another}
                </button>
                {uploadButton}
              </>
            )}
          </div>
        ) : shared && !reserved && !slipMode ? (
          <div className="flex w-full max-w-sm flex-col items-center gap-6">
            {kindChooser}
            <WorkerStartCard lang={lang} numbers={shared} busy={busy} onAction={numberAction} />
            {stage.kind === "error" ? (
              <div role="alert" className="flex w-full items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-start text-destructive">
                <AlertCircle className="mt-1 size-7 shrink-0" aria-hidden="true" />
                <p className="text-lg leading-relaxed">{text.errors[stage.code]}</p>
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex w-full max-w-sm flex-col items-center gap-6">
            {kindChooser}
            {slipMode ? null : shared && reserved ? (
              <WorkerReservedCard lang={lang} numbers={{ ...shared, reserved }} busy={busy} onAction={numberAction} />
            ) : (
              nextNumberCard
            )}
            <button
              type="button"
              onClick={openCamera}
              disabled={stage.kind === "sending"}
              className="flex aspect-square w-full flex-col items-center justify-center gap-5 rounded-3xl bg-primary text-primary-foreground shadow-lg transition-transform active:scale-95 disabled:opacity-80"
            >
              {stage.kind === "sending" ? (
                <Loader2 className="size-28 animate-spin" aria-hidden="true" />
              ) : (
                <Camera className="size-28" strokeWidth={1.75} aria-hidden="true" />
              )}
              <span className="text-4xl font-extrabold">{stage.kind === "sending" ? text.sending : slipMode ? text.takeSlip : text.take}</span>
            </button>
            {uploadButton}

            {stage.kind === "error" ? (
              <div role="alert" className="flex w-full items-start gap-3 rounded-2xl bg-destructive/10 p-4 text-start text-destructive">
                <AlertCircle className="mt-1 size-7 shrink-0" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <p className="text-xl font-bold">{text.failed}</p>
                  <p className="text-lg leading-relaxed">{text.errors[stage.code]}</p>
                </div>
              </div>
            ) : (
              <p className="text-xl leading-relaxed text-muted-foreground text-pretty">{slipMode ? text.hintSlip : text.hint}</p>
            )}
            {shared && reserved && !slipMode && stage.kind !== "sending" ? <WorkerCancelNumber lang={lang} busy={busy} onAction={numberAction} /> : null}
          </div>
        )}

        {linkKind === "slips" ? null : <WorkerSentList lang={lang} items={sent} loading={sentLoading} failed={sentFailed} onRefresh={refreshSent} />}
      </main>
    </div>
  )
}
