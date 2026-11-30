import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { badRequest, gate, serverError } from "@/lib/job-orders/route-helpers"
import { parsePositiveId } from "@/lib/parse-id"
import { isInactiveStatus } from "@/lib/hr/employee-rules"
import { stockFor } from "@/lib/job-orders/pricing"

// Pick lists for the job-order screens: customers (search), a customer's sites, products (search, with free stock and
// stock cost for pricing a job quotation), and the people who can be
// sent on jobs. The HR employees route is for admin/CEO and carries pay, so the maintenance screens use this instead.
export const dynamic = "force-dynamic"

const FIELD_WORDS = ["operation", "shipping", "shipment", "تشغيل", "عمليات", "شحن"]
const isFieldDepartment = (name: unknown) => {
  const n = String(name ?? "").trim().toLowerCase()
  return n !== "" && FIELD_WORDS.some((w) => n.includes(w))
}

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const url = new URL(request.url)
  const kind = url.searchParams.get("kind")

  if (kind === "customers") {
    const q = (url.searchParams.get("q") ?? "").replace(/[%_*,()"\\]/g, " ").trim()
    const ids = (url.searchParams.get("ids") ?? "").split(",").map((x) => parsePositiveId(x.trim())).filter((x): x is number => x !== null).slice(0, 200)
    let query = db.from("customers").select("customer_id, customer_name")
    // the search is capped; a lookup by ids returns every id asked for
    if (ids.length > 0) query = query.in("customer_id", ids)
    else {
      if (q) query = query.ilike("customer_name", `%${q}%`)
      query = query.limit(20)
    }
    const { data, error } = await query.order("customer_name", { ascending: true })
    if (error) return serverError()
    return NextResponse.json({ customers: (data || []).map((c: any) => ({ id: Number(c.customer_id), name: String(c.customer_name ?? "") })) })
  }

  if (kind === "sites") {
    const customerId = parsePositiveId(url.searchParams.get("customerId") ?? "")
    if (customerId === null) return badRequest("Choose a customer.", "اختر العميل.")
    const { data, error } = await db.from("customer_sites").select("id, name, address, zone").eq("customer_id", customerId).order("name", { ascending: true })
    if (error) return serverError()
    return NextResponse.json({ sites: data || [] })
  }

  if (kind === "products") {
    const q = (url.searchParams.get("q") ?? "").replace(/[%_*,()"\\]/g, " ").trim()
    let query = db.from("products").select("product_id, product_name")
    if (q) query = query.ilike("product_name", `%${q}%`)
    const { data, error } = await query.limit(20).order("product_name", { ascending: true })
    if (error) return serverError()
    const rows = (data || []) as any[]
    try {
      const stock = await stockFor(db, rows.map((r) => Number(r.product_id)))
      return NextResponse.json({
        products: rows.map((r) => {
          const s = stock.get(Number(r.product_id))
          return { id: Number(r.product_id), name: String(r.product_name ?? ""), available: s?.available ?? 0, unitCost: s?.unitCost ?? 0 }
        }),
      })
    } catch {
      return serverError()
    }
  }

  if (kind === "employees") {
    // only the people who go out on jobs: the operations and shipping departments (HR spells them loosely)
    const deps = await db.from("departments").select("department_id, department_name")
    if (deps.error) return serverError()
    const fieldDeps = new Set(
      ((deps.data || []) as any[]).filter((d) => isFieldDepartment(d.department_name)).map((d) => Number(d.department_id)),
    )
    const { data, error } = await db.from("hr_employees").select("employee_id, full_name, employment_status, department_id").order("full_name", { ascending: true })
    if (error) return serverError()
    const people = ((data || []) as any[])
      .filter((e) => !isInactiveStatus(e.employment_status) && e.department_id != null && fieldDeps.has(Number(e.department_id)))
      .map((e) => ({ id: Number(e.employee_id), name: String(e.full_name ?? "") }))
    return NextResponse.json({ employees: people })
  }

  return badRequest("Unknown list.", "قائمة غير معروفة.")
}
