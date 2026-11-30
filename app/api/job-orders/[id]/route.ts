import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { orderPage } from "@/lib/job-orders/order-page"
import { logEvent } from "@/lib/job-orders/events"
import { badRequest, idParam, jobActor, notFound, readBody, serverError } from "@/lib/job-orders/route-helpers"

// One job order: the order page data, and edits to what the manager typed (machine, problem, site, type, sales order).
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }
const NOT_FOUND = ["Job not found.", "أمر الشغل غير موجود."] as const

export async function GET(_request: Request, { params }: Ctx) {
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    const page = await orderPage(createAdminClient(), p.id)
    if (!page) return notFound(...NOT_FOUND)
    return NextResponse.json(page)
  } catch (e) {
    console.error("job order page:", e)
    return serverError()
  }
}

const text = (v: unknown) => String(v ?? "").trim() || null
const idOrNull = (v: unknown) => (v === null || v === "" ? null : Number(v))

export async function PATCH(request: Request, { params }: Ctx) {
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const db = createAdminClient()
  const { data: job, error } = await db.from("job_orders").select("*").eq("id", p.id).maybeSingle()
  if (error) return serverError()
  if (!job) return notFound(...NOT_FOUND)

  const changes: Record<string, any> = {}
  if ("machine" in body) changes.machine = text(body.machine)
  if ("problem" in body) changes.problem = text(body.problem)
  if ("jobType" in body) changes.job_type = text(body.jobType)
  if ("siteId" in body) changes.site_id = idOrNull(body.siteId)
  if ("salesOrderId" in body) changes.sales_order_id = idOrNull(body.salesOrderId)
  if (Object.keys(changes).length === 0) return badRequest("Nothing to change.", "لا يوجد ما يتغير.")
  for (const key of ["site_id", "sales_order_id"]) {
    if (key in changes && changes[key] !== null && (!Number.isInteger(changes[key]) || changes[key] <= 0)) return badRequest("Invalid id.", "رقم غير صحيح.")
  }
  if (changes.site_id) {
    const { data: site } = await db.from("customer_sites").select("id, customer_id").eq("id", changes.site_id).maybeSingle()
    if (!site || Number(site.customer_id) !== Number(job.customer_id)) return badRequest("That site does not belong to this customer.", "هذا الموقع لا يخص هذا العميل.")
  }

  const before: Record<string, any> = {}
  const after: Record<string, any> = {}
  for (const [k, v] of Object.entries(changes)) {
    if ((job[k] ?? null) !== v) {
      before[k] = job[k] ?? null
      after[k] = v
    }
  }
  if (Object.keys(after).length === 0) return NextResponse.json({ ok: true, job })

  const { data: saved, error: uErr } = await db
    .from("job_orders")
    .update({ ...after, updated_at: new Date().toISOString() })
    .eq("id", p.id)
    .select("*")
    .single()
  if (uErr || !saved) return NextResponse.json({ error: "Could not save. Try again.", errorAr: "تعذر الحفظ. حاول مرة أخرى." }, { status: 500 })
  await logEvent(db, { jobId: p.id, actor: jobActor(request), action: "edited", details: { before, after } })
  return NextResponse.json({ ok: true, job: saved })
}
