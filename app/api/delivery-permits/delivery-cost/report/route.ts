// GET ?from=YYYY-MM-DD&to=YYYY-MM-DD -> delivery estimate against real cost, per zone. The accountant, the CEO and
// admin only (lib/auth/permissions.ts, under /api/delivery-permits/delivery-cost). Rules: lib/delivery-cost.ts zoneReport.
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadZoneReport } from "@/lib/delivery-cost-db"

export const dynamic = "force-dynamic"

const DAY = /^\d{4}-\d{2}-\d{2}$/

export async function GET(request: Request) {
  const params = new URL(request.url).searchParams
  const from = params.get("from") || ""
  const to = params.get("to") || ""
  if (!DAY.test(from) || !DAY.test(to) || from > to) return NextResponse.json({ error: "Choose a period" }, { status: 400 })
  try {
    return NextResponse.json({ rows: await loadZoneReport(createAdminClient(), from, to) })
  } catch (error) {
    console.error("Delivery zone report error:", error)
    return NextResponse.json({ error: "Could not load the report" }, { status: 500 })
  }
}
