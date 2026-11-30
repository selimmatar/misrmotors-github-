import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { gate, serverError } from "@/lib/job-orders/route-helpers"

// Slips waiting for the manager's check: photo address, what the reading found, and the job it suggests.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const { data, error } = await db.from("job_order_slip_drafts").select("*").eq("status", "to_check").order("created_at", { ascending: true })
  if (error) return serverError()
  const drafts = (data || []) as any[]
  const numbers = [...new Set(drafts.map((d) => String(d.read_data?.job_number ?? "").trim()).filter(Boolean))]
  let jobs: { id: number; job_number: string }[] = []
  if (numbers.length > 0) {
    const r = await db.from("job_orders").select("id, job_number").in("job_number", numbers)
    if (r.error) return serverError()
    jobs = r.data || []
  }
  const slips = drafts.map((d) => {
    const suggested = jobs.find((j) => j.job_number === String(d.read_data?.job_number ?? "").trim())
    return {
      id: d.id,
      created_at: d.created_at,
      read_status: d.read_status,
      read: d.read_data ?? null,
      photoUrl: `/api/job-orders/slips/${d.id}/photo`,
      suggestedJob: suggested ? { id: suggested.id, job_number: suggested.job_number } : null,
    }
  })
  return NextResponse.json({ slips })
}
