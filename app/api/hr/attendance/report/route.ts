import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"
import { attendanceReady } from "@/lib/attendance/board"
import { monthCloseReady, monthRows } from "@/lib/attendance/months"
import { salaryReportHtml } from "@/lib/attendance/salary-report"
import { cairoParts } from "@/lib/attendance/time"

// The full salaries report to print (owner 2026-12-30): every worker of the month with the basic salary, the bonus,
// the deductions and the dates. CEO and admin only, like the bank sheet and the cash pay list.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const url = new URL(request.url)
  const db = createAdminClient()
  if (!(await attendanceReady(db)) || !(await monthCloseReady(db))) return NextResponse.json({ ready: false }, { status: 409 })
  try {
    const month = url.searchParams.get("month") || ""
    const board = /^\d{4}-\d{2}$/.test(month) ? await monthRows(db, month, new Date()) : null
    if (!board) return NextResponse.json({ error: "month" }, { status: 400 })
    const html = salaryReportHtml({
      month: board.month,
      from: board.from,
      to: board.to,
      rows: board.rows,
      logoUrl: `${url.origin}/images/image.png`,
      today: cairoParts(new Date()).day,
    })
    return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
  } catch (error: any) {
    console.error("[attendance] salary report failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
