import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { advancesAccess } from "@/lib/job-orders/advance-access"
import { listAdvances, makeAdvance, workersWithOpenJobs } from "@/lib/job-orders/advances"
import { isJobOrdersLive } from "@/lib/job-orders/access"
import { failResponse, readBody, serverError } from "@/lib/job-orders/route-helpers"

// إذن صرف (job orders A2b). GET: the advances (?state=open|settled), or ?view=pick (each worker with their open jobs,
// for the form), or ?view=live (is the feature on: the accountant's menu asks this). POST: make an advance.
// Reading: CEO, admin, and when live the accountant and the maintenance manager. Making: CEO, admin, the accountant.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "read")
  if (access instanceof Response) return access
  const url = new URL(request.url)
  const view = url.searchParams.get("view")
  try {
    if (view === "live") return NextResponse.json({ live: await isJobOrdersLive(db) })
    if (view === "pick") return NextResponse.json({ workers: await workersWithOpenJobs(db) })
    const s = url.searchParams.get("state")
    const state = s === "open" || s === "settled" ? s : undefined
    return NextResponse.json({ advances: await listAdvances(db, { state }) })
  } catch (e) {
    console.error(e)
    return serverError()
  }
}

export async function POST(request: Request) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "write")
  if (access instanceof Response) return access
  const body = await readBody(request)
  const r = await makeAdvance(db, access.actor, {
    workerId: body.workerId,
    jobIds: body.jobIds,
    amount: body.amount,
    reason: body.reason,
    note: typeof body.note === "string" ? body.note : undefined,
  })
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ advance: r.advance })
}
