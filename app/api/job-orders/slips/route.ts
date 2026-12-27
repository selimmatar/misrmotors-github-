import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { gate, serverError } from "@/lib/job-orders/route-helpers"
import { fullSlipNumber } from "@/lib/job-orders/slip-read"

// Slips waiting for the manager's check: photo address, what the reading found, and the job it suggests.
// Trim, ignore case and the Arabic letter variants (أ إ آ -> ا, ة -> ه, ى -> ي) so «شركة الأمل» finds «شركه الامل».
const nameKey = (v: unknown) =>
  String(v ?? "")
    .trim()
    .toLowerCase()
    .replace(/[أإآ]/g, "ا")
    .replace(/ة/g, "ه")
    .replace(/ى/g, "ي")
    .replace(/\s+/g, " ")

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
  // A follow-up slip with no job number: the job of the earlier slip it names, while that job is still open (owner, 2026-12-27).
  const noNumber = (d: any) => !String(d.read_data?.job_number ?? "").trim()
  const earlierOf = (d: any) => fullSlipNumber(d.read_data?.follows_slip_number, d.read_data?.slip_number) ?? ""
  const follows = [...new Set(drafts.filter(noNumber).map(earlierOf).filter(Boolean))]
  const followJob = new Map<string, { id: number; job_number: string }>()
  if (follows.length > 0) {
    const v = await db.from("job_order_visits").select("job_id, slip_number").in("slip_number", follows)
    if (v.error) return serverError()
    const earlier = (v.data || []) as any[]
    const ids = [...new Set(earlier.map((x) => Number(x.job_id)))]
    const o = ids.length ? await db.from("job_orders").select("id, job_number, status").in("id", ids) : { data: [], error: null }
    if (o.error) return serverError()
    const open = new Map<number, { id: number; job_number: string }>()
    for (const j of (o.data || []) as any[]) if (j.status !== "closed" && j.status !== "cancelled") open.set(Number(j.id), { id: j.id, job_number: j.job_number })
    for (const x of earlier) {
      const j = open.get(Number(x.job_id))
      if (j) followJob.set(String(x.slip_number), j)
    }
  }
  // A slip with no job number but a customer name: that customer's open job, only when there is exactly one.
  const nameOnly = drafts.filter((d) => noNumber(d) && String(d.read_data?.customer_name ?? "").trim())
  let openJobs: { id: number; job_number: string; name: string }[] = []
  if (nameOnly.length > 0) {
    const o = await db.from("job_orders").select("id, job_number, customer_id").not("status", "in", "(closed,cancelled)")
    if (o.error) return serverError()
    const open = (o.data || []) as any[]
    const ids = [...new Set(open.map((j) => j.customer_id).filter((x) => x != null))]
    const c = ids.length ? await db.from("customers").select("customer_id, customer_name").in("customer_id", ids) : { data: [], error: null }
    if (c.error) return serverError()
    const names = new Map<number, string>(((c.data || []) as any[]).map((x) => [Number(x.customer_id), nameKey(x.customer_name)]))
    openJobs = open.map((j) => ({ id: j.id, job_number: j.job_number, name: names.get(Number(j.customer_id)) ?? "" }))
  }
  const slips = drafts.map((d) => {
    const number = String(d.read_data?.job_number ?? "").trim()
    let suggested = jobs.find((j) => j.job_number === number)
    let suggestedBy: "number" | "follow_up" | "customer" | null = suggested ? "number" : null
    const earlierJob = number ? undefined : followJob.get(earlierOf(d))
    if (earlierJob) {
      suggested = earlierJob
      suggestedBy = "follow_up"
    }
    const key = number || earlierJob ? "" : nameKey(d.read_data?.customer_name)
    if (key) {
      const same = openJobs.filter((j) => j.name === key)
      if (same.length === 1) {
        suggested = same[0]
        suggestedBy = "customer"
      }
    }
    return {
      id: d.id,
      created_at: d.created_at,
      read_status: d.read_status,
      read: d.read_data ?? null,
      photoUrl: `/api/job-orders/slips/${d.id}/photo`,
      suggestedBy,
      suggestedJob: suggested ? { id: suggested.id, job_number: suggested.job_number } : null,
    }
  })
  return NextResponse.json({ slips })
}
