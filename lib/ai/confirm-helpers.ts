// Helpers shared by the chats' Confirm routes (moved out of app/api/ai/ceo-chat/confirm/route.ts, no change in behaviour).
import { NextResponse } from "next/server"
import * as documentEmailRoute from "@/app/api/document-email/route"
import * as everythingEmailRoute from "@/app/api/document-email/everything/route"
import * as arPaymentsRoute from "@/app/api/accounts-receivable/payments/route"
import * as apPaymentsRoute from "@/app/api/accounts-payable/payments/route"
import { arPaymentLogKey } from "@/lib/ar-payments"
import { AP_PAYMENT_METHODS } from "@/lib/ap-payments"
import { docFacts } from "@/lib/email/document-email"
import { emailList, MAX_RECIPIENTS } from "@/lib/eta/invoice-email"

export const refuse = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
export const pos = (v: unknown) => Number.isInteger(Number(v)) && Number(v) > 0

/** The same request the screen would send, with the person's login (cookie and identity headers) passed on. */
export function sameUser(request: Request, path: string, body: unknown): Request {
  const headers = new Headers({ "content-type": "application/json" })
  for (const [k, v] of request.headers) if (k === "cookie" || k.startsWith("x-mm-")) headers.set(k, v)
  return new Request(new URL(path, request.url), { method: "POST", headers, body: JSON.stringify(body) })
}
export function sameUserPut(request: Request, path: string, body: unknown): Request {
  const r = sameUser(request, path, body)
  return new Request(r.url, { method: "PUT", headers: r.headers, body: JSON.stringify(body) })
}
export async function answer(res: Response) {
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, body }
}
/** The card's document, reloaded by id: it must still carry the number the person saw on the card. */
export async function sameDoc(db: any, table: string, idCol: string, numberCol: string, id: unknown, number: unknown) {
  if (!pos(id) || typeof number !== "string") return null
  const { data, error } = await db.from(table).select("*").eq(idCol, Number(id)).maybeSingle()
  if (error || !data || String(data[numberCol]) !== number) return null
  return data
}
/** A receipt the card uploaded through /api/upload (Vercel Blob); nothing else is accepted as a receipt. */
export { isReceiptUrl } from "@/lib/ai/attachments"
import { isReceiptUrl, isoDay } from "@/lib/ai/attachments"
export const sameMoney = (a: unknown, b: unknown) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005
export const CARD_KEY = /^chat-[a-z0-9-]{6,60}$/
// the payment is dated the day Confirm is pressed (Cairo), not the day the card was made
export const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
export const PARTLY_SAVED = (doc: string) => `Part of this was saved on ${doc} but not all of it. It will not be repeated: check ${doc} on its screen and tell the administrator.`

export async function markFromChat(db: any, entity: string, id: number, userId: number | null, note = "Created from the CEO chat", source = "ceo-chat") {
  const { error } = await db
    .from("workflow_events")
    .insert({ entity_type: entity, entity_id: id, event_type: "NOTE", notes: note, performed_by: userId, metadata: { source } })
  if (error) console.error(`${source === "ceo-chat" ? "CEO chat" : "Chat"} confirm: could not add the note`, error)
}

/** Addresses on a card, re-checked: a list of valid e-mails, 1..MAX_RECIPIENTS. null when the card's list is not valid. */
export function recipients(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return null
  const list = emailList(v.join(","))
  return list.length > 0 && list.length === v.length && list.length <= MAX_RECIPIENTS ? list : null
}
/** E-mails a quotation / sales order as PDF through the same route as the screen's E-mail button. */
export async function sendEmail(request: Request, kind: "quotation" | "sales-order", id: number, to: string[]) {
  return answer(await documentEmailRoute.POST(sameUser(request, "/api/document-email", { kind, id, to: to.join(", ") }) as any))
}


/** A payment card (customer or supplier): the same checks and the same request as the screen's "Record payment". */
export async function confirmPayment(request: Request, db: any, p: any, receiptUrl: unknown, label = "Recorded from the CEO chat") {
  const customer = p.side === "customer"
  if (!["customer", "supplier"].includes(p.side) || !pos(p.invoiceId) || !(Number(p.amount) > 0) || !CARD_KEY.test(String(p.key || ""))) return refuse("This payment card is not valid")
  if (!customer && !(AP_PAYMENT_METHODS as readonly string[]).includes(p.method)) return refuse("This payment card is not valid")
  if (!isReceiptUrl(receiptUrl)) return refuse("Attach the payment receipt first")
  const reference = typeof p.reference === "string" ? p.reference.trim().slice(0, 50) : ""
  // the person chooses the payment date on the card (post-dated cheques, owner 2026-12-11); empty = today (Cairo)
  let paymentDate = cairoToday()
  if (p.paymentDate !== undefined && p.paymentDate !== null && p.paymentDate !== "") {
    const day = isoDay(p.paymentDate)
    if (!day || Math.abs(Date.parse(day) - Date.parse(paymentDate)) > 366 * 86_400_000) return refuse("The payment date is not valid: choose a day up to one year before or after today")
    paymentDate = day
  }
  const table = customer ? "accounts_receivable" : "accounts_payable"
  const inv = await sameDoc(db, table, "invoice_id", "invoice_number", p.invoiceId, p.invoiceNumber)
  if (!inv) return refuse("This invoice has changed or is gone. Ask the chat again.", 409)
  const logKey = customer ? arPaymentLogKey(inv.invoice_id, p.key) : `ap_pay_${inv.invoice_id}_${p.key}`
  if (!sameMoney(customer ? inv.collected_amount : inv.paid_amount, p.paidBefore)) {
    // the invoice moved since the card was made: either this card was already saved, or someone else paid
    const { data: done } = await db.from("idempotency_log").select("status").eq("operation_type", "payment").eq("idempotency_key", logKey).maybeSingle()
    if (done?.status === "completed") return NextResponse.json({ ok: true, message: `This payment on ${inv.invoice_number} was already recorded` })
    if (done?.status === "partial_failure") return refuse(PARTLY_SAVED(inv.invoice_number), 409)
    return refuse(`${inv.invoice_number} has had another payment since this card was made. Ask the chat again.`, 409)
  }
  // the same body as the screen's "Record payment" (accounts-receivable / accounts-payable modules); never an overpayment
  const body: any = { invoiceId: Number(inv.invoice_id), amount: Number(p.amount), receiptUrl, idempotencyKey: p.key }
  if (reference) body.referenceNumber = reference
  if (customer) {
    body.paymentMethod = "installment_payment"
    body.label = label
  } else {
    body.paymentMethod = p.method
  }
  body.paymentDate = paymentDate
  const route = customer ? arPaymentsRoute : apPaymentsRoute
  const path = customer ? "/api/accounts-receivable/payments" : "/api/accounts-payable/payments"
  const r = await answer(await route.POST(sameUser(request, path, body) as any))
  if (r.body?.partialFailure) return refuse(PARTLY_SAVED(inv.invoice_number), 409)
  if (!r.ok) {
    const why =
      r.body?.code === "DUPLICATE_PAYMENT" || r.body?.error?.includes?.("DUPLICATE")
        ? "A payment with the same receipt or reference is already on this invoice. If it is really a second payment, record it on the screen."
        : r.body?.error || "Could not record the payment"
    return refuse(why, r.status)
  }
  if (r.body?.isDuplicate) return NextResponse.json({ ok: true, message: `This payment on ${inv.invoice_number} was already recorded` })
  return NextResponse.json({ ok: true, message: `Payment of ${Number(p.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })} recorded on ${inv.invoice_number}` })
}

/**
 * An e-mail card: re-checks the document, then sends it through the same route as the screen's E-mail button.
 * "Everything" for a sales order goes through the Send window's route, one e-mail per call: a big order goes in
 * several, so the answer carries `nextPart` and the card calls again with `part` until it is done.
 */
export async function confirmEmail(request: Request, db: any, p: any, part?: unknown) {
  if (!["quotation", "sales-order"].includes(p.docKind) || !pos(p.id)) return refuse("This e-mail card is not valid")
  const to = recipients(p.to)
  if (!to) return refuse("The e-mail addresses on this card are not valid")
  const facts = await docFacts(db, p.docKind, Number(p.id))
  if (!facts || facts.number !== p.number) return refuse("This document has changed or is gone. Ask the chat again.", 409)
  if (p.everything === true) {
    if (p.docKind !== "sales-order") return refuse("This e-mail card is not valid")
    const n = Number.isSafeInteger(Number(part)) && Number(part) >= 1 ? Number(part) : 1
    const e = await answer(await everythingEmailRoute.POST(sameUser(request, "/api/document-email/everything", { id: Number(p.id), to: to.join(", "), part: n }) as any))
    if (!e.ok || e.body?.status !== "sent") {
      const why = e.body?.error || `Not sent (${e.body?.status || "error"})`
      return NextResponse.json({ ok: false, error: n > 1 ? `E-mail ${n} was not sent (the ones before it were): ${why} Press Confirm to continue from it.` : why, failedPart: n }, { status: e.status >= 400 ? e.status : 502 })
    }
    const parts = Number(e.body.parts) || 1
    if (n < parts) return NextResponse.json({ ok: true, message: `E-mail ${n} of ${parts} sent for ${facts.number}`, nextPart: n + 1 })
    return NextResponse.json({ ok: true, message: `Everything for ${facts.number} e-mailed to ${to.join(", ")}${parts > 1 ? ` (${parts} e-mails)` : ""}` })
  }
  const e = await sendEmail(request, p.docKind, Number(p.id), to)
  if (!e.ok || e.body?.status !== "sent") return refuse(e.body?.error || `Not sent (${e.body?.status || "error"})`, e.status >= 400 ? e.status : 502)
  return NextResponse.json({ ok: true, message: `${facts.number} e-mailed to ${to.join(", ")}` })
}
