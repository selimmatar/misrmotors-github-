import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { makePurchase, purchasesPanel } from "@/lib/job-orders/purchases"
import { failResponse, gate, idParam, jobActor, readBody, serverError } from "@/lib/job-orders/route-helpers"

// The job's purchase records (A2b). GET: the order page panel (records, the workers on the job, the open advances that
// cover it). POST: record a purchase, «to check» until the manager confirms it.
// Body: { workerId, advanceId?, paidBy, shop?, boughtOn, bookletNumber?, note?, lines: [{ kind, name, quantity, unitPrice, partId?, productId? }] }
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    return NextResponse.json(await purchasesPanel(db, p.id))
  } catch (e) {
    console.error("job purchases panel", e)
    return serverError()
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const r = await makePurchase(db, jobActor(request), p.id, {
    workerId: body.workerId,
    advanceId: body.advanceId,
    paidBy: body.paidBy,
    shop: typeof body.shop === "string" ? body.shop : undefined,
    boughtOn: body.boughtOn,
    bookletNumber: typeof body.bookletNumber === "string" ? body.bookletNumber : undefined,
    note: typeof body.note === "string" ? body.note : undefined,
    lines: body.lines,
  })
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ purchase: r.purchase })
}
