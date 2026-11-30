import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { openJob } from "@/lib/job-orders/actions"
import { failResponse, jobActor, readBody, serverError } from "@/lib/job-orders/route-helpers"
import { JOB_STATUSES } from "@/lib/job-orders/types"

// Job orders: the list (filters status and q) and opening a new job. Workers never see prices; none are here.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const url = new URL(request.url)
  const status = url.searchParams.get("status")
  const q = (url.searchParams.get("q") ?? "").trim().toLowerCase()
  const db = createAdminClient()
  let query = db.from("job_orders").select("*")
  if (status) {
    if (!(JOB_STATUSES as readonly string[]).includes(status)) return NextResponse.json({ error: "Unknown status.", errorAr: "حالة غير معروفة." }, { status: 400 })
    query = query.eq("status", status)
  }
  const { data, error } = await query.order("created_at", { ascending: false }).limit(500)
  if (error) return serverError()
  let jobs = (data || []) as any[]
  if (q) jobs = jobs.filter((j) => [j.job_number, j.machine, j.problem].some((v) => String(v ?? "").toLowerCase().includes(q)))
  return NextResponse.json({ jobs })
}

export async function POST(request: Request) {
  const body = await readBody(request)
  const result = await openJob(createAdminClient(), jobActor(request), {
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
