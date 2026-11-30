import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { jobCost } from "@/lib/job-orders/job-cost"
import { gate, idParam, serverError } from "@/lib/job-orders/route-helpers"

// The job's cost and profit panel (A2b, manager only): stock parts, bought parts, transport, the approved quote, warnings.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    return NextResponse.json(await jobCost(db, p.id))
  } catch (e) {
    console.error("job cost", e)
    return serverError()
  }
}
