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
import { answer, CARD_KEY, confirmEmail, confirmPayment, isReceiptUrl, markFromChat, pos, refuse, sameDoc, sameUser, sameUserPut } from "@/lib/ai/confirm-helpers"

export const dynamic = "force-dynamic"
// an e-mail card makes a PDF with a headless browser (like /api/document-email)
export const maxDuration = 60

const NO_ACCESS = "You do not have access to this"
const NOTE = "Done from the accountant assistant"
const SOURCE = "accountant-chat"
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
      if (!pos(p.soId) || !pos(p.customerId) || items.length === 0 || items.length > 50) return refuse("This delivery permit card is not valid")
      for (const it of items) if (!pos(it?.product_id) || !(Number(it?.quantity) > 0) || typeof it?.name !== "string" || !it.name.trim()) return refuse("A line on this card is not valid")
      const so = await sameDoc(db, "sales_orders", "so_id", "so_number", p.soId, p.soNumber)
      if (!so || Number(so.customer_id) !== Number(p.customerId)) return refuse("This sales order has changed or is gone. Ask again.", 409)
      if (!may("/api/delivery-permits", "POST")) return refuse(NO_ACCESS, 403)
      // unit prices come from the order's own lines, as the permit screen takes them (an order may carry one product on several lines: the average)
      const lines = await readAll(db, "sales_order_items", "so_item_id, product_id, quantity, unit_price", "so_item_id", (q) => q.eq("so_id", Number(so.so_id)))
      const price = (productId: number) => {
        const own = lines.filter((l) => Number(l.product_id) === productId)
        const qty = own.reduce((s, l) => s + (Number(l.quantity) || 0), 0)
        return qty > 0 ? money(own.reduce((s, l) => s + (Number(l.quantity) || 0) * (Number(l.unit_price) || 0), 0) / qty) : 0
      }
      if (items.some((it: any) => !lines.some((l) => Number(l.product_id) === Number(it.product_id)))) return refuse("A line on this card is no longer on the sales order. Ask again.", 409)
      const body = {
        salesOrderId: Number(so.so_id),
        customerId: Number(so.customer_id),
        recipientName: String(p.recipientName ?? ""),
        recipientPhone: String(p.recipientPhone ?? ""),
        deliveryAddress: String(p.deliveryAddress ?? ""),
        // exactly what the screen's create form sends for each line
        items: items.map((it: any) => {
          const unitPrice = price(Number(it.product_id))
          return { productId: Number(it.product_id), productName: it.name, quantity: Number(it.quantity), unitPrice, total: money(Number(it.quantity) * unitPrice) }
        }),
      }
      const r = await answer(await permitsRoute.POST(sameUser(request, "/api/delivery-permits", body) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not create the delivery permit", r.status)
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
      const [permits, links, receivable] = await Promise.all([
        readAll(db, "delivery_permits", "permit_id, permit_no, status, sales_order_id, invoice_id", "permit_id", (q) => q.eq("sales_order_id", soId)),
        readAll(db, "invoice_delivery_permits", "invoice_id, permit_id", "permit_id"),
        readAll(db, "accounts_receivable", "invoice_id, so_id, status", "invoice_id", (q) => excludeReplaced(q.eq("so_id", soId))),
      ])
      const waiting = new Set((permitsAwaitingInvoice(permits, links, receivable).get(soId) || []).map((x) => Number(x.permit_id)))
      if (ids.some((i) => !waiting.has(i))) return stale()
      if (!may("/api/accounts-receivable/create-from-dps", "POST")) return refuse(NO_ACCESS, 403)
      const r = await answer(await createFromDpsRoute.POST(sameUser(request, "/api/accounts-receivable/create-from-dps", { permit_ids: ids }) as any))
      if (!r.ok) return refuse(r.body?.error || "Could not create the invoice", r.status)
      await markFromChat(db, "DELIVERY_PERMIT", ids[0], userId, NOTE, SOURCE)
      const inv = Array.isArray(r.body?.invoices) ? r.body.invoices.map((i: any) => i.invoiceNumber || i.invoice_number).filter(Boolean).join(", ") : ""
      return NextResponse.json({ ok: true, message: `Invoice ${inv} created for ${so.so_number}`.replace("  ", " ") })
    }

    if (p.kind === "payment") {
      const customer = p.side === "customer"
      const path = customer ? "/api/accounts-receivable/payments" : "/api/accounts-payable/payments"
      if (!may(path, "POST")) return refuse(NO_ACCESS, 403)
      const res = await confirmPayment(request, db, p, receiptUrl, "Recorded from the accountant assistant")
      if (res.ok && pos(p.invoiceId)) await markFromChat(db, customer ? "CUSTOMER_INVOICE" : "AP_INVOICE", Number(p.invoiceId), userId, NOTE, SOURCE)
      return res
    }

    if (p.kind === "email") {
      if (!may("/api/document-email", "POST")) return refuse(NO_ACCESS, 403)
      const res = await confirmEmail(request, db, p)
      if (res.ok && pos(p.id)) await markFromChat(db, p.docKind === "quotation" ? "SALES_QUOTATION" : "SALES_ORDER", Number(p.id), userId, NOTE, SOURCE)
      return res
    }

    if (p.kind === "supplier_bills") {
      const bills = Array.isArray(p.bills) ? p.bills : []
      if (!(AP_PAYMENT_METHODS as readonly string[]).includes(p.method) || bills.length === 0 || bills.length > 30) return refuse("This supplier bills card is not valid")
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
          if (one.ok) await markFromChat(db, "AP_INVOICE", Number(b.invoiceId), userId, NOTE, SOURCE)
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
