import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"
import { attendanceReady } from "@/lib/attendance/board"
import { loadPayRecords, monthCloseReady, monthRows } from "@/lib/attendance/months"
import { bankSplit, bankWorkbook } from "@/lib/attendance/bank"

// The salary transfer sheet for the bank (spec 2026-12-22 §5.5): approved months only, CEO and admin only.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const month = new URL(request.url).searchParams.get("month") || ""
  const db = createAdminClient()
  if (!(await attendanceReady(db)) || !(await monthCloseReady(db))) return NextResponse.json({ ready: false }, { status: 409 })
  try {
    const board = await monthRows(db, month, new Date())
    if (!board) return NextResponse.json({ error: "month" }, { status: 400 })
    const ids = board.rows.map((r) => r.employeeId)
    const [pay, people] = await Promise.all([
      loadPayRecords(db, ids),
      ids.length ? db.from("hr_employees").select("employee_id, national_id").in("employee_id", ids) : { data: [], error: null },
    ])
    if (people.error) throw new Error(people.error.message)
    const nationalIds = new Map<number, string | null>(
      ((people.data ?? []) as any[]).map((p) => [Number(p.employee_id), p.national_id ? String(p.national_id).trim() || null : null]),
    )
    const details = new Map(
      ids.map((id) => [id, { nationalId: nationalIds.get(id) ?? null, bankName: pay.get(id)?.bankName ?? null, account: pay.get(id)?.account ?? null }]),
    )
    const { included, skipped } = bankSplit(board.rows, details)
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
