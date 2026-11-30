import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { advancesAccess } from "@/lib/job-orders/advance-access"
import { getAdvance } from "@/lib/job-orders/advances"
import { idParam, notFound, serverError } from "@/lib/job-orders/route-helpers"

// One إذن صرف with its worker, jobs and balance (job orders A2b).
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "read")
  if (access instanceof Response) return access
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    const advance = await getAdvance(db, p.id)
    if (!advance) return notFound("Advance not found.", "إذن الصرف غير موجود.")
    return NextResponse.json({ advance })
  } catch (e) {
    console.error(e)
    return serverError()
  }
}
