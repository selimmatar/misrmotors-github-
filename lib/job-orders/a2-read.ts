// Phase A2 reads that must not break the live job orders area if the A2 tables are not there yet.
// A missing table (Postgres 42P01, PostgREST PGRST205) reads as no rows; any other error is thrown.
export const MISSING_TABLE_CODES = ["42P01", "PGRST205"]

export const isMissingTable = (error: any): boolean => MISSING_TABLE_CODES.includes(String(error?.code ?? ""))

export async function readOptional<T = any>(query: PromiseLike<{ data: any; error: any }>): Promise<T[]> {
  const { data, error } = await query
  if (error) {
    if (isMissingTable(error)) return []
    throw new Error(error.message || "read failed")
  }
  return (data || []) as T[]
}
