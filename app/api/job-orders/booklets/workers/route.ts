import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { requestRoles } from "@/lib/job-orders/access"
import { failResponse, gate, jobActor, readBody } from "@/lib/job-orders/route-helpers"
import { issueBooklet, listWorkerBooklets } from "@/lib/job-orders/slip-booklets"

// Job-slip booklets per maintenance worker (owner, 2026-12-24). CEO / admin only, like the slip print.
// GET: the active Operations workers with their initials, booklets given and slips used. POST { employeeId, initials }:
// gives the worker their next booklet of 50 numbers; the page then prints it through /api/job-orders/booklets/print.
export const dynamic = "force-dynamic"

async function guard(request: Request, db: any): Promise<NextResponse | null> {
  const denied = await gate(request, db)
  if (denied) return denied
  if (!requestRoles(request).some((r) => r === "ceo" || r === "admin"))
    return NextResponse.json({ error: "You don't have permission for this.", errorAr: "ليس لديك صلاحية لهذا الإجراء." }, { status: 403 })
  return null
}

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await guard(request, db)
  if (denied) return denied
  const result = await listWorkerBooklets(db)
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ workers: result.workers }, { headers: { "cache-control": "no-store" } })
}

export async function POST(request: Request) {
  const db = createAdminClient()
  const denied = await guard(request, db)
  if (denied) return denied
  const result = await issueBooklet(db, jobActor(request), await readBody(request))
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ booklet: result.booklet })
}
