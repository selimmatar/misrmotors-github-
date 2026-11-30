import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { isJobOrdersLive } from "@/lib/job-orders/access"
import { gate } from "@/lib/job-orders/route-helpers"

// Is the job-orders feature switched on? The menu asks this; maintenance gets 404 while it is off.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  return NextResponse.json({ live: await isJobOrdersLive(db) })
}
