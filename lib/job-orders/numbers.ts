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
