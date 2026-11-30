import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { needsAttention } from "@/lib/job-orders/actions"
import { gate, serverError } from "@/lib/job-orders/route-helpers"

// What needs the manager now: unassigned jobs, slips to check, declined assignments.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  try {
    const db = createAdminClient()
    const denied = await gate(request, db)
    if (denied) return denied
    return NextResponse.json(await needsAttention(db, new Date()))
  } catch (e) {
    console.error("job attention:", e)
    return serverError()
  }
}
