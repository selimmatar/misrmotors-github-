import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { attendanceAllowed, attendanceCeo } from "@/lib/attendance/access"
import { attendanceReady, employeePeriod, loadCountFrom, loadEmployees, loadPeriodEnds, loadTripRule, periodBoard, todayBoard, unmatchedPins } from "@/lib/attendance/board"
import { runAction } from "@/lib/attendance/actions"
import { employeeLeave, loadSetting, monthCloseReady, monthRows } from "@/lib/attendance/months"
import { periodOfDay, cairoParts } from "@/lib/attendance/time"
import { advancesView, firstMonthChoices } from "@/lib/attendance/advances"
import { performanceBoard } from "@/lib/attendance/performance-board"

// The CEO's attendance pages (spec 2026-12-22 §5.4): today, the salary period, one employee, and the setup
// (device, device numbers, check-in links, holidays); the performance tab is the CEO's only (spec 2026-12-27).
export const dynamic = "force-dynamic"

const notReady = () => NextResponse.json({ ready: false })

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const db = createAdminClient()
  if (!(await attendanceReady(db))) return notReady()
  const url = new URL(request.url)
  const view = url.searchParams.get("view") || "today"
  const now = new Date()
  try {
    const ends = await loadPeriodEnds(db)
    const month = url.searchParams.get("month") || periodOfDay(cairoParts(now).day, ends)
    if (view === "today") return NextResponse.json({ ready: true, ...(await todayBoard(db, now)) })
    if (view === "period") {
      const board = await periodBoard(db, month, now)
      // canDecide: approving or refusing a field day's trip time is the CEO's
      return board ? NextResponse.json({ ready: true, month, ...board, canDecide: attendanceCeo(request) }) : NextResponse.json({ error: "month" }, { status: 400 })
    }
    if (view === "employee") {
      const employeeId = Number(url.searchParams.get("employee_id"))
      const result = Number.isInteger(employeeId) && employeeId > 0 ? await employeePeriod(db, employeeId, month, now) : null
      if (!result) return NextResponse.json({ error: "employee" }, { status: 404 })
      const leave = await employeeLeave(db, result.employee, Number(result.to.slice(0, 4)))
      return NextResponse.json({ ready: true, month, ...result, leave, canDecide: attendanceCeo(request) })
    }
    if (view === "performance") {
      // the performance tab and its money are the owner's only (owner, 2026-12-27: "only I see it")
      if (!attendanceCeo(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
      const board = await performanceBoard(db, month, now)
      return board ? NextResponse.json({ ready: true, ...board }) : NextResponse.json({ error: "month" }, { status: 400 })
    }
    if (view === "salaries") {
      if (!(await monthCloseReady(db))) return NextResponse.json({ ready: true, monthClose: false })
      const board = await monthRows(db, month, now)
      if (!board) return NextResponse.json({ error: "month" }, { status: 400 })
      // what this month's drafts take per advance (less than the installment when a salary is short)
      const draftParts = new Map<number, number>()
      for (const r of board.rows)
        if (r.status === "draft") for (const p of r.draft?.lines.find((l) => l.key === "advance")?.parts ?? []) draftParts.set(p.id, p.amount)
      const advances = await advancesView(db, month, draftParts)
      return NextResponse.json({ ready: true, canApprove: attendanceCeo(request), ...board, advances, firstMonths: firstMonthChoices(now, ends) })
    }
    if (view === "setup") {
      const [devices, employees, unmatched, holidays, countFrom, perfectBonus, trip] = await Promise.all([
        db.from("attendance_devices").select("id, serial_no, name, status, last_seen_at, approved_at").order("id", { ascending: true }),
        loadEmployees(db),
        unmatchedPins(db),
        db.from("attendance_holidays").select("day, name").gte("day", `${cairoParts(now).day.slice(0, 4)}-01-01`).order("day", { ascending: true }),
        loadCountFrom(db),
        loadSetting(db, "perfect_bonus"),
        loadTripRule(db),
      ])
      if (devices.error) throw new Error(devices.error.message)
      return NextResponse.json({ ready: true, devices: devices.data ?? [], employees, unmatched, holidays: holidays.data ?? [], countFrom, perfectBonus: Number(perfectBonus) || 0, trip, canEditTrip: attendanceCeo(request) })
    }
    return NextResponse.json({ error: "view" }, { status: 400 })
  } catch (error: any) {
    console.error("[attendance] read failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const db = createAdminClient()
  if (!(await attendanceReady(db))) return notReady()
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== "object") return NextResponse.json({ error: "body" }, { status: 400 })
  try {
    const result = await runAction(db, body, actorUserId(request), new URL(request.url).origin, new Date(), attendanceCeo(request))
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json(result)
  } catch (error: any) {
    console.error("[attendance] action failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
