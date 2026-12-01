import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { advancesAccess } from "@/lib/job-orders/advance-access"
import { getAdvance, recordAdvancePayment, settleAdvance } from "@/lib/job-orders/advances"
import { badRequest, failResponse, idParam, notFound, readBody, serverError } from "@/lib/job-orders/route-helpers"

// One إذن صرف with its worker, jobs and balance (job orders A2b). PATCH (CEO, admin, the accountant):
// { action: "payment", kind: "worker_returned" | "company_paid" | "spent", amount, note? } records money handed back,
// paid out, or spent on an advance with no job (a note is required for «spent»);
// { action: "settle" } closes it once nothing is left or owed. Both answer with the advance as it now stands.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "read")
  if (access instanceof Response) return access
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    const advance = await getAdvance(db, p.id)
    if (!advance) return notFound("Advance not found.", "إذن الصرف غير موجود.")
    return NextResponse.json({ advance })
  } catch (e) {
    console.error(e)
    return serverError()
  }
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "write")
  if (access instanceof Response) return access
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  let r
  if (body.action === "payment") {
    r = await recordAdvancePayment(db, access.actor, p.id, { kind: body.kind, amount: body.amount, note: typeof body.note === "string" ? body.note : undefined })
  } else if (body.action === "settle") {
    r = await settleAdvance(db, access.actor, p.id)
  } else {
    return badRequest("Unknown action: use payment or settle.", "إجراء غير معروف: استخدم تسجيل مبلغ أو تسوية.")
  }
  if (!r.ok) return failResponse(r)
  try {
    return NextResponse.json({ advance: await getAdvance(db, p.id) })
  } catch (e) {
    console.error(e)
    return serverError()
  }
}
