// Who is paid how for a salary month: the bank sheet's lines and the people left off it (with their approved net),
// shared by the bank sheet (Excel) and the cash pay list. Reads HR › Compensation for accounts, HR for national IDs.
import { loadPayRecords, monthRows } from "./months"
import { bankSplit } from "./bank"

export async function loadPayout(db: any, month: string, now: Date) {
  const board = await monthRows(db, month, now)
  if (!board) return null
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
  return { board, details, ...bankSplit(board.rows, details) }
}
