import { createAdminClient } from "@/lib/supabase/admin"
import { advancesAccess } from "@/lib/job-orders/advance-access"
import { getAdvance } from "@/lib/job-orders/advances"
import { advancePrintHtml } from "@/lib/job-orders/advance-print-html"
import { idParam, notFound, serverError } from "@/lib/job-orders/route-helpers"
import { loadLogo } from "@/lib/print-logo"

// The printable A5 «إذن صرف» (job orders A2b), opened in a new tab and printed for the worker to sign.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "read")
  if (access instanceof Response) return access
  const p = await idParam(params)
  if ("response" in p) return p.response
  let advance
  try {
    advance = await getAdvance(db, p.id)
  } catch (e) {
    console.error(e)
    return serverError()
  }
  if (!advance) return notFound("Advance not found.", "إذن الصرف غير موجود.")
  const html = advancePrintHtml({
    advance,
    workerName: advance.workerName,
    jobNumbers: advance.jobNumbers,
    logoDataUri: await loadLogo(new URL(request.url).origin),
  })
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
}
