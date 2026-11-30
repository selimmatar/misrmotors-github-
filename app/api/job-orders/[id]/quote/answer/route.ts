import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { answerJobQuote, openJobQuote } from "@/lib/job-orders/quote-actions"
import { failResponse, gate, idParam, jobActor, notFound, readBody, serverError } from "@/lib/job-orders/route-helpers"

// The customer's answer to the job's sent quotation: { answer: "approved" | "refused" | "other_price", note? }.
export const dynamic = "force-dynamic"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  let open
  try {
    open = await openJobQuote(db, p.id)
  } catch {
    return serverError()
  }
  if (!open) return notFound("This job has no open quotation.", "لا يوجد عرض سعر مفتوح لهذا الأمر.")
  const result = await answerJobQuote(db, jobActor(request), open.id, body.answer, body.note)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, quote: result.quote, toBuy: result.toBuy })
}
