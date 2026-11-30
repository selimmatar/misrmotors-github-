import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { confirmPurchase, correctPurchase } from "@/lib/job-orders/purchases"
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
  else return badRequest("Unknown action.", "إجراء غير معروف.")
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ purchase: r.purchase })
}
