// POST { proposal, receiptUrl? } -> saves one card the accountant assistant proposed, after the person pressed Confirm.
// Nothing is written by the AI itself: this route re-checks the card and calls the SAME route the screens use, with the
// person's own login. A route called from here skips the URL middleware, so each call is first checked against the same
// access rules (lib/auth/permissions.ts) with the roles the middleware put on the request.
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { allows, ruleFor } from "@/lib/auth/permissions"
import type { UserRole } from "@/lib/types"
import { knownUserId } from "@/lib/po-history"
import * as permitsRoute from "@/app/api/delivery-permits/route"
import * as createFromDpsRoute from "@/app/api/accounts-receivable/create-from-dps/route"
import { AP_PAYMENT_METHODS } from "@/lib/ap-payments"
import { excludeReplaced } from "@/lib/ar-live"
import { permitsAwaitingInvoice } from "@/lib/accountant-home/cards"
import { readAll } from "@/lib/reports/views"
import { deliverableLines } from "@/lib/ai/accountant-tools"
import { sendPaymentReminder } from "@/lib/email/payment-reminder"
import { confirmSignedPermit } from "@/lib/ai/signed-permit-confirm"
import { answer, CARD_KEY, confirmEmail, confirmPayment, isReceiptUrl, markFromChat, pos, refuse, sameDoc, sameUser, sameUserPut } from "@/lib/ai/confirm-helpers"

export const dynamic = "force-dynamic"
// an e-mail card makes PDFs with a headless browser (like /api/document-email); a payment reminder attaches the
// invoices' documents like the invoice e-mail (/api/eta/invoice-email, also 120)
export const maxDuration = 120

const NO_ACCESS = "You do not have access to this"
const NOTE = "Done from the accountant assistant"
const SOURCE = "accountant-chat"
/** A payment that answers "already recorded" saved nothing now, so it gets no second note. */
const replayed = async (res: Response) => /already recorded/.test(String((await res.clone().json().catch(() => ({})))?.message))
const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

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
  const roles = (request.headers.get("x-mm-roles") || "").split(",").map((r) => r.trim()).filter(Boolean) as UserRole[]
  const may = (path: string, method: string) => {
    const rule = ruleFor(path)
    return !!rule && allows(rule, method, roles)
  }
  // the chat itself is the accountant's (and admin / CEO's); nobody else saves a card through it
  if (!may("/api/ai/accountant-chat", "POST")) return refuse(NO_ACCESS, 403)
  if (!p || typeof p !== "object") return refuse("Nothing to confirm")
  const db = createAdminClient()
  const userId = await knownUserId(db, actorUserId(request))

  try {
    if (p.kind === "delivery_permit") {
      const items = Array.isArray(p.items) ? p.items : []
      if (!pos(p.soId) || !pos(p.customerId) || !CARD_KEY.test(String(p.key || "")) || items.length === 0 || items.length > 50) return refuse("This delivery permit card is not valid")
      if (p.number !== undefined && typeof p.number !== "string") return refuse("This delivery permit card is not valid")
      for (const it of items) if (!(pos(it?.product_id) || (it?.product_id == null && pos(it?.so_item_id))) || !(Number(it?.quantity) > 0) || typeof it?.name !== "string" || !it.name.trim()) return refuse("A line on this card is not valid")
      const so = await sameDoc(db, "sales_orders", "so_id", "so_number", p.soId, p.soNumber)
      if (!so || Number(so.customer_id) !== Number(p.customerId)) return refuse("This sales order has changed or is gone. Ask again.", 409)
      if (!may("/api/delivery-permits", "POST")) return refuse(NO_ACCESS, 403)
      // the same rules the card was made with: the order line's own price; outside-bought goods only up to what arrived
      const { lines } = await deliverableLines(db, Number(so.so_id))
      const sent: any[] = []
      for (const it of items) {
        if (pos(it.product_id)) {
          const own = lines.find((l) => l.product_id === Number(it.product_id))
          if (!own) return refuse("A line on this card is no longer open on the sales order. Ask again.", 409)
          if (Number.isNaN(own.unitPrice)) return refuse("This order has the same item at different prices. Make the permit on its page.", 409)
          // the permit route caps stock quantities itself
          sent.push({ productId: Number(it.product_id), productName: it.name, quantity: Number(it.quantity), unitPrice: own.unitPrice, total: money(Number(it.quantity) * own.unitPrice) })
        } else {
          const own = lines.find((l) => l.so_item_id === Number(it.so_item_id))
          if (!own || Number(it.quantity) > own.quantity + 0.005) return refuse(`More of ${own?.name || it.name} than has been received and not yet delivered. Ask again.`, 409)
          sent.push({ productId: null, productName: own.name, outsourcedName: own.name, supplierName: own.supplierName, quantity: Number(it.quantity), unitPrice: own.unitPrice, total: money(Number(it.quantity) * own.unitPrice) })
        }
      }
      const body = {
        salesOrderId: Number(so.so_id),
        customerId: Number(so.customer_id),
        recipientName: String(p.recipientName ?? ""),
        recipientPhone: String(p.recipientPhone ?? ""),
        deliveryAddress: String(p.deliveryAddress ?? ""),
        // the number the user gave (the permit route checks it and refuses one already used)
        ...(p.number ? { manualNumber: p.number } : {}),
        // exactly what the screen's create form sends for each line
        items: sent,
      }
      // the permit route has no replay key, so the card claims its own key first (the same UNIQUE row the payment routes claim)
      const OP = "accountant_chat_delivery_permit"
      const claim = await db.from("idempotency_log").insert({ operation_type: OP, idempotency_key: p.key, entity_type: "sales_order", entity_id: Number(so.so_id), status: "processing" })
      if (claim.error) {
        if (claim.error.code !== "23505") throw new Error(claim.error.message)
        const { data: prev } = await db.from("idempotency_log").select("status").eq("operation_type", OP).eq("idempotency_key", p.key).maybeSingle()
        if (prev?.status === "completed") return NextResponse.json({ ok: true, message: "This delivery permit was already made" })
        // refused before anything was saved: the same card may try again
        const { data: again } = prev?.status === "failed" ? await db.from("idempotency_log").update({ status: "processing", error_message: null }).eq("operation_type", OP).eq("idempotency_key", p.key).eq("status", "failed").select("id") : { data: null }
        if (!again || again.length !== 1) return refuse(`This delivery permit on ${so.so_number} is already being saved, or stopped half way. Check the order before trying again.`, 409)
      }
      const finish = (status: "completed" | "failed", error?: string) =>
        db.from("idempotency_log").update({ status, error_message: error ?? null, completed_at: new Date().toISOString() }).eq("operation_type", OP).eq("idempotency_key", p.key)
      // if this throws, the claim stays "processing": a second Confirm is refused until someone checks the order
      const r = await answer(await permitsRoute.POST(sameUser(request, "/api/delivery-permits", body) as any))
      if (!r.ok) {
        await finish("failed", String(r.body?.error || r.status))
        return refuse(r.body?.error || "Could not create the delivery permit", r.status)
      }
      await finish("completed")
      const id = Number(r.body?.id)
      if (pos(id)) await markFromChat(db, "DELIVERY_PERMIT", id, userId, NOTE, SOURCE)
      return NextResponse.json({ ok: true, message: `Delivery permit ${r.body?.permitNo || ""} created for ${so.so_number}`.replace("  ", " ") })
    }

    if (p.kind === "permit_approve") {
      const permit = await sameDoc(db, "delivery_permits", "permit_id", "permit_no", p.permitId, p.number)
      if (!permit || permit.status !== "SUBMITTED_SIGNED") return refuse("This permit has changed. Ask again.", 409)
      if (!may("/api/delivery-permits", "PUT")) return refuse(NO_ACCESS, 403)
      const r = await answer(await permitsRoute.PUT(sameUserPut(request, "/api/delivery-permits", { permitId: Number(permit.permit_id), action: "APPROVE" }) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not approve the permit", r.status)
      await markFromChat(db, "DELIVERY_PERMIT", Number(permit.permit_id), userId, NOTE, SOURCE)
      return NextResponse.json({ ok: true, message: `Delivery permit ${permit.permit_no} approved` })
    }

    if (p.kind === "permit_signed") return confirmSignedPermit(request, db, p, may, { userId, note: "Signed copy sent from the accountant assistant", source: SOURCE })

    if (p.kind === "invoice_from_delivery") {
      const ids: number[] = Array.isArray(p.permitIds) ? p.permitIds.map(Number) : []
      if (ids.length === 0 || ids.length > 50 || ids.some((i) => !pos(i)) || new Set(ids).size !== ids.length) return refuse("This invoice card is not valid")
      const stale = () => refuse("These permits have changed or are already invoiced. Ask again.", 409)
      const picked = await readAll(db, "delivery_permits", "permit_id, permit_no, status, sales_order_id, invoice_id", "permit_id", (q) => q.in("permit_id", ids))
      const soId = Number(picked[0]?.sales_order_id)
      if (picked.length !== ids.length || !pos(soId) || picked.some((x) => Number(x.sales_order_id) !== soId)) return stale()
      const so = await sameDoc(db, "sales_orders", "so_id", "so_number", soId, p.soNumber)
      if (!so) return stale()
      // the same "waiting for an invoice" rule as the home cards: every permit on the card must still be waiting
      const [permits, receivable] = await Promise.all([
        readAll(db, "delivery_permits", "permit_id, permit_no, status, sales_order_id, invoice_id", "permit_id", (q) => q.eq("sales_order_id", soId)),
        readAll(db, "accounts_receivable", "invoice_id, so_id, status", "invoice_id", (q) => excludeReplaced(q.eq("so_id", soId))),
      ])
      // links of this order's permits only (the rule needs them all to tell a whole-order invoice from a delivery one)
      const links = permits.length ? await readAll(db, "invoice_delivery_permits", "invoice_id, permit_id", "permit_id", (q) => q.in("permit_id", permits.map((x) => Number(x.permit_id)))) : []
      const waiting = new Set((permitsAwaitingInvoice(permits, links, receivable).get(soId) || []).map((x) => Number(x.permit_id)))
      if (ids.some((i) => !waiting.has(i))) return stale()
      if (!may("/api/accounts-receivable/create-from-dps", "POST")) return refuse(NO_ACCESS, 403)
      const r = await answer(await createFromDpsRoute.POST(sameUser(request, "/api/accounts-receivable/create-from-dps", { permit_ids: ids }) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not create the invoice", r.status)
      const made: any[] = Array.isArray(r.body?.invoices) ? r.body.invoices : []
      for (const i of made) if (pos(i?.invoice_id)) await markFromChat(db, "CUSTOMER_INVOICE", Number(i.invoice_id), userId, NOTE, SOURCE)
      const inv = made.map((i: any) => i.invoiceNumber || i.invoice_number).filter(Boolean).join(", ")
      return NextResponse.json({ ok: true, message: `Invoice ${inv} created for ${so.so_number}`.replace("  ", " ") })
    }

    if (p.kind === "payment") {
      const customer = p.side === "customer"
      const path = customer ? "/api/accounts-receivable/payments" : "/api/accounts-payable/payments"
      if (!may(path, "POST")) return refuse(NO_ACCESS, 403)
      const res = await confirmPayment(request, db, p, receiptUrl, "Recorded from the accountant assistant")
      if (res.ok && pos(p.invoiceId) && !(await replayed(res))) await markFromChat(db, customer ? "CUSTOMER_INVOICE" : "AP_INVOICE", Number(p.invoiceId), userId, NOTE, SOURCE)
      return res
    }

    if (p.kind === "email") {
      if (!may("/api/document-email", "POST")) return refuse(NO_ACCESS, 403)
      const res = await confirmEmail(request, db, p)
      if (res.ok && pos(p.id)) await markFromChat(db, p.docKind === "quotation" ? "SALES_QUOTATION" : "SALES_ORDER", Number(p.id), userId, NOTE, SOURCE)
      return res
    }

    if (p.kind === "payment_reminder") {
      if (!may("/api/document-email", "POST")) return refuse(NO_ACCESS, 403)
      if (!pos(p.customerId) || !CARD_KEY.test(String(p.key || "")) || !Array.isArray(p.to)) return refuse("This reminder card is not valid")
      const only = p.only === undefined ? undefined : Array.isArray(p.only) && p.only.length > 0 && p.only.length <= 50 && p.only.every(pos) ? p.only.map(Number) : null
      if (only === null || (p.upcoming !== undefined && p.upcoming !== true)) return refuse("This reminder card is not valid")
      const { data: c } = await db.from("customers").select("customer_id, customer_name").eq("customer_id", Number(p.customerId)).maybeSingle()
      if (!c) return refuse("This customer is gone. Ask the chat again.", 409)
      const customer = String(c.customer_name ?? "").trim()
      const out = await sendPaymentReminder(db, { customerId: Number(c.customer_id), customer, to: p.to.map(String), key: p.key, only, upcoming: p.upcoming === true })
      if (out.status === "sent") return NextResponse.json({ ok: true, message: `Reminder sent to ${out.to.join(", ")} (${out.count}${p.upcoming ? "" : " late"} invoice${out.count > 1 ? "s" : ""})` })
      if (out.status === "already_sent") return NextResponse.json({ ok: true, message: `This reminder to ${customer} was already sent` })
      if (out.status === "busy") return refuse("This reminder is being sent now. Wait a moment.", 409)
      if (out.status === "nothing_late") {
        if (p.upcoming) return refuse("Nothing on this card is still owed (it may have been paid); nothing was sent.", 409)
        return refuse(only ? "This invoice is no longer late (it may have been paid); nothing was sent." : `${customer} has no late invoice now; nothing was sent.`, 409)
      }
      if (out.status === "bad_address") return refuse("The e-mail addresses on this card are not valid")
      if (out.status === "not_configured") return refuse("E-mail is not set up yet. Ask the admin.", 503)
      return refuse("The e-mail could not be sent. Try again later.", 502)
    }

    if (p.kind === "supplier_bills") {
      const bills = Array.isArray(p.bills) ? p.bills : []
      if (!(AP_PAYMENT_METHODS as readonly string[]).includes(p.method) || bills.length === 0 || bills.length > 30) return refuse("This supplier bills card is not valid")
      // one bill per payment, each with its own receipt (owner, 2026-12-12)
      if (bills.length > 1) return refuse("Supplier bills are paid one bill at a time. Pay them one by one.")
      for (const b of bills) if (!pos(b?.invoiceId) || !(Number(b?.amount) > 0) || !CARD_KEY.test(String(b?.key || ""))) return refuse("A bill on this card is not valid")
      if (new Set(bills.map((b: any) => Number(b.invoiceId))).size !== bills.length) return refuse("A bill is on this card twice")
      if (!isReceiptUrl(receiptUrl)) return refuse("Attach the payment receipt first")
      if (!may("/api/accounts-payable/payments", "POST")) return refuse(NO_ACCESS, 403)
      // one receipt for all the bills; a bill that fails does not stop the others (the payment route's duplicate check is per invoice)
      const results: { invoiceNumber: string; ok: boolean; message: string }[] = []
      for (const b of bills) {
        const invoiceNumber = String(b.invoiceNumber ?? "")
        try {
          const one = await answer(await confirmPayment(request, db, { kind: "payment", side: "supplier", method: p.method, invoiceId: b.invoiceId, invoiceNumber: b.invoiceNumber, amount: b.amount, paidBefore: b.paidBefore, key: b.key }, receiptUrl))
          results.push({ invoiceNumber, ok: one.ok, message: String(one.ok ? one.body?.message : one.body?.error || "Could not record the payment") })
          if (one.ok && !/already recorded/.test(String(one.body?.message))) await markFromChat(db, "AP_INVOICE", Number(b.invoiceId), userId, NOTE, SOURCE)
        } catch (error) {
          console.error("Accountant chat confirm (bill) error:", error)
          results.push({ invoiceNumber, ok: false, message: "Could not save. Check this bill on its screen before trying again." })
        }
      }
      return NextResponse.json({ ok: results.every((r) => r.ok), results })
    }

    return refuse("Unknown card")
  } catch (error) {
    console.error("Accountant chat confirm error:", error)
    return refuse("Could not save. Please try again.", 500)
  }
}
