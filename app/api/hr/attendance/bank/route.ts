import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"
import { attendanceReady } from "@/lib/attendance/board"
import { monthCloseReady } from "@/lib/attendance/months"
import { bankWorkbook } from "@/lib/attendance/bank"
import { loadPayout } from "@/lib/attendance/payout"

// The salary transfer sheet for the bank (spec 2026-12-22 §5.5): approved months only, CEO and admin only.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const month = new URL(request.url).searchParams.get("month") || ""
  const db = createAdminClient()
  if (!(await attendanceReady(db)) || !(await monthCloseReady(db))) return NextResponse.json({ ready: false }, { status: 409 })
  try {
    const payout = await loadPayout(db, month, new Date())
    if (!payout) return NextResponse.json({ error: "month" }, { status: 400 })
    const { board, included, skipped } = payout
    const file = bankWorkbook(board.month, board.from, board.to, included, skipped)
    return new NextResponse(new Uint8Array(file), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename="salaries-FAB-${board.month}.xlsx"`,
        "Cache-Control": "no-store",
      },
    })
  } catch (error: any) {
    console.error("[attendance] bank sheet failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
