import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { todayOpenJobIds } from "@/lib/job-orders/summary"
import { openJob } from "@/lib/job-orders/actions"
import { failResponse, gate, jobActor, readBody, serverError } from "@/lib/job-orders/route-helpers"
import { JOB_STATUSES } from "@/lib/job-orders/types"

// Job orders: the list (filters status and q) and opening a new job. Workers never see prices; none are here.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const url = new URL(request.url)
  const status = url.searchParams.get("status")
  // Characters that mean something inside a PostgREST filter are dropped, so a search can never break it.
  const q = (url.searchParams.get("q") ?? "").replace(/[%_*,()"\\]/g, " ").trim()
  let query = db.from("job_orders").select("*")
  if (status) {
    if (!(JOB_STATUSES as readonly string[]).includes(status)) return NextResponse.json({ error: "Unknown status.", errorAr: "حالة غير معروفة." }, { status: 400 })
    query = query.eq("status", status)
  }
  if (url.searchParams.get("today") === "1") {
    try {
      const ids = await todayOpenJobIds(db, new Date())
      if (ids.length === 0) return NextResponse.json({ jobs: [] })
      query = query.in("id", ids)
    } catch {
      return serverError()
    }
  }
  if (q) query = query.or(`job_number.ilike.%${q}%,machine.ilike.%${q}%,problem.ilike.%${q}%`)
  const { data, error } = await query.order("created_at", { ascending: false }).limit(500)
  if (error) return serverError()
  return NextResponse.json({ jobs: data || [] })
}

export async function POST(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const body = await readBody(request)
  const result = await openJob(db, jobActor(request), {
    customerId: Number(body.customerId),
    siteId: body.siteId,
    site: body.site,
    machine: body.machine,
    problem: body.problem,
    salesOrderId: body.salesOrderId ?? null,
  })
  if (!result.ok) return failResponse(result)
  return NextResponse.json({ ok: true, job: result.job }, { status: 201 })
}
