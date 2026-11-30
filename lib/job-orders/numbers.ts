// Job order numbers: JOB-<year>-<serial>, the serial restarting each year (at least 4 digits).
import { highestSerial } from "../doc-number"

export function jobNumber(year: number, serial: number): string {
  return `JOB-${year}-${String(serial).padStart(4, "0")}`
}

/** Highest existing serial for the year + 1. Numbers of other shapes or years are ignored. */
export async function nextJobNumber(db: any, year: number): Promise<string> {
  const { data, error } = await db.from("job_orders").select("job_number").like("job_number", `JOB-${year}-%`)
  if (error) throw new Error(error.message || "Could not read job numbers.")
  const numbers = ((data || []) as { job_number: string | null }[]).map((r) => r.job_number)
  return jobNumber(year, highestSerial(numbers, "JOB", year) + 1)
}

// إذن صرف numbers (job orders A2b): ES-0001, ES-0002, … one running series with no year, at least 4 digits.
export function esNumber(serial: number): string {
  return `ES-${String(serial).padStart(4, "0")}`
}

/**
 * Highest ES serial among the newest advances + 1. Numbers of any other shape are ignored. Only the newest rows are
 * read: a read is capped at 1000 rows, so reading the whole series would go stale after the 1000th advance.
 */
export async function nextEsNumber(db: any): Promise<string> {
  const { data, error } = await db
    .from("job_order_advances")
    .select("es_number")
    .like("es_number", "ES-%")
    .order("id", { ascending: false })
    .limit(50)
  if (error) throw new Error(error.message || "Could not read advance numbers.")
  let max = 0
  for (const r of (data || []) as { es_number: string | null }[]) {
    const m = /^ES-(\d{1,9})$/.exec(String(r.es_number ?? ""))
    if (m) max = Math.max(max, Number.parseInt(m[1], 10))
  }
  return esNumber(max + 1)
}

// Purchase record numbers (job orders A2b): PUR-<year>-<serial>, the serial restarting each year (at least 4 digits).
export function purNumber(year: number, serial: number): string {
  return `PUR-${year}-${String(serial).padStart(4, "0")}`
}

/**
 * Highest PUR serial of the year among the newest purchases + 1. Numbers of other shapes or years are ignored. Only the
 * newest rows are read: a read is capped at 1000 rows, so reading the whole year would go stale after the 1000th.
 */
export async function nextPurNumber(db: any, year: number): Promise<string> {
  const { data, error } = await db
    .from("job_order_purchases")
    .select("pur_number")
    .like("pur_number", `PUR-${year}-%`)
    .order("id", { ascending: false })
    .limit(50)
  if (error) throw new Error(error.message || "Could not read purchase numbers.")
  const numbers = ((data || []) as { pur_number: string | null }[]).map((r) => r.pur_number)
  return purNumber(year, highestSerial(numbers, "PUR", year) + 1)
}
