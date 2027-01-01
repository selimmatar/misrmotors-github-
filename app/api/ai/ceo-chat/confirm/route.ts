// POST { proposal } -> saves one card the CEO chat proposed, after the person pressed Confirm (owner request,
// 2026-11-14). Nothing is written by the AI itself: this route re-checks the card and then calls the SAME route the
// screens use (notes, new purchase order, new quotation), with the person's own login, so every check, number and
// history entry is the normal one. A note "Created from the CEO chat" marks the new PO / quotation.
// CEO and admins only (/api/ai in lib/auth/permissions.ts).
import { needsPurchaseOrder } from "@/lib/dp-readiness"
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { knownUserId } from "@/lib/po-history"
import * as notesRoute from "@/app/api/notes/route"
import * as purchaseOrdersRoute from "@/app/api/purchase-orders/route"
import * as quotationsRoute from "@/app/api/sales-quotations/route"
import * as quotationApproveRoute from "@/app/api/sales-quotations/approve/route"
import * as quotationRejectRoute from "@/app/api/sales-quotations/reject/route"
import * as poAdvanceRoute from "@/app/api/purchase-orders/advance/route"
import * as dpRequestsRoute from "@/app/api/dp-requests/route"
import { AP_PAYMENT_METHODS } from "@/lib/ap-payments"
import { reservedCreditTotal } from "@/lib/supplier-credit-apply"
import { checkChatPayment, getPaymentKind, isCalendarDay } from "@/lib/payment-type"
import { savedCustomerEmails } from "@/lib/ai/party-lookup"
import { sameRecentQuotation } from "@/lib/ai/ceo-tools"
import { answer, CARD_KEY, cairoToday, confirmEmail, confirmPayment, markFromChat, pos, recipients, refuse, sameDoc, sameMoney, sameUser, sameUserPut, sendEmail } from "@/lib/ai/confirm-helpers"

export const dynamic = "force-dynamic"
// a card can e-mail a PDF, made by a headless browser (like /api/document-email)
// "everything" for a sales order makes several PDFs and downloads e-invoices in one e-mail
export const maxDuration = 120

const amount = (v: unknown) => Number.isFinite(Number(v)) && Number(v) >= 0
const text = (v: unknown, max: number) => typeof v === "string" && v.trim().length > 0 && v.length <= max


export async function POST(request: Request) {
  let p: any
  let receiptUrl: unknown
  let part: unknown
  try {
    const raw = await request.json()
    p = raw?.proposal
    receiptUrl = raw?.receiptUrl
    part = raw?.part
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

    // the CEO asks the accountant for a delivery permit (owner 2026-12-30): saved by the same route as the screen
    if (p.kind === "dp_request") {
      const items = Array.isArray(p.items) ? p.items : []
      if (!pos(p.soId) || items.length === 0 || items.length > 100) return refuse("This delivery permit request card is not valid")
      const so = await sameDoc(db, "sales_orders", "so_id", "so_number", p.soId, p.soNumber)
      if (!so) return refuse("This sales order changed since the card was made. Ask the chat again.")
      const r = await answer(
        await dpRequestsRoute.POST(
          sameUser(request, "/api/dp-requests", { soId: Number(p.soId), items: items.map((i: any) => ({ soItemId: i?.soItemId, quantity: i?.quantity })), note: typeof p.note === "string" ? p.note : "", wantedDate: p.wantedDate || null }) as any,
        ),
      )
      if (!r.ok) return refuse(r.body?.error || "Could not send the request", r.status)
      return NextResponse.json({ ok: true, message: `Sent to the accountant: a delivery permit for ${p.soNumber}` })
    }

    if (p.kind === "purchase_order") {
      const lines = Array.isArray(p.lines) ? p.lines : []
      // the chat was not sure which supplier: the person picks one on the card first (owner request 2027-01-01)
      if (p.supplierId == null) return refuse("Pick the supplier on the card first")
      if (!pos(p.supplierId) || lines.length === 0 || lines.length > 50) return refuse("This purchase order card is not valid")
      for (const l of lines) {
        if (!text(l?.name, 300) || !(Number(l?.quantity) > 0) || !amount(l?.unitCost)) return refuse("A line on this card is not valid")
        if ((l.sourceSoItemId != null && !pos(l.sourceSoItemId)) || (l.sourceSoId != null && !pos(l.sourceSoId))) return refuse("A line on this card is not valid")
      }
      // how and when the supplier is paid, as asked in the chat (owner 2026-12-30); a card without it is refused
      const paid = checkChatPayment(p.payment)
      if (!paid.ok) return refuse("This purchase order card has no valid payment type and due date. Ask the chat again.")
      const pay = paid.payment
      const poTotal = Math.round(lines.reduce((s: number, l: any) => s + Number(l.quantity) * Number(l.unitCost), 0) * 100) / 100
      const body = {
        supplier_id: Number(p.supplierId),
        order_date: new Date().toISOString().slice(0, 10),
        ...(isCalendarDay(p.deliveryDate) ? { delivery_date: p.deliveryDate } : {}),
        status: "pending",
        currency: "EGP",
        tax_amount: 0,
        // as the Purchase Orders screen saves a single payment; the due date is when its bill falls due
        payment_type: pay.type,
        payment_terms: pay.type === "cheque" ? "cheque" : "prepaid",
        payment_start_date: pay.dueDate,
        ...(pay.type === "cheque"
          ? { cheque_due_date: pay.dueDate, cheque_amount: poTotal, cheque_number: pay.chequeNumber || null, cheque_bank_name: pay.chequeBank || null }
          : {}),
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
      // a quotation is never saved for a customer the chat only guessed (owner request 2027-01-01): the person picks
      // the customer on the card, or says it is a new one that keeps the typed name
      if (p.customerId == null && p.newCustomer !== true) return refuse("Pick the customer on the card first")
      let customerName = String(p.customer).trim()
      if (p.customerId != null) {
        const { data: found, error: findError } = await db.from("customers").select("customer_id, customer_name").eq("customer_id", Number(p.customerId))
        if (findError) throw new Error(findError.message || String(findError))
        if (!found?.length) return refuse("The customer on this card is no longer saved. Pick it again.")
        customerName = String(found[0].customer_name ?? "").trim() || customerName
      }
      // to the customer's saved address: read again here for the customer finally picked (never the card's list)
      let sendTo: string[] | null
      if (p.emailPicked === true) {
        if (p.customerId == null) return refuse("A new customer has no saved e-mail address. Ask the chat to send it to an address you give.")
        const saved = await savedCustomerEmails(db, Number(p.customerId))
        if (!saved.length) return refuse("No e-mail address is saved for this customer. Ask the chat to send it to an address you give.")
        sendTo = recipients(saved)
      } else sendTo = Array.isArray(p.sendTo) && p.sendTo.length ? recipients(p.sendTo) : []
      if (!sendTo) return refuse("The e-mail addresses on this card are not valid")
      // the same offer made again by mistake, for the customer finally picked (owner report, 2026-12-04)
      if (p.allowDuplicate !== true) {
        const same = await sameRecentQuotation(db, p.customerId != null ? Number(p.customerId) : null, customerName, Math.round(lines.reduce((t: number, l: any) => t + Number(l.quantity) * Number(l.unitPrice), 0) * 100) / 100)
        if (same) return refuse(`Quotation ${same.quotation_number} for this customer with the same amount was made in the last 24 hours. Ask the chat again if you really want another one.`)
      }
      const body = {
        customer_id: p.customerId ?? null,
        customer_name: customerName,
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

    if (p.kind === "email") return confirmEmail(request, db, p, part)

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
      // the sales order's payment and due date, as asked in the chat (owner 2026-12-30); only a quotation with its own
      // installment / down-payment plan goes without
      if (p.payment != null) {
        const paid = checkChatPayment(p.payment)
        if (!paid.ok) return refuse("The payment on this card is not valid. Ask the chat again.")
        body.payment = paid.payment
      } else if (!["installment", "hybrid"].includes(getPaymentKind(q.payment_type))) {
        return refuse("This card has no payment type and due date. Ask the chat again.")
      }
      const r = await answer(await quotationApproveRoute.POST(sameUser(request, "/api/sales-quotations/approve", body) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not approve the quotation", r.status)
      const so = r.body?.salesOrder || r.body?.sales_order || r.body?.order || r.body
      const soId = Number(so?.so_id ?? so?.id)
      if (pos(soId)) await markFromChat(db, "SALES_ORDER", soId, userId, "Created from the CEO chat (quotation approved)")
      const done = `Quotation ${q.quotation_number} approved: sales order ${so?.so_number || so?.soNumber || ""} created`.trim()
      // items to be bought that are on no purchase order yet: the chat then offers to prepare it (owner, 2027-01-02)
      const toBuy = pos(soId) ? await needsPurchaseOrder(db, soId).catch(() => []) : []
      const soNumber = String(so?.so_number || so?.soNumber || "")
      return NextResponse.json({
        ok: true,
        message: toBuy.length ? `${done}. Needs a purchase order: ${toBuy.join(", ")}` : done,
        ...(toBuy.length ? { needsPo: { soNumber, items: toBuy } } : {}),
      })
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

    if (p.kind === "payment") return confirmPayment(request, db, p, receiptUrl)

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
