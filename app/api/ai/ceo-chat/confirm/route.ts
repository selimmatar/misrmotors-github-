// POST { proposal } -> saves one card the CEO chat proposed, after the person pressed Confirm (owner request,
// 2026-11-14). Nothing is written by the AI itself: this route re-checks the card and then calls the SAME route the
// screens use (notes, new purchase order, new quotation), with the person's own login, so every check, number and
// history entry is the normal one. A note "Created from the CEO chat" marks the new PO / quotation.
// CEO and admins only (/api/ai in lib/auth/permissions.ts).
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { knownUserId } from "@/lib/po-history"
import * as notesRoute from "@/app/api/notes/route"
import * as purchaseOrdersRoute from "@/app/api/purchase-orders/route"
import * as quotationsRoute from "@/app/api/sales-quotations/route"
import * as documentEmailRoute from "@/app/api/document-email/route"
import * as quotationApproveRoute from "@/app/api/sales-quotations/approve/route"
import * as quotationRejectRoute from "@/app/api/sales-quotations/reject/route"
import * as arPaymentsRoute from "@/app/api/accounts-receivable/payments/route"
import * as apPaymentsRoute from "@/app/api/accounts-payable/payments/route"
import * as poAdvanceRoute from "@/app/api/purchase-orders/advance/route"
import { arPaymentLogKey } from "@/lib/ar-payments"
import { AP_PAYMENT_METHODS } from "@/lib/ap-payments"
import { reservedCreditTotal } from "@/lib/supplier-credit-apply"
import { docFacts } from "@/lib/email/document-email"
import { emailList, MAX_RECIPIENTS } from "@/lib/eta/invoice-email"

export const dynamic = "force-dynamic"
// a card can e-mail a PDF, made by a headless browser (like /api/document-email)
export const maxDuration = 60

const refuse = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
const pos = (v: unknown) => Number.isInteger(Number(v)) && Number(v) > 0
const amount = (v: unknown) => Number.isFinite(Number(v)) && Number(v) >= 0
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max

function sameUserPut(request: Request, path: string, body: unknown): Request {
  const r = sameUser(request, path, body)
  return new Request(r.url, { method: "PUT", headers: r.headers, body: JSON.stringify(body) })
}
/** The card's document, reloaded by id: it must still carry the number the person saw on the card. */
async function sameDoc(db: any, table: string, idCol: string, numberCol: string, id: unknown, number: unknown) {
  if (!pos(id) || typeof number !== "string") return null
  const { data, error } = await db.from(table).select("*").eq(idCol, Number(id)).maybeSingle()
  if (error || !data || String(data[numberCol]) !== number) return null
  return data
}

/** The same request the screen would send, with the person's login (cookie and identity headers) passed on. */
function sameUser(request: Request, path: string, body: unknown): Request {
  const headers = new Headers({ "content-type": "application/json" })
  for (const [k, v] of request.headers) if (k === "cookie" || k.startsWith("x-mm-")) headers.set(k, v)
  return new Request(new URL(path, request.url), { method: "POST", headers, body: JSON.stringify(body) })
}
async function answer(res: Response) {
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, body }
}
/** Addresses on a card, re-checked: a list of valid e-mails, 1..MAX_RECIPIENTS. null when the card's list is not valid. */
function recipients(v: unknown): string[] | null {
  if (!Array.isArray(v) || v.some((x) => typeof x !== "string")) return null
  const list = emailList(v.join(","))
  return list.length > 0 && list.length === v.length && list.length <= MAX_RECIPIENTS ? list : null
}
/** E-mails a quotation / sales order as PDF through the same route as the screen's E-mail button. */
async function sendEmail(request: Request, kind: "quotation" | "sales-order", id: number, to: string[]) {
  return answer(await documentEmailRoute.POST(sameUser(request, "/api/document-email", { kind, id, to: to.join(", ") }) as any))
}
/** A receipt the card uploaded through /api/upload (Vercel Blob); nothing else is accepted as a receipt. */
const isReceiptUrl = (v: unknown) => typeof v === "string" && v.length <= 1000 && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/[^\s?#]+$/i.test(v)
const sameMoney = (a: unknown, b: unknown) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005
const CARD_KEY = /^chat-[a-z0-9-]{6,60}$/
// the payment is dated the day Confirm is pressed (Cairo), not the day the card was made
const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
const PARTLY_SAVED = (doc: string) => `Part of this was saved on ${doc} but not all of it. It will not be repeated: check ${doc} on its screen and tell the administrator.`

async function markFromChat(db: any, entity: string, id: number, userId: number | null, note = "Created from the CEO chat") {
  const { error } = await db
    .from("workflow_events")
    .insert({ entity_type: entity, entity_id: id, event_type: "NOTE", notes: note, performed_by: userId, metadata: { source: "ceo-chat" } })
  if (error) console.error("CEO chat confirm: could not add the note", error)
}

export async function POST(request: Request) {
  let p: any
  let receiptUrl: unknown
  try {
    const raw = await request.json()
    p = raw?.proposal
    receiptUrl = raw?.receiptUrl
  } catch {
    return refuse("Invalid JSON body")
  }
  if (!p || typeof p !== "object") return refuse("Nothing to confirm")
  const db = createAdminClient()
  const userId = await knownUserId(db, actorUserId(request))

  try {
    if (p.kind === "note") {
      if (!["so", "po", "quotation"].includes(p.target) || !pos(p.id) || !text(p.text, 4000)) return refuse("This note card is not valid")
      const r = await answer(await notesRoute.POST(sameUser(request, "/api/notes", { type: p.target, id: Number(p.id), text: p.text, userId })))
      if (!r.ok) return refuse(r.body?.error || "Could not save the note", r.status)
      return NextResponse.json({ ok: true, message: `Note added to ${p.number}` })
    }

    if (p.kind === "purchase_order") {
      const lines = Array.isArray(p.lines) ? p.lines : []
      if (!pos(p.supplierId) || lines.length === 0 || lines.length > 50) return refuse("This purchase order card is not valid")
      for (const l of lines) {
        if (!text(l?.name, 300) || !(Number(l?.quantity) > 0) || !amount(l?.unitCost)) return refuse("A line on this card is not valid")
        if ((l.sourceSoItemId != null && !pos(l.sourceSoItemId)) || (l.sourceSoId != null && !pos(l.sourceSoId))) return refuse("A line on this card is not valid")
      }
      const body = {
        supplier_id: Number(p.supplierId),
        order_date: new Date().toISOString().slice(0, 10),
        status: "pending",
        currency: "EGP",
        tax_amount: 0,
        payment_type: "cash",
        payment_terms: "prepaid",
        created_by: userId,
        // every line keeps its name; a line for a sales order is linked to that order's line
        items: lines.map((l: any) => ({
          itemType: "outsourced",
          productName: l.name,
          outsourcedName: l.name,
          quantity: Number(l.quantity),
          unitPrice: Number(l.unitCost),
          sourceSoId: l.sourceSoItemId ? String(l.sourceSoId) : null,
          sourceSoItemId: l.sourceSoItemId ? String(l.sourceSoItemId) : null,
        })),
      }
      const r = await answer(await purchaseOrdersRoute.POST(sameUser(request, "/api/purchase-orders", body)))
      if (!r.ok) return refuse(r.body?.error || "Could not create the purchase order", r.status)
      const po = r.body?.purchaseOrder || r.body?.order || r.body
      const poId = Number(po?.po_id ?? po?.id)
      if (pos(poId)) await markFromChat(db, "PURCHASE_ORDER", poId, userId)
      return NextResponse.json({ ok: true, message: `Purchase order ${po?.po_number || po?.poNumber || ""} created (pending approval)`.replace("  ", " ") })
    }

    if (p.kind === "quotation") {
      const lines = Array.isArray(p.lines) ? p.lines : []
      if (!text(p.customer, 200) || lines.length === 0 || lines.length > 50 || (p.customerId != null && !pos(p.customerId))) return refuse("This quotation card is not valid")
      for (const l of lines) {
        if (!text(l?.name, 300) || !(Number(l?.quantity) > 0) || !amount(l?.unitPrice) || (l.productId != null && !pos(l.productId))) return refuse("A line on this card is not valid")
        if (l.supplier != null && l.supplier !== "" && !text(l.supplier, 200)) return refuse("A line on this card is not valid")
      }
      const sendTo = Array.isArray(p.sendTo) && p.sendTo.length ? recipients(p.sendTo) : []
      if (!sendTo) return refuse("The e-mail addresses on this card are not valid")
      const body = {
        customer_id: p.customerId ?? null,
        customer_name: p.customer,
        validity_days: 30,
        notes: typeof p.notes === "string" ? p.notes.slice(0, 2000) : "",
        items: lines.map((l: any) => ({
          item_type: l.productId ? "inventory" : "outsourced",
          product_id: l.productId ?? null,
          product_name: l.name,
          quantity: Number(l.quantity),
          unit_price: Number(l.unitPrice),
          supplier_name: typeof l.supplier === "string" && l.supplier.trim() ? l.supplier.trim() : null,
        })),
      }
      const r = await answer(await quotationsRoute.POST(sameUser(request, "/api/sales-quotations", body) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not create the quotation", r.status)
      const q = r.body?.quotation
      if (pos(q?.id)) await markFromChat(db, "SALES_QUOTATION", Number(q.id), userId)
      const created = `Quotation ${q?.quotation_number || ""} created`.replace("  ", " ")
      if (!sendTo.length) return NextResponse.json({ ok: true, message: created })
      if (!pos(q?.id)) return NextResponse.json({ ok: true, message: `${created}, but it was not e-mailed. Use E-mail on the quotation.` })
      const e = await sendEmail(request, "quotation", Number(q.id), sendTo)
      if (!e.ok || e.body?.status !== "sent")
        return NextResponse.json({ ok: true, message: `${created}, but the e-mail was not sent (${e.body?.error || e.body?.status || "error"}). Use E-mail on the quotation.` })
      return NextResponse.json({ ok: true, message: `${created} and e-mailed to ${sendTo.join(", ")}` })
    }

    if (p.kind === "email") {
      if (!["quotation", "sales-order"].includes(p.docKind) || !pos(p.id)) return refuse("This e-mail card is not valid")
      const to = recipients(p.to)
      if (!to) return refuse("The e-mail addresses on this card are not valid")
      const facts = await docFacts(db, p.docKind, Number(p.id))
      if (!facts || facts.number !== p.number) return refuse("This document has changed or is gone. Ask the chat again.", 409)
      const e = await sendEmail(request, p.docKind, Number(p.id), to)
      if (!e.ok || e.body?.status !== "sent") return refuse(e.body?.error || `Not sent (${e.body?.status || "error"})`, e.status >= 400 ? e.status : 502)
      return NextResponse.json({ ok: true, message: `${facts.number} e-mailed to ${to.join(", ")}` })
    }

    if (p.kind === "quotation_decision") {
      if (!["approve", "reject"].includes(p.decision)) return refuse("This card is not valid")
      const q = await sameDoc(db, "sales_quotations", "id", "quotation_number", p.id, p.number)
      if (!q) return refuse("This quotation has changed or is gone. Ask the chat again.", 409)
      if (p.decision === "reject") {
        if (!text(p.reason, 1000)) return refuse("A rejection needs a reason")
        const r = await answer(await quotationRejectRoute.POST(sameUser(request, "/api/sales-quotations/reject", { quotation_id: q.id, rejection_reason: p.reason.trim() }) as any))
        if (!r.ok) return refuse(r.body?.error || "Could not reject the quotation", r.status)
        await markFromChat(db, "SALES_QUOTATION", Number(q.id), userId, "Rejected from the CEO chat")
        return NextResponse.json({ ok: true, message: `Quotation ${q.quotation_number} rejected` })
      }
      const body: any = { quotation_id: q.id }
      if (typeof p.customerPo === "string" && p.customerPo.trim()) body.customerPo = p.customerPo.trim().slice(0, 100)
      const r = await answer(await quotationApproveRoute.POST(sameUser(request, "/api/sales-quotations/approve", body) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not approve the quotation", r.status)
      const so = r.body?.salesOrder || r.body?.sales_order || r.body?.order || r.body
      const soId = Number(so?.so_id ?? so?.id)
      if (pos(soId)) await markFromChat(db, "SALES_ORDER", soId, userId, "Created from the CEO chat (quotation approved)")
      return NextResponse.json({ ok: true, message: `Quotation ${q.quotation_number} approved: sales order ${so?.so_number || so?.soNumber || ""} created`.trim() })
    }

    if (p.kind === "po_decision") {
      if (!["approve", "reject"].includes(p.decision)) return refuse("This card is not valid")
      const po = await sameDoc(db, "purchase_orders", "po_id", "po_number", p.id, p.number)
      if (!po) return refuse("This purchase order has changed or is gone. Ask the chat again.", 409)
      if (po.status !== "pending") return refuse(`${po.po_number} is already "${po.status}"`, 409)
      if (p.decision === "reject" && !text(p.reason, 1000)) return refuse("A rejection needs a reason")
      // the same request as the screen's Approve / Reject buttons (lib/app-context.tsx updatePurchaseOrder)
      const body: any = { id: String(po.po_id), status: p.decision === "approve" ? "approved" : "rejected" }
      if (p.decision === "reject") body.rejectionReason = p.reason.trim()
      const r = await answer(await purchaseOrdersRoute.PUT(sameUserPut(request, "/api/purchase-orders", body)))
      if (!r.ok) return refuse(r.body?.error || "Could not update the purchase order", r.status)
      await markFromChat(db, "PURCHASE_ORDER", Number(po.po_id), userId, p.decision === "approve" ? "Approved from the CEO chat" : "Rejected from the CEO chat")
      return NextResponse.json({ ok: true, message: `Purchase order ${po.po_number} ${p.decision === "approve" ? "approved" : "rejected"}` })
    }

    if (p.kind === "payment") {
      const customer = p.side === "customer"
      if (!["customer", "supplier"].includes(p.side) || !pos(p.invoiceId) || !(Number(p.amount) > 0) || !CARD_KEY.test(String(p.key || ""))) return refuse("This payment card is not valid")
      if (!customer && !(AP_PAYMENT_METHODS as readonly string[]).includes(p.method)) return refuse("This payment card is not valid")
      if (!isReceiptUrl(receiptUrl)) return refuse("Attach the payment receipt first")
      const reference = typeof p.reference === "string" ? p.reference.trim().slice(0, 50) : ""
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
        body.label = "Recorded from the CEO chat"
      } else {
        body.paymentMethod = p.method
        body.paymentDate = cairoToday()
      }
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

    if (p.kind === "po_advance") {
      if (!(Number(p.amount) > 0) || !(AP_PAYMENT_METHODS as readonly string[]).includes(p.method) || !CARD_KEY.test(String(p.key || ""))) return refuse("This advance card is not valid")
      const po = await sameDoc(db, "purchase_orders", "po_id", "po_number", p.poId, p.poNumber)
      if (!po) return refuse("This purchase order has changed or is gone. Ask the chat again.", 409)
      // The advance route has no replay key, so the card claims its own key first (the same UNIQUE row the payment
      // routes claim): of two Confirms at the same moment only one goes on.
      const ADVANCE_OP = "ceo_chat_po_advance"
      const claim = await db.from("idempotency_log").insert({ operation_type: ADVANCE_OP, idempotency_key: p.key, entity_type: "purchase_order", entity_id: Number(po.po_id), status: "processing" })
      if (claim.error) {
        if (claim.error.code !== "23505") throw new Error(claim.error.message)
        const { data: prev } = await db.from("idempotency_log").select("status").eq("operation_type", ADVANCE_OP).eq("idempotency_key", p.key).maybeSingle()
        if (prev?.status === "completed") return NextResponse.json({ ok: true, message: `This advance on ${po.po_number} was already recorded` })
        // refused before anything was saved: the same card may try again
        const { data: again } = prev?.status === "failed" ? await db.from("idempotency_log").update({ status: "processing", error_message: null }).eq("operation_type", ADVANCE_OP).eq("idempotency_key", p.key).eq("status", "failed").select("id") : { data: null }
        if (!again || again.length !== 1) return refuse(`This advance on ${po.po_number} is already being saved, or stopped half way. Check the PO before trying again.`, 409)
      }
      const finish = (status: "completed" | "failed", error?: string) =>
        db.from("idempotency_log").update({ status, error_message: error ?? null, completed_at: new Date().toISOString() }).eq("operation_type", ADVANCE_OP).eq("idempotency_key", p.key)
      const reserved = await reservedCreditTotal(db, Number(po.po_id))
      if (reserved.error) {
        await finish("failed", reserved.error)
        throw new Error(reserved.error)
      }
      if (!sameMoney(reserved.total, p.reservedBefore)) {
        await finish("failed", "advances changed")
        return refuse(`The advances on ${po.po_number} changed since this card was made. Check the PO, then ask the chat again.`, 409)
      }
      // the same request as the PO screen's "Pay advance" (components/purchase-order/po-open-actions.tsx)
      const body: any = { id: String(po.po_id), amount: Number(p.amount), paymentMethod: p.method, paymentDate: cairoToday(), referenceNumber: typeof p.reference === "string" ? p.reference.trim().slice(0, 100) : "", userId }
      const r = await answer(await poAdvanceRoute.POST(sameUser(request, "/api/purchase-orders/advance", body) as any))
      if (!r.ok) {
        await finish("failed", String(r.body?.error || r.status))
        return refuse(r.body?.error || "Could not record the advance", r.status)
      }
      await finish("completed")
      await markFromChat(db, "PURCHASE_ORDER", Number(po.po_id), userId, `Advance of ${p.amount} recorded from the CEO chat`)
      return NextResponse.json({ ok: true, message: `Advance of ${Number(p.amount).toLocaleString("en-US", { minimumFractionDigits: 2 })} recorded on ${po.po_number}` })
    }

    return refuse("Unknown card")
  } catch (error) {
    console.error("CEO chat confirm error:", error)
    return refuse("Could not save. Please try again.", 500)
  }
}
