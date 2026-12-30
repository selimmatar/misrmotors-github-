import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed, attendanceCeo } from "@/lib/attendance/access"
import { attendanceReady } from "@/lib/attendance/board"
import { performanceBoard } from "@/lib/attendance/performance-board"
import { performancePaperHtml } from "@/lib/attendance/paper-html"
import { cairoParts, periodOfDay } from "@/lib/attendance/time"
import { loadPeriodEnds } from "@/lib/attendance/board"
import { loadLogo } from "@/lib/print-logo"

// The workers' monthly performance papers (spec 2026-12-27): A4, one page per worker, or only ?employee_id='s.
// The CEO only, like the Performance tab: each paper carries that worker's money.
export const dynamic = "force-dynamic"

const MONTH = /^\d{4}-\d{2}$/

export async function GET(request: Request) {
  if (!attendanceAllowed(request) || !attendanceCeo(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const db = createAdminClient()
  if (!(await attendanceReady(db))) return NextResponse.json({ ready: false })
  const url = new URL(request.url)
  const now = new Date()
  const month = url.searchParams.get("month") || periodOfDay(cairoParts(now).day, await loadPeriodEnds(db))
  const rawId = url.searchParams.get("employee_id")
  const employeeId = rawId === null || rawId === "" ? undefined : /^\d{1,9}$/.test(rawId) ? Number(rawId) : NaN
  if (!MONTH.test(month) || Number.isNaN(employeeId)) return NextResponse.json({ error: "month" }, { status: 400 })
  try {
    // one worker's paper reads only that worker
    const board = await performanceBoard(db, month, now, employeeId)
    if (!board) return NextResponse.json({ error: "month" }, { status: 400 })
    if (employeeId !== undefined && !board.people.some((p) => p.employeeId === employeeId)) return NextResponse.json({ error: "employee" }, { status: 404 })
    const html = performancePaperHtml({ board, employeeId, logoDataUri: await loadLogo(url.origin) })
    return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
  } catch (error: any) {
    console.error("[attendance] paper failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
