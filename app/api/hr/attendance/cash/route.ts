import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"
import { attendanceReady } from "@/lib/attendance/board"
import { monthCloseReady } from "@/lib/attendance/months"
import { loadPayout } from "@/lib/attendance/payout"
import { cashLines, cashListHtml } from "@/lib/attendance/cash-list"
import { cairoParts } from "@/lib/attendance/time"

// The cash pay list to print and sign (owner 2026-12-23): approved salaries left off the bank sheet for missing bank
// details. CEO and admin only, like the bank sheet.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const url = new URL(request.url)
  const db = createAdminClient()
  if (!(await attendanceReady(db)) || !(await monthCloseReady(db))) return NextResponse.json({ ready: false }, { status: 409 })
  try {
    const payout = await loadPayout(db, url.searchParams.get("month") || "", new Date())
    if (!payout) return NextResponse.json({ error: "month" }, { status: 400 })
    const { board, skipped } = payout
    const html = cashListHtml({
      month: board.month,
      from: board.from,
      to: board.to,
      lines: cashLines(skipped),
      logoUrl: `${url.origin}/images/image.png`,
      today: cairoParts(new Date()).day,
    })
    return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
  } catch (error: any) {
    console.error("[attendance] cash list failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
