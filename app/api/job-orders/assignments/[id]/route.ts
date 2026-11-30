import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { answerAssignment } from "@/lib/job-orders/actions"
import { failResponse, gate, idParam, jobActor, readBody } from "@/lib/job-orders/route-helpers"

// A worker's answer to an assignment: accepted, or declined with a reason.
export const dynamic = "force-dynamic"

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const result = await answerAssignment(db, jobActor(request), p.id, body.answer, body.reason)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, assignment: result.assignment })
}
