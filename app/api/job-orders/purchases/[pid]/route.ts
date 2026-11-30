import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { confirmPurchase, correctPurchase, putLineInStock } from "@/lib/job-orders/purchases"
import { badRequest, failResponse, gate, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// One purchase record (A2b). PATCH { action: "confirm" } — the manager confirms a «to check» record.
// PATCH { action: "correct", advanceId?, paidBy, shop?, boughtOn, bookletNumber?, note?, lines } — a new record replaces
// it and the old one is kept, marked «corrected». There is no delete.
export const dynamic = "force-dynamic"

export async function PATCH(request: Request, { params }: { params: Promise<{ pid: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const id = parsePositiveId((await params).pid)
  if (id === null) return badRequest("Invalid id.", "رقم غير صحيح.")
  const body = await readBody(request)
  const actor = jobActor(request)
  let r
  if (body.action === "confirm") r = await confirmPurchase(db, actor, id)
  else if (body.action === "correct")
    r = await correctPurchase(db, actor, id, {
      advanceId: body.advanceId,
      paidBy: body.paidBy,
      shop: typeof body.shop === "string" ? body.shop : undefined,
      boughtOn: body.boughtOn,
      bookletNumber: typeof body.bookletNumber === "string" ? body.bookletNumber : undefined,
      note: typeof body.note === "string" ? body.note : undefined,
      lines: body.lines,
    })
  else if (body.action === "put_in_stock") {
    // a part of this purchase goes back on the shelf after the job was cancelled; the manager picks the product
    const lineId = parsePositiveId(String(body.lineId ?? ""))
    const productId = parsePositiveId(String(body.productId ?? ""))
    if (lineId === null) return badRequest("Choose the line.", "اختر البند.")
    if (productId === null) return badRequest("Choose the product the part goes back to.", "اختر الصنف الذي ترجع إليه القطعة.")
    const { data: owned, error } = await db.from("job_order_purchase_lines").select("id").eq("id", lineId).eq("purchase_id", id)
    if (error) return failResponse({ ok: false, status: 500, error: "Could not save. Try again.", errorAr: "تعذر الحفظ. حاول مرة أخرى." })
    if (!owned || owned.length === 0) return failResponse({ ok: false, status: 404, error: "Purchase line not found.", errorAr: "بند المشتريات غير موجود." })
    const done = await putLineInStock(db, actor, lineId, productId)
    if (!done.ok) return failResponse(done)
    return NextResponse.json({ line: done.line })
  } else return badRequest("Unknown action.", "إجراء غير معروف.")
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ purchase: r.purchase })
}
