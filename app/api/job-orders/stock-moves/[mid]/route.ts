import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { confirmStockMove, markCountChecked, refuseStockMove } from "@/lib/job-orders/stock-moves"
import { badRequest, failResponse, gate, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// One stock move (A2b). PATCH { action: "confirm" } — the manager confirms it (stock moves now);
// { action: "refuse", reason? } — refused, nothing moves; { action: "count-checked" } — after a confirmed «مش موجود»,
// the stock count was checked. There is no delete.
export const dynamic = "force-dynamic"

export async function PATCH(request: Request, { params }: { params: Promise<{ mid: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const id = parsePositiveId((await params).mid)
  if (id === null) return badRequest("Invalid id.", "رقم غير صحيح.")
  const body = await readBody(request)
  const actor = jobActor(request)
  let r
  if (body.action === "confirm") r = await confirmStockMove(db, actor, id)
  else if (body.action === "refuse") r = await refuseStockMove(db, actor, id, typeof body.reason === "string" ? body.reason : undefined)
  else if (body.action === "count-checked") r = await markCountChecked(db, actor, id)
  else return badRequest("Unknown action.", "إجراء غير معروف.")
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ move: r.move })
}
