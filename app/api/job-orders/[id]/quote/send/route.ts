import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { openJobQuote, sendJobQuote } from "@/lib/job-orders/quote-actions"
import { failResponse, gate, idParam, jobActor, notFound, serverError } from "@/lib/job-orders/route-helpers"

// «إرسال للعميل»: the job's open quotation is marked sent and the job waits for the customer's answer.
export const dynamic = "force-dynamic"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  let open
  try {
    open = await openJobQuote(db, p.id)
  } catch {
    return serverError()
  }
  if (!open) return notFound("This job has no open quotation.", "لا يوجد عرض سعر مفتوح لهذا الأمر.")
  const result = await sendJobQuote(db, jobActor(request), open.id)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, quote: result.quote })
}
