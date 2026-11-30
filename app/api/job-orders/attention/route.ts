import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { needsAttention } from "@/lib/job-orders/actions"
import { serverError } from "@/lib/job-orders/route-helpers"

// What needs the manager now: unassigned jobs, slips to check, declined assignments.
export const dynamic = "force-dynamic"

export async function GET() {
  try {
    return NextResponse.json(await needsAttention(createAdminClient(), new Date()))
  } catch (e) {
    console.error("job attention:", e)
    return serverError()
  }
}
