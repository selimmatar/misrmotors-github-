"use client"
// One place that sends a card to /api/ai/accountant-chat/confirm (nothing is saved before this), plus the card shown
// under an assistant answer in the home chat. The home cards' own buttons use confirmProposal() too.
import { ReceiptPicker } from "@/components/ai-assistant/receipt-picker"
import { useRef, useState } from "react"
import { CalendarDays, Check, Loader2, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { Proposal } from "@/lib/ai/ceo-tools"
import type { AccountantProposal } from "@/lib/ai/accountant-tools"
import type { CardOutcome } from "@/lib/ai/card-notes"
import { isReceiptUrl } from "@/lib/ai/attachments"
import { COPY, cairoDay, cardTitle, fill, fmtMoney, methodLabel, type Lang } from "./copy"


export type ChatProposal = AccountantProposal | Proposal
export type BillResult = { invoiceNumber: string; ok: boolean; message: string }
export type ConfirmOutcome = { ok: boolean; message: string; results?: BillResult[]; failedPart?: number }

/** Uploads a receipt the way the payment screens and the CEO card do (Vercel Blob through /api/upload). */
export async function uploadReceipt(file: File, failed: string): Promise<{ url: string } | { error: string }> {
  const form = new FormData()
  form.append("file", file)
  form.append("folder", "payment-receipts")
  const up = await fetch("/api/upload", { method: "POST", body: form })
  const body = await up.json().catch(() => ({}))
  if (!up.ok || !body.url) return { error: body.error || failed }
  return { url: body.url as string }
}

export async function confirmProposal(proposal: unknown, receiptUrl: string | null, fallback: string, startPart = 1): Promise<ConfirmOutcome> {
  // "everything" for a big sales order goes in several e-mails: the answer says the next one (nextPart) until done
  let part = startPart
  try {
    for (;;) {
      const res = await fetch("/api/ai/accountant-chat/confirm", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ proposal, ...(receiptUrl ? { receiptUrl } : {}), ...(part > 1 ? { part } : {}) }),
      })
      const body = await res.json().catch(() => ({}))
      const results = Array.isArray(body.results) ? (body.results as BillResult[]) : undefined
      if (!res.ok || !body.ok) return { ok: false, message: body.error || (results ? "" : fallback), results, ...(part > 1 || body.failedPart > 1 ? { failedPart: part } : {}) }
      if (Number(body.nextPart) > part) {
        part = Number(body.nextPart)
        continue
      }
      return { ok: true, message: body.message || "", results }
    }
  } catch {
    return { ok: false, message: fallback, ...(part > 1 ? { failedPart: part } : {}) }
  }
}

export function BillResults({ results, lang }: { results: BillResult[]; lang: Lang }) {
  const c = COPY[lang]
  return (
    <ul className="mt-2 space-y-1 text-xs" aria-label={c.saved}>
      {results.map((r, i) => (
        <li key={i} className={`flex items-start gap-1.5 ${r.ok ? "text-emerald-700 dark:text-emerald-400" : "text-destructive"}`}>
          {r.ok ? <Check className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" /> : <X className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
          <span>
            <span dir="ltr" className="font-medium">{r.invoiceNumber}</span> · {r.ok ? c.saved : c.failed}: {r.message}
          </span>
        </li>
      ))}
    </ul>
  )
}

type State = { kind: "open" } | { kind: "saving" } | { kind: "done"; message: string; results?: BillResult[] } | { kind: "cancelled" } | { kind: "failed"; message: string; results?: BillResult[] }

// the chat window can be closed and opened again: a card starts from what already happened to it, so a
// confirmed or cancelled card never offers Confirm a second time
const stateFrom = (o?: CardOutcome): State =>
  o?.state === "confirmed" ? { kind: "done", message: o.message } : o?.state === "cancelled" ? { kind: "cancelled" } : o?.state === "failed" ? { kind: "failed", message: o.message } : { kind: "open" }

export function ChatProposalCard({ proposal, lang, onOutcome, outcome }: { proposal: ChatProposal; lang: Lang; onOutcome: (o: CardOutcome) => void; outcome?: CardOutcome }) {
  const c = COPY[lang]
  const [state, setStateRaw] = useState<State>(() => stateFrom(outcome))
  const [file, setFile] = useState<File | null>(null)
  // a file the person attached in the chat comes on the card as the receipt (they can pick another)
  const chatReceipt = isReceiptUrl((proposal as any).receiptUrl) ? ((proposal as any).receiptUrl as string) : null
  const [receiptUrl, setReceiptUrl] = useState<string | null>(chatReceipt)
  // the payment date: the person chooses it (post-dated cheques); today by default
  // null = not touched: the payment gets the day Confirm is pressed (a card can stay open past midnight)
  const [payDate, setPayDate] = useState<string | null>(null)
  const inFlight = useRef(false)
  // "everything" for a big order: after a failed e-mail, Confirm continues from it
  const resumePart = useRef(1)
  const needsReceipt = proposal.kind === "payment" || proposal.kind === "supplier_bills"
  const setState = (s: State) => {
    setStateRaw(s)
    if (s.kind === "done") onOutcome({ state: "confirmed", message: s.message })
    else if (s.kind === "failed") onOutcome({ state: "failed", message: s.message })
    else if (s.kind === "cancelled") onOutcome({ state: "cancelled", message: "" })
  }

  const confirm = async () => {
    if (inFlight.current) return
    if (needsReceipt && !file && !receiptUrl) return setState({ kind: "failed", message: c.receiptNeeded })
    inFlight.current = true
    setStateRaw({ kind: "saving" })
    try {
      let url = receiptUrl
      if (needsReceipt && !url && file) {
        const up = await uploadReceipt(file, c.receiptFailed)
        if ("error" in up) return setState({ kind: "failed", message: up.error })
        url = up.url
        setReceiptUrl(url)
      }
      const sent = proposal.kind === "payment" ? { ...proposal, paymentDate: payDate || cairoDay() } : proposal
      const out = await confirmProposal(sent, url, c.genericError, resumePart.current)
      resumePart.current = out.ok ? 1 : out.failedPart || 1
      if (out.ok) setState({ kind: "done", message: out.message || c.saved, results: out.results })
      else setState({ kind: "failed", message: out.message || c.paidSome, results: out.results })
    } finally {
      inFlight.current = false
    }
  }

  const p: any = proposal
  return (
    <div className="mt-2 space-y-2 rounded-xl border bg-card p-3 text-sm text-foreground">
      <p className="font-semibold">{cardTitle(p, lang)}</p>
      {p.kind === "delivery_permit" && (
        <ul className="space-y-0.5 text-xs">
          {p.items.map((it: any, i: number) => (
            <li key={i} className="flex justify-between gap-3 border-b py-1 last:border-0">
              <span>{it.name}</span>
              <span className="tabular-nums">{c.cardQty} {it.quantity}</span>
            </li>
          ))}
        </ul>
      )}
      {p.kind === "delivery_permit" && (p.recipientName || p.deliveryAddress || p.number) && (
        <div className="space-y-0.5 text-xs text-muted-foreground">
          {p.number && <p>{c.cardPermitNo} <bdi dir="ltr" className="font-medium text-foreground">{p.number}</bdi></p>}
          {p.recipientName && <p>{c.cardRecipient} {p.recipientName}{p.recipientPhone ? <> · <bdi dir="ltr">{p.recipientPhone}</bdi></> : null}</p>}
          {p.deliveryAddress && <p>{c.cardDeliverTo} {p.deliveryAddress}</p>}
        </div>
      )}
      {p.kind === "delivery_permit" && Array.isArray(p.notArrived) && p.notArrived.length > 0 && (
        <p className="text-xs text-amber-700">{c.cardNotArrived} {p.notArrived.join("، ")}</p>
      )}
      {p.kind === "invoice_from_delivery" && (
        <p className="text-xs">
          {p.permitNumbers.join(", ")} · <bdi dir="ltr">{fmtMoney(p.total, lang)}</bdi>
        </p>
      )}
      {p.kind === "supplier_bills" && (
        <ul className="space-y-0.5 text-xs">
          {p.bills.map((b: any) => (
            <li key={b.key} className="flex justify-between gap-3 border-b py-1 last:border-0">
              <span dir="ltr">{b.invoiceNumber}</span>
              <bdi dir="ltr">{fmtMoney(b.amount, lang)}</bdi>
            </li>
          ))}
          <li className="flex justify-between gap-3 pt-1 font-semibold">
            <span>{methodLabel(p.method, lang)}</span>
            <bdi dir="ltr">{fmtMoney(p.total, lang)}</bdi>
          </li>
        </ul>
      )}
      {p.kind === "payment" && (
        <p className="text-xs">
          {p.party} · <span dir="ltr">{p.invoiceNumber}</span> · <bdi dir="ltr">{fmtMoney(p.amount, lang)}</bdi>
          {p.side === "supplier" && <span> · {methodLabel(p.method, lang)}</span>}
        </p>
      )}
      {p.kind === "payment" && (state.kind === "open" || state.kind === "failed") && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <label className="flex items-center gap-1.5">
            <CalendarDays className="h-3.5 w-3.5" aria-hidden="true" /> {c.payDate}
            <input type="date" required value={payDate || cairoDay()} onChange={(e) => setPayDate(e.target.value || null)} className="min-h-9 rounded-md border bg-background px-2" dir="ltr" />
          </label>
          {p.chequeDate && p.chequeDate !== (payDate || cairoDay()) && (
            <button type="button" onClick={() => setPayDate(p.chequeDate)} className="min-h-9 rounded-full border px-3 hover:border-primary hover:text-primary">
              {fill(c.useChequeDate, { d: p.chequeDate })}
            </button>
          )}
        </div>
      )}
      {p.kind === "payment_reminder" && (
        <ul className="space-y-0.5 text-xs">
          {p.invoices.map((i: any) => (
            <li key={i.invoiceId} className="flex justify-between gap-3 border-b py-1 last:border-0">
              <span><span dir="ltr">{i.number} · {i.due}</span>{p.upcoming && i.late === false && <span className="ms-1 text-muted-foreground">({c.notDueYet})</span>}</span>
              <bdi dir="ltr">{fmtMoney(i.left, lang)}</bdi>
            </li>
          ))}
          <li className="flex justify-between gap-3 pt-1 font-semibold">
            <span>{c.total}</span>
            <bdi dir="ltr">{fmtMoney(p.total, lang)}</bdi>
          </li>
          <li className="pt-1">{c.reminderTo}: <span dir="ltr">{p.to.join(", ")}</span></li>
        </ul>
      )}
      {p.kind === "email" && (
        <p className="text-xs">
          <span dir="ltr">{p.to.join(", ")}</span>
          {p.everything && <span className="block text-muted-foreground">{c.emailEverything}</span>}
        </p>
      )}
      {needsReceipt && chatReceipt && receiptUrl === chatReceipt && !file && (state.kind === "open" || state.kind === "failed") && (
        <p className="flex items-center gap-1.5 text-xs text-emerald-700 dark:text-emerald-400">
          <Check className="h-3.5 w-3.5" aria-hidden="true" /> {c.receiptAttached}
        </p>
      )}
      {needsReceipt && (state.kind === "open" || state.kind === "failed") && (
        <ReceiptPicker
          small
          label={chatReceipt && receiptUrl === chatReceipt && !file ? c.receiptChange : c.receipt}
          choose={c.chooseFile}
          none={c.noFile}
          fileName={file?.name}
          onPick={(picked) => {
            setFile(picked)
            setReceiptUrl(picked ? null : chatReceipt)
          }}
        />
      )}
      {state.kind === "open" || state.kind === "saving" ? (
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={() => setState({ kind: "cancelled" })} disabled={state.kind === "saving"}>
            <X className="me-1 h-4 w-4" /> {c.cancel}
          </Button>
          <Button size="sm" onClick={confirm} disabled={state.kind === "saving"}>
            {state.kind === "saving" ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : <Check className="me-1 h-4 w-4" />} {c.confirm}
          </Button>
        </div>
      ) : state.kind === "done" ? (
        <div role="status" className="font-medium text-emerald-700 dark:text-emerald-400">
          <p className="flex items-center gap-1"><Check className="h-4 w-4" /> {state.message}</p>
          {state.results && <BillResults results={state.results} lang={lang} />}
        </div>
      ) : state.kind === "cancelled" ? (
        <p className="text-muted-foreground" role="status">{c.cancel}</p>
      ) : (
        <div role="alert" className="space-y-1">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <p className="text-destructive">{state.message}</p>
            <Button size="sm" variant="outline" onClick={() => setStateRaw({ kind: "open" })}>{c.tryAgain}</Button>
          </div>
          {state.results && <BillResults results={state.results} lang={lang} />}
        </div>
      )}
    </div>
  )
}
