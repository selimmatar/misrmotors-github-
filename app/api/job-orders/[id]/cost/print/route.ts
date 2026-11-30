import { createAdminClient } from "@/lib/supabase/admin"
import { costReportHtml } from "@/lib/job-orders/cost-report-html"
import { jobCost } from "@/lib/job-orders/job-cost"
import { gate, idParam, notFound, serverError } from "@/lib/job-orders/route-helpers"
import { loadLogo } from "@/lib/print-logo"

// The printable A5 «تقرير تكلفة أمر الشغل» (A2b): internal only, for the maintenance manager and the CEO.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  let html: string
  try {
    const { data: job, error } = await db.from("job_orders").select("id, job_number, customer_id").eq("id", p.id).maybeSingle()
    if (error) throw error
    if (!job) return notFound("Job not found.", "أمر الشغل غير موجود.")
    let customerName = ""
    if (job.customer_id != null) {
      const { data: c, error: cErr } = await db.from("customers").select("customer_name").eq("customer_id", job.customer_id).maybeSingle()
      if (cErr) throw cErr
      customerName = String(c?.customer_name ?? "")
    }
    html = costReportHtml({ jobNumber: String(job.job_number ?? ""), customerName, cost: await jobCost(db, p.id), logoDataUri: await loadLogo(new URL(request.url).origin) })
  } catch (e) {
    console.error("job cost report", e)
    return serverError()
  }
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
}
