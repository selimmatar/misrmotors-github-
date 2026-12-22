import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"
import { rulesSheetHtml } from "@/lib/attendance/rules-sheet"
import { cairoParts } from "@/lib/attendance/time"

// The rules sheet to print and sign (spec 2026-12-22 §5.5); with ?employee_id= the worker's name is filled in.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  if (!attendanceAllowed(request)) return NextResponse.json({ error: "forbidden" }, { status: 403 })
  const url = new URL(request.url)
  const employeeId = Number(url.searchParams.get("employee_id"))
  let name: string | null = null
  let number: string | null = null
  if (Number.isInteger(employeeId) && employeeId > 0) {
    const { data, error } = await createAdminClient()
      .from("hr_employees")
      .select("full_name, employee_number")
      .eq("employee_id", employeeId)
      .maybeSingle()
    if (error) return NextResponse.json({ error: "failed" }, { status: 500 })
    if (!data) return NextResponse.json({ error: "employee" }, { status: 404 })
    name = data.full_name ? String(data.full_name) : null
    number = data.employee_number ? String(data.employee_number) : null
  }
  const html = rulesSheetHtml({ name, number, logoUrl: `${url.origin}/images/image.png`, today: cairoParts(new Date()).day })
  return new NextResponse(html, { headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store" } })
}
