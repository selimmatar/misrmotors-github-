"use client"

// A card for an action the CEO chat proposes (owner request, 2026-11-14). Nothing is saved until Confirm:
// it posts the card to /api/ai/ceo-chat/confirm, which runs the normal screen route with the person's login.
import { ReceiptPicker } from "@/components/ai-assistant/receipt-picker"
import { useRef, useState } from "react"
import { Check, Loader2, StickyNote, ShoppingCart, FileText, Mail, X, ThumbsUp, ThumbsDown, Banknote, CalendarDays } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Money } from "@/components/erp/money"
import { useI18n } from "@/lib/i18n-context"
import { formatDate } from "@/lib/format"
import type { Proposal } from "@/lib/ai/ceo-tools"
import type { CardOutcome, NeedsPo } from "@/lib/ai/card-notes"
import { isReceiptUrl } from "@/lib/ai/attachments"
import { COPY, cairoDay, fill } from "@/components/accountant-home/copy"
import { PartyPicker, type PartyChoice } from "./party-picker"

type State = { kind: "open" } | { kind: "saving" } | { kind: "done"; message: string; needsPo?: NeedsPo } | { kind: "cancelled" } | { kind: "failed"; message: string }

export function ProposalCard({ proposal, onOutcome }: { proposal: Proposal; onOutcome?: (o: CardOutcome) => void }) {
  const { t, language } = useI18n()
  const c = COPY[language === "ar" ? "ar" : "en"]
  const [state, setStateRaw] = useState<State>({ kind: "open" })
  // tell the chat what happened, so the next question is answered knowing the card was saved, cancelled or failed
  const setState = (s: State) => {
    setStateRaw(s)
    if (s.kind === "done") onOutcome?.({ state: "confirmed", message: s.message, ...(s.needsPo ? { needsPo: s.needsPo } : {}) })
    else if (s.kind === "failed") onOutcome?.({ state: "failed", message: s.message })
    else if (s.kind === "cancelled") onOutcome?.({ state: "cancelled", message: "" })
  }
  // a payment card needs the receipt (as on the payment screens); it is uploaded once and reused on Retry
  const needsReceipt = proposal.kind === "payment"
  const [receiptFile, setReceiptFile] = useState<File | null>(null)
  // a photo / PDF attached in the chat comes on the card as its receipt; the person can still pick another
  const chatReceipt = proposal.kind === "payment" && isReceiptUrl(proposal.receiptUrl) ? proposal.receiptUrl! : null
  const [receiptUrl, setReceiptUrl] = useState<string | null>(chatReceipt)
  // the person chooses the payment date: today by default, the cheque date one tap away
  // null = not touched: the payment gets the day Confirm is pressed (a card can stay open past midnight)
  const [payDate, setPayDate] = useState<string | null>(null)
  // a second tap before the first answer comes back does nothing (as the payment screens' in-flight guards)
  const inFlight = useRef(false)
  const resumePart = useRef(1)
  // the customer (quotation) or supplier (purchase order): the chat's sure pick, or the person picks it here
  const partyCard = proposal.kind === "quotation" || proposal.kind === "purchase_order"
  const sureParty: PartyChoice =
    proposal.kind === "quotation" && proposal.customerId
      ? { id: proposal.customerId, name: proposal.customer }
      : proposal.kind === "purchase_order" && proposal.supplierId
        ? { id: proposal.supplierId, name: proposal.supplier }
        : null
  const [party, setParty] = useState<PartyChoice>(sureParty)
  const [changingParty, setChangingParty] = useState(false)
  const typedParty = proposal.kind === "quotation" ? proposal.customer : proposal.kind === "purchase_order" ? proposal.supplier : ""
  const partyName = party && "id" in party ? party.name : party && "newName" in party ? party.newName : typedParty
  const samePartyAsChat = !!sureParty && !!party && "id" in party && "id" in sureParty && party.id === sureParty.id
  const Icon =
    proposal.kind === "payment" || proposal.kind === "po_advance"
      ? Banknote
      : proposal.kind === "note"
      ? StickyNote
      : proposal.kind === "purchase_order"
        ? ShoppingCart
        : proposal.kind === "email"
          ? Mail
          : proposal.kind === "quotation_decision" || proposal.kind === "po_decision"
            ? proposal.decision === "approve"
              ? ThumbsUp
              : ThumbsDown
            : FileText

  const confirm = async () => {
    if (inFlight.current) return
    if (partyCard && !party) {
      setState({ kind: "failed", message: t(proposal.kind === "quotation" ? "ceo.pick-customer-first" : "ceo.pick-supplier-first") })
      return
    }
    if (needsReceipt && !receiptFile && !receiptUrl) {
      setState({ kind: "failed", message: t("ceo.card-receipt-needed") })
      return
    }
    inFlight.current = true
    setState({ kind: "saving" })
    try {
      let url = receiptUrl
      if (needsReceipt && !url && receiptFile) {
        const form = new FormData()
        form.append("file", receiptFile)
        form.append("folder", "payment-receipts")
        const up = await fetch("/api/upload", { method: "POST", body: form })
        const upBody = await up.json().catch(() => ({}))
        if (!up.ok || !upBody.url) {
          setState({ kind: "failed", message: upBody.error || t("ceo.card-receipt-failed") })
          return
        }
        url = upBody.url as string
        setReceiptUrl(url)
      }
      const sent =
        proposal.kind === "payment"
          ? { ...proposal, paymentDate: payDate || cairoDay() }
          : proposal.kind === "quotation" && party
            ? "id" in party
              ? { ...proposal, customerId: party.id, customer: party.name, newCustomer: undefined, customerOptions: undefined }
              : { ...proposal, customerId: null, customer: party.newName, newCustomer: true, customerOptions: undefined }
            : proposal.kind === "purchase_order" && party && "id" in party
              ? { ...proposal, supplierId: party.id, supplier: party.name, supplierOptions: undefined }
              : proposal
      // "everything" for a big sales order goes in several e-mails: the answer names the next one until done; after a
      // failed one, Confirm continues from it
      for (;;) {
        const part = resumePart.current
        const res = await fetch("/api/ai/ceo-chat/confirm", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ proposal: sent, ...(url ? { receiptUrl: url } : {}), ...(part > 1 ? { part } : {}) }) })
        const body = await res.json().catch(() => ({}))
        if (!res.ok || !body.ok) {
          setState({ kind: "failed", message: body.error || t("message.error") })
          break
        }
        if (Number(body.nextPart) > part) {
          resumePart.current = Number(body.nextPart)
          continue
        }
        resumePart.current = 1
        const needsPo = body.needsPo && Array.isArray(body.needsPo.items) && body.needsPo.items.length ? (body.needsPo as NeedsPo) : undefined
        setState({ kind: "done", message: body.message || t("ceo.card-done"), needsPo })
        break
      }
    } catch {
      setState({ kind: "failed", message: t("message.error") })
    } finally {
      inFlight.current = false
    }
  }

  return (
    <div className="mt-2 rounded-xl border bg-card p-3 text-sm space-y-2 text-foreground">
      <p className="flex items-center gap-2 font-semibold">
        <Icon className="w-4 h-4 text-primary" aria-hidden="true" /> {partyCard && typedParty ? proposal.title.replace(typedParty, partyName) : proposal.title}
      </p>

      {partyCard && (
        <div className="space-y-1">
          {sureParty && !changingParty ? (
            <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted-foreground">
              <span>
                {t(proposal.kind === "quotation" ? "ceo.pick-found-customer" : "ceo.pick-found-supplier")} <bdi className="font-semibold text-foreground">{partyName}</bdi>
              </span>
              {state.kind === "open" || state.kind === "failed" ? (
                <button type="button" className="text-link underline underline-offset-2 max-md:min-h-11" onClick={() => setChangingParty(true)}>
                  {t("ceo.pick-change")}
                </button>
              ) : null}
            </p>
          ) : (
            <>
              {!sureParty && !party && (
                <p className="text-xs text-amber-800 dark:text-amber-300">
                  {fill(t(proposal.kind === "quotation" ? "ceo.pick-not-sure-customer" : "ceo.pick-not-sure-supplier"), { name: typedParty })}
                </p>
              )}
              <PartyPicker
                side={proposal.kind === "quotation" ? "customer" : "supplier"}
                suggestions={(proposal.kind === "quotation" ? proposal.customerOptions : proposal.kind === "purchase_order" ? proposal.supplierOptions : undefined) || []}
                typed={typedParty}
                value={party}
                onChange={setParty}
                allowNew={proposal.kind === "quotation"}
                disabled={state.kind === "saving" || state.kind === "done"}
              />
              {party && "newName" in party && <p className="text-xs text-amber-700 dark:text-amber-400">{t("ceo.card-new-customer")}</p>}
            </>
          )}
        </div>
      )}

      {proposal.kind === "note" && <p className="rounded-md bg-amber-500/15 px-2 py-1 whitespace-pre-wrap">{proposal.text}</p>}

      {proposal.kind === "purchase_order" && (
        <>
          {proposal.soNumber && <p className="text-xs text-muted-foreground">{t("ceo.card-for-order")} {proposal.soNumber}</p>}
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-start font-semibold py-1">{t("ov.item")}</th>
                  <th className="text-end font-semibold py-1 ps-3 whitespace-nowrap">{t("quantity")}</th>
                  <th className="text-end font-semibold py-1 ps-3 whitespace-nowrap">{t("po.cost-per-unit")}</th>
                </tr>
              </thead>
              <tbody>
                {proposal.lines.map((l, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-1">
                      {l.name}
                      {!l.sourceSoItemId && proposal.soNumber && <span className="block text-amber-700 dark:text-amber-400">{t("ceo.card-not-linked")}</span>}
                    </td>
                    <td className="py-1 ps-3 text-end whitespace-nowrap align-top">{l.quantity}</td>
                    <td className="py-1 ps-3 text-end whitespace-nowrap align-top"><Money value={l.unitCost} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-end font-semibold">{t("ceo.card-total")} <Money value={proposal.total} /></p>
          <PaymentLine payment={proposal.payment} />
          {proposal.deliveryDate && (
            <p className="text-xs">
              {t("ceo.card-delivery")} {formatDate(proposal.deliveryDate, language)}
            </p>
          )}
          <p className="text-xs text-muted-foreground">{t("ceo.card-po-help")}</p>
        </>
      )}

      {proposal.kind === "quotation" && (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-xs tabular-nums">
              <thead>
                <tr className="text-muted-foreground border-b">
                  <th className="text-start font-semibold py-1">{t("ov.item")}</th>
                  <th className="text-end font-semibold py-1 ps-3 whitespace-nowrap">{t("quantity")}</th>
                  <th className="text-end font-semibold py-1 ps-3 whitespace-nowrap">{t("ceo.card-price")}</th>
                </tr>
              </thead>
              <tbody>
                {proposal.lines.map((l, i) => (
                  <tr key={i} className="border-b last:border-0">
                    <td className="py-1">
                      {l.name}
                      {!l.productId && <span className="block text-muted-foreground">{t("ceo.card-outsourced")}</span>}
                      {l.supplier && <span className="block text-muted-foreground">{t("ceo.card-supplier")} {l.supplier}</span>}
                    </td>
                    <td className="py-1 ps-3 text-end whitespace-nowrap align-top">{l.quantity}</td>
                    <td className="py-1 ps-3 text-end whitespace-nowrap align-top"><Money value={l.unitPrice} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="text-end font-semibold">{t("ceo.card-subtotal")} <Money value={proposal.total} /></p>
          {proposal.notes && <p className="text-xs text-muted-foreground whitespace-pre-wrap">{proposal.notes}</p>}
          {!!proposal.sendTo?.length && !(proposal.emailPicked && !samePartyAsChat) && (
            <p className="flex items-start gap-1 text-xs">
              <Mail className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" /> {t("ceo.card-then-email")} <span dir="ltr">{proposal.sendTo.join(", ")}</span>
            </p>
          )}
          {proposal.emailPicked && (!proposal.sendTo?.length || !samePartyAsChat) && (
            <p className="flex items-start gap-1 text-xs">
              <Mail className="w-3.5 h-3.5 mt-0.5 shrink-0" aria-hidden="true" /> {t("ceo.card-email-picked")}
            </p>
          )}
        </>
      )}

      {(proposal.kind === "quotation_decision" || proposal.kind === "po_decision") && (
        <div className="space-y-1 text-xs">
          <p>
            {proposal.kind === "quotation_decision" ? proposal.customer : proposal.supplier} · <Money value={proposal.total} />
          </p>
          {proposal.decision === "approve" && proposal.kind === "quotation_decision" && <p>{t("ceo.card-becomes-so")}</p>}
          {proposal.decision === "approve" && proposal.kind === "quotation_decision" && (
            <PaymentLine payment={proposal.payment} keptPlan={proposal.keptPlan} />
          )}
          {proposal.kind === "quotation_decision" && proposal.customerPo && (
            <p>
              {t("ceo.card-customer-po")} <span dir="ltr">{proposal.customerPo}</span>
            </p>
          )}
          {proposal.decision === "reject" && (
            <p className="rounded-md bg-destructive/10 px-2 py-1 whitespace-pre-wrap">
              {t("ceo.card-reason")} {proposal.reason}
            </p>
          )}
        </div>
      )}

      {proposal.kind === "dp_request" && (
        <div className="space-y-1 text-xs">
          {proposal.customer && <p className="text-muted-foreground">{proposal.customer}</p>}
          <ul className="list-disc ps-4">
            {proposal.items.map((i) => (
              <li key={i.soItemId}>
                {i.name} × <span dir="ltr">{i.quantity}</span>
              </li>
            ))}
          </ul>
          {proposal.wantedDate && <p>{t("ceo.card-dpr-wanted")} <span dir="ltr">{proposal.wantedDate}</span></p>}
          {proposal.note && <p className="rounded-md bg-amber-500/15 px-2 py-1 whitespace-pre-wrap">{proposal.note}</p>}
          {!!proposal.waiting?.length && (
            <div className="rounded-md border border-amber-600/40 bg-amber-500/10 px-2 py-1 text-amber-900 dark:text-amber-200">
              <p className="font-semibold">{t("ceo.card-dpr-waiting")}</p>
              <ul className="list-disc ps-4">
                {proposal.waiting.map((w, i) => (
                  <li key={i}>
                    <bdi>{w.name}</bdi>: {w.pos.length ? <>{t("ceo.card-dpr-on-po")} <bdi dir="ltr">{w.pos.join(", ")}</bdi></> : t("ceo.card-dpr-no-po")}
                  </li>
                ))}
              </ul>
            </div>
          )}
          <p className="text-muted-foreground">{t("ceo.card-dpr-help")}</p>
        </div>
      )}

      {proposal.kind === "email" && (
        <p className="text-xs">
          {t("ceo.card-email-to")} <span dir="ltr" className="font-medium">{proposal.to.join(", ")}</span>
          <span className="block text-muted-foreground">{proposal.everything ? t("ceo.card-email-everything") : t("ceo.card-email-pdf")}</span>
          {proposal.everything && (proposal.parts || 1) > 1 && <span className="block text-muted-foreground">{fill(t("send.all-parts"), { parts: proposal.parts! })}</span>}
        </p>
      )}


      {proposal.kind === "payment" && (
        <div className="space-y-1">
          <p>
            {proposal.party} · <span dir="ltr">{proposal.invoiceNumber}</span>
          </p>
          <p className="font-semibold">
            {t("ceo.card-pay-amount")} <Money value={proposal.amount} />
          </p>
          <p className="text-xs text-muted-foreground">
            {t("ceo.card-still-owed")} <Money value={proposal.balance} /> → <Money value={Math.round((proposal.balance - proposal.amount) * 100) / 100} />
          </p>
          {proposal.side === "supplier" && <p className="text-xs">{t("ceo.card-method")} {t(`ceo.method-${proposal.method}`)}</p>}
          {proposal.reference && (
            <p className="text-xs">
              {t("ceo.card-reference")} <span dir="ltr">{proposal.reference}</span>
            </p>
          )}
          {state.kind === "open" || state.kind === "failed" ? (
            <>
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="flex items-center gap-2">
                  <CalendarDays className="w-3.5 h-3.5" aria-hidden="true" /> {c.payDate}
                  <input type="date" required value={payDate || cairoDay()} onChange={(e) => setPayDate(e.target.value || null)} className="min-h-9 rounded-md border bg-background px-2 text-xs" dir="ltr" />
                </label>
                {proposal.chequeDate && proposal.chequeDate !== (payDate || cairoDay()) && (
                  <button type="button" onClick={() => setPayDate(proposal.chequeDate!)} className="rounded-full border px-2 py-1 hover:bg-muted">
                    {fill(c.useChequeDate, { d: proposal.chequeDate })}
                  </button>
                )}
              </div>
              {chatReceipt && receiptUrl === chatReceipt && !receiptFile && (
                <p className="text-xs text-emerald-700 dark:text-emerald-400">
                  <a href={chatReceipt} target="_blank" rel="noreferrer" className="underline">{c.receiptAttached}</a>
                </p>
              )}
              <ReceiptPicker
                small
                label={chatReceipt ? c.receiptChange : t("ceo.card-receipt")}
                choose={c.chooseFile}
                none={c.noFile}
                fileName={receiptFile?.name}
                onPick={(picked) => {
                  setReceiptFile(picked)
                  setReceiptUrl(picked ? null : chatReceipt)
                }}
              />
            </>
          ) : null}
        </div>
      )}

      {proposal.kind === "po_advance" && (
        <div className="space-y-1">
          <p>
            {proposal.supplier} · <span dir="ltr">{proposal.poNumber}</span> · {t("ceo.card-po-total")} <Money value={proposal.poTotal} />
          </p>
          <p className="font-semibold">
            {t("ceo.card-advance")} <Money value={proposal.amount} />
          </p>
          {proposal.reservedBefore > 0 && (
            <p className="text-xs text-muted-foreground">
              {t("ceo.card-advanced-before")} <Money value={proposal.reservedBefore} />
            </p>
          )}
          <p className="text-xs">{t("ceo.card-method")} {t(`ceo.method-${proposal.method}`)}</p>
          {proposal.reference && (
            <p className="text-xs">
              {t("ceo.card-reference")} <span dir="ltr">{proposal.reference}</span>
            </p>
          )}
        </div>
      )}

      {state.kind === "open" || state.kind === "saving" ? (
        <div className="flex flex-wrap justify-end gap-2 pt-1">
          <Button size="sm" variant="outline" onClick={() => setState({ kind: "cancelled" })} disabled={state.kind === "saving"}>
            <X className="w-4 h-4 me-1" /> {t("action.cancel")}
          </Button>
          <Button size="sm" onClick={confirm} disabled={state.kind === "saving"}>
            {state.kind === "saving" ? <Loader2 className="w-4 h-4 me-1 animate-spin" /> : <Check className="w-4 h-4 me-1" />} {t("ceo.card-confirm")}
          </Button>
        </div>
      ) : state.kind === "done" ? (
        <p className="text-emerald-700 dark:text-emerald-400 font-medium flex items-center gap-1" role="status">
          <Check className="w-4 h-4" /> {state.message}
        </p>
      ) : state.kind === "cancelled" ? (
        <p className="text-muted-foreground" role="status">{t("ceo.card-cancelled")}</p>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2" role="alert">
          <p className="text-destructive">{state.message}</p>
          <Button size="sm" variant="outline" onClick={() => setState({ kind: "open" })}>{t("common.retry")}</Button>
        </div>
      )}
    </div>
  )
}

/** How and when the money is paid, as asked in the chat (owner 2026-12-30). */
function PaymentLine({ payment, keptPlan }: { payment?: { type: string; dueDate: string; chequeNumber?: string; chequeBank?: string } | null; keptPlan?: string }) {
  const { t, language } = useI18n()
  if (!payment && keptPlan)
    return (
      <p className="text-xs font-medium">
        {t("ceo.card-payment")} {t(`payment.${keptPlan}`)} ({t("ceo.card-plan-kept")})
      </p>
    )
  if (!payment) return null
  return (
    <p className="rounded-md bg-primary/10 px-2 py-1 text-xs font-medium">
      {t("ceo.card-payment")} {t(`payment.${payment.type}`)} · {t("ceo.card-due").replace("{date}", formatDate(payment.dueDate, language))}
      {payment.chequeNumber && (
        <>
          {" "}· {t("ceo.card-cheque-no")} <span dir="ltr">{payment.chequeNumber}</span>
        </>
      )}
      {payment.chequeBank && <> · {payment.chequeBank}</>}
    </p>
  )
}
