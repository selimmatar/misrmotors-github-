// The people who go out on jobs: active employees of the operations and shipping departments (HR spells them
// loosely). Used by the job screens' worker list and by the «إذن صرف» form. A failed read throws.
import { isInactiveStatus } from "../hr/employee-rules"

const FIELD_WORDS = ["operation", "shipping", "shipment", "تشغيل", "عمليات", "شحن"]
export const isFieldDepartment = (name: unknown) => {
  const n = String(name ?? "").trim().toLowerCase()
  return n !== "" && FIELD_WORDS.some((w) => n.includes(w))
}

export async function fieldWorkers(db: any): Promise<{ id: number; name: string }[]> {
  const deps = await db.from("departments").select("department_id, department_name")
  if (deps.error) throw new Error(`field workers: could not read departments: ${deps.error.message || "database error"}`)
  const fieldDeps = new Set(((deps.data || []) as any[]).filter((d) => isFieldDepartment(d.department_name)).map((d) => Number(d.department_id)))
  if (fieldDeps.size === 0) return []
  const { data, error } = await db.from("hr_employees").select("employee_id, full_name, employment_status, department_id").order("full_name", { ascending: true })
  if (error) throw new Error(`field workers: could not read employees: ${error.message || "database error"}`)
  return ((data || []) as any[])
    .filter((e) => !isInactiveStatus(e.employment_status) && e.department_id != null && fieldDeps.has(Number(e.department_id)))
    .map((e) => ({ id: Number(e.employee_id), name: String(e.full_name ?? "") }))
}
