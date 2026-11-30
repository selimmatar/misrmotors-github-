import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { assignWorkers } from "@/lib/job-orders/actions"
import { failResponse, gate, idParam, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// Assign 1-4 workers to a job for a visit date.
export const dynamic = "force-dynamic"

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const result = await assignWorkers(db, jobActor(request), p.id, { employeeIds: body.employeeIds, visitDate: body.visitDate })
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, assignments: result.assignments }, { status: 201 })
}
