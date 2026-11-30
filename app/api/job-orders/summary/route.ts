import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { jobSummary } from "@/lib/job-orders/summary"
import { gate, serverError } from "@/lib/job-orders/route-helpers"

// The three numbers of the maintenance dashboard: today's open jobs, slips waiting for check, late jobs.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  try {
    return NextResponse.json(await jobSummary(db, new Date()))
  } catch (e) {
    console.error("job summary:", e)
    return serverError()
  }
}
