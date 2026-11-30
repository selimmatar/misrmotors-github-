import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { editJobQuote, makeJobQuote, openJobQuote } from "@/lib/job-orders/quote-actions"
import { quotePanel } from "@/lib/job-orders/quote-panel"
import { failResponse, gate, idParam, jobActor, notFound, readBody, serverError } from "@/lib/job-orders/route-helpers"

// The job's parts quotation: GET is the order page panel, POST makes it, PATCH re-prices the open one. Body: { marginPct, labour, parts }.
export const dynamic = "force-dynamic"

const input = (body: Record<string, any>) => ({ marginPct: body.marginPct, labour: body.labour, parts: body.parts })

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    return NextResponse.json(await quotePanel(db, p.id))
  } catch (e) {
    console.error("job quote panel", e)
    return serverError()
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const result = await makeJobQuote(db, jobActor(request), p.id, input(await readBody(request)))
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, quote: result.quote }, { status: 201 })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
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
  const result = await editJobQuote(db, jobActor(request), open.id, input(await readBody(request)))
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, quote: result.quote })
}
