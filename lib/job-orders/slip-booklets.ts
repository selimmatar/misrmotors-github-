// Job-slip booklets per maintenance worker (owner, 2026-12-24): each worker gets booklets of 50 slips numbered with
// their English initials (AH-0001 – AH-0050, the next AH-0051 – AH-0100). The workers are read from HR each time
// (active, Operations department); the initials and every booklet given are kept in job_slip_booklets, so the next
// booklet carries on by itself and two workers never share initials. Printing uses the existing slip print.
import { parseSlipPrefix, slipNumber, DEFAULT_SLIP_PREFIX } from "./slip-print-html"
import type { Actor, Fail } from "./actions"

export const BOOKLET_SLIPS = 50
/** Letters workers can never take: MH is the shared booklet already printed; the rest start the system's own document
 *  numbers (office invoices, sales orders, permits, ...), so a slip number never looks like one of them. */
export const RESERVED_INITIALS: readonly string[] = [
  DEFAULT_SLIP_PREFIX, "MINV", "SO", "INV", "PO", "DP", "JOB", "PR", "AP", "QT", "GRN", "RET", "PUR", "CN", "TR",
]

export const bookletRange = (no: number) => ({ from: (no - 1) * BOOKLET_SLIPS + 1, to: no * BOOKLET_SLIPS })

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })

// The first English letter of an Arabic name, Egyptian style; a few common names start with another vowel.
const LETTER: Record<string, string> = {
  ا: "A", أ: "A", إ: "I", آ: "A", ع: "A", ء: "A", ئ: "A", ؤ: "A",
  ب: "B", ت: "T", ث: "S", ج: "G", ح: "H", خ: "K", د: "D", ذ: "Z", ر: "R", ز: "Z", س: "S", ش: "S", ص: "S",
  ض: "D", ط: "T", ظ: "Z", غ: "G", ف: "F", ق: "K", ك: "K", ل: "L", م: "M", ن: "N", ه: "H", ة: "H", و: "W", ي: "Y", ى: "Y",
}
const NAME_LETTER: Record<string, string> = {
  عمر: "O", عثمان: "O", أسامة: "O", اسامة: "O", عصام: "E", عماد: "E", عزت: "E", إيهاب: "E", ايهاب: "E", إيمان: "E", ايمان: "E",
}
const JOINS = new Set(["عبد", "ابو", "أبو"])

/** The names in a full name, with «عبد الرحمن» and «أبو بكر» kept as one name. */
function names(fullName: string): string[] {
  const parts = String(fullName ?? "").trim().split(/\s+/).filter(Boolean)
  const out: string[] = []
  for (let i = 0; i < parts.length; i++) {
    if (JOINS.has(parts[i]) && i + 1 < parts.length) {
      out.push(parts[i] + parts[i + 1])
      i++
    } else out.push(parts[i])
  }
  return out
}

function firstLetter(name: string): string {
  if (/^[A-Za-z]/.test(name)) return name[0].toUpperCase()
  if (NAME_LETTER[name]) return NAME_LETTER[name]
  const bare = name.length > 3 && name.startsWith("ال") ? name.slice(2) : name
  return LETTER[bare[0]] ?? ""
}

/** English initials from a name: the first letter of each of its first `letters` names (fewer when the name is shorter). */
export function suggestInitials(fullName: string, letters = 2): string {
  return names(fullName)
    .slice(0, letters)
    .map(firstLetter)
    .join("")
}

export type PlannedInitials = { initials: string; saved: boolean; clash: boolean }

/** Initials for each worker: the saved ones stay; otherwise two letters, three when two are taken; clash when both are. */
export function planInitials(workers: { employeeId: number; fullName: string }[], saved: Map<number, string>): Map<number, PlannedInitials> {
  const taken = new Set<string>([...RESERVED_INITIALS, ...saved.values()])
  const plan = new Map<number, PlannedInitials>()
  for (const w of workers) {
    const own = saved.get(w.employeeId)
    if (own) {
      plan.set(w.employeeId, { initials: own, saved: true, clash: false })
      continue
    }
    const two = suggestInitials(w.fullName, 2)
    const three = suggestInitials(w.fullName, 3)
    const pick = [two, three].find((x) => x && x.length >= Math.min(2, names(w.fullName).length) && !taken.has(x))
    if (pick) {
      taken.add(pick)
      plan.set(w.employeeId, { initials: pick, saved: false, clash: false })
    } else plan.set(w.employeeId, { initials: two, saved: false, clash: true })
  }
  return plan
}

export type BookletInfo = { no: number; from: number; to: number; firstNumber: string; lastNumber: string }
export type WorkerBooklets = PlannedInitials & {
  employeeId: number
  name: string
  booklets: (BookletInfo & { createdAt: string | null })[]
  used: number
  next: BookletInfo
}

const info = (no: number, initials: string): BookletInfo => {
  const { from, to } = bookletRange(no)
  return { no, from, to, firstNumber: slipNumber(from, initials), lastNumber: slipNumber(to, initials) }
}

const loadFailed = (where: string, error: unknown): Fail => {
  console.error(`[slip-booklets] ${where}:`, error)
  return fail(500, "Could not load the worker booklets. Try again.", "تعذر تحميل دفاتر الفنيين. حاول مرة أخرى.")
}

/** The active workers of the Operations department (the department name is matched without case or spaces). */
async function maintenanceWorkers(db: any): Promise<{ employeeId: number; fullName: string }[] | Fail> {
  const { data: depts, error: dErr } = await db.from("departments").select("department_id, department_name")
  if (dErr) return loadFailed("departments", dErr)
  const ids = (depts ?? []).filter((d: any) => String(d.department_name ?? "").trim().toLowerCase() === "operations").map((d: any) => d.department_id)
  if (ids.length === 0) return []
  const { data, error } = await db
    .from("hr_employees")
    .select("employee_id, full_name, department_id, employment_status")
    .in("department_id", ids)
    .eq("employment_status", "active")
  if (error) return loadFailed("employees", error)
  return (data ?? [])
    .map((e: any) => ({ employeeId: Number(e.employee_id), fullName: String(e.full_name ?? "") }))
    .sort((a: any, b: any) => a.fullName.localeCompare(b.fullName, "ar") || a.employeeId - b.employeeId)
}

/** The booklets given so far, by worker, oldest first. */
async function bookletsByWorker(db: any): Promise<Map<number, any[]> | Fail> {
  const { data, error } = await db.from("job_slip_booklets").select("employee_id, initials, booklet_no, created_at").order("booklet_no", { ascending: true })
  if (error) return loadFailed("booklets", error)
  const out = new Map<number, any[]>()
  for (const b of data ?? []) {
    const id = Number(b.employee_id)
    out.set(id, [...(out.get(id) ?? []), b])
  }
  return out
}

const isFail = (x: unknown): x is Fail => !!x && typeof x === "object" && (x as any).ok === false

export async function listWorkerBooklets(db: any): Promise<{ ok: true; workers: WorkerBooklets[] } | Fail> {
  const workers = await maintenanceWorkers(db)
  if (isFail(workers)) return workers
  const given = await bookletsByWorker(db)
  if (isFail(given)) return given
  const saved = new Map<number, string>()
  for (const [id, rows] of given) saved.set(id, String(rows[0].initials))
  const plan = planInitials(workers, saved)

  const out: WorkerBooklets[] = []
  for (const w of workers) {
    const p = plan.get(w.employeeId)!
    const rows = given.get(w.employeeId) ?? []
    let used = 0
    if (p.saved) {
      const { count, error } = await db.from("job_order_visits").select("id", { count: "exact", head: true }).like("slip_number", `${p.initials}-%`)
      if (error) return loadFailed("slips used", error)
      used = Number(count ?? 0)
    }
    const last = rows.reduce((m: number, r: any) => Math.max(m, Number(r.booklet_no)), 0)
    out.push({
      employeeId: w.employeeId,
      name: w.fullName,
      ...p,
      booklets: rows.map((r: any) => ({ ...info(Number(r.booklet_no), p.initials), createdAt: r.created_at ?? null })),
      used,
      next: info(last + 1, p.initials),
    })
  }
  return { ok: true, workers: out }
}

/** Gives the worker their next booklet: the letters are checked, kept once given, and never shared with another worker. */
export async function issueBooklet(
  db: any,
  actor: Actor,
  input: { employeeId?: unknown; initials?: unknown },
): Promise<{ ok: true; booklet: BookletInfo } | Fail> {
  const employeeId = Number(input?.employeeId)
  if (!Number.isInteger(employeeId) || employeeId <= 0) return fail(400, "Choose the worker.", "اختر الفني.")
  const initials = parseSlipPrefix(typeof input?.initials === "string" ? input.initials : "")
  if (!initials) return fail(400, "Initials must be 1 to 4 English letters.", "الحروف المختصرة من 1 إلى 4 حروف إنجليزية.")
  if (RESERVED_INITIALS.includes(initials))
    return fail(400, `${initials} is kept for the shared booklet. Choose other letters.`, `الحروف ${initials} محجوزة للدفتر المشترك. اختر حروفاً أخرى.`)

  const workers = await maintenanceWorkers(db)
  if (isFail(workers)) return workers
  if (!workers.some((w) => w.employeeId === employeeId))
    return fail(404, "This worker is not an active maintenance worker in HR.", "هذا الشخص ليس فني صيانة حالياً في شؤون العاملين.")

  const { data: rows, error } = await db.from("job_slip_booklets").select("employee_id, initials, booklet_no")
  if (error) return loadFailed("booklets", error)
  const own = (rows ?? []).filter((r: any) => Number(r.employee_id) === employeeId)
  if (own.length > 0 && own[0].initials !== initials)
    return fail(409, `This worker's slips already use ${own[0].initials}; their letters stay the same.`, `أوراق هذا الفني تستخدم ${own[0].initials} بالفعل؛ الحروف لا تتغير.`)
  if ((rows ?? []).some((r: any) => r.initials === initials && Number(r.employee_id) !== employeeId))
    return fail(409, `${initials} already belongs to another worker. Choose other letters.`, `الحروف ${initials} لفني آخر. اختر حروفاً أخرى.`)

  const no = own.reduce((m: number, r: any) => Math.max(m, Number(r.booklet_no)), 0) + 1
  const booklet = info(no, initials)
  const { error: insErr } = await db.from("job_slip_booklets").insert({
    employee_id: employeeId,
    initials,
    booklet_no: no,
    first_number: booklet.from,
    last_number: booklet.to,
    created_by: actor.id,
  })
  if (insErr) {
    if (insErr.code === "23505") return fail(409, "This booklet was just given. Refresh the page.", "تم إعطاء هذا الدفتر للتو. حدّث الصفحة.")
    console.error("[slip-booklets] insert:", insErr)
    return fail(500, "Could not save the booklet. Try again.", "تعذر حفظ الدفتر. حاول مرة أخرى.")
  }
  return { ok: true, booklet }
}
