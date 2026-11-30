import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { closeJob } from "@/lib/job-orders/actions"
import { failResponse, gate, idParam, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// Close or cancel a job with a reason: { to: "closed" | "cancelled", reason }. Maintenance manager, CEO or admin.
export const dynamic = "force-dynamic"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const result = await closeJob(db, jobActor(request), p.id, { to: body.to, reason: body.reason })
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, job: result.job })
}
