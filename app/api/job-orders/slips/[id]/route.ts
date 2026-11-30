import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { confirmVisit, rejectSlip } from "@/lib/job-orders/actions"
import { failResponse, gate, idParam, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// The manager's check of one slip: confirm it as a visit (POST) or send it back as unusable (DELETE).
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

export async function POST(request: Request, { params }: Ctx) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const result = await confirmVisit(db, jobActor(request), p.id, body as any)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, visit: result.visit }, { status: 201 })
}

export async function DELETE(request: Request, { params }: Ctx) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const result = await rejectSlip(db, jobActor(request), p.id, body.reason)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true })
}
