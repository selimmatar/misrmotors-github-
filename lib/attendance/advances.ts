// Salary advances (سلف, owner 2026-12-23, addition 10): the CEO records an advance and its monthly installment; each
// salary draft takes the installment (the last one smaller) until it is paid back, never below a net of 0. Separate
// from the job-order cash advances. Never deleted: stopped with a reason, and what approved months took stays taken.
// Works without its table (SQL not applied yet): no advances, salaries as before.
import { cairoParts, periodOfDay, salaryPeriod, type PeriodEnds } from "./time"
import { loadPeriodEnds } from "./board"
import { MISSING_TABLE_CODES } from "./adms"

export const ADVANCE_ACTIONS = new Set(["advance_add", "advance_cancel"])

export interface Advance {
  id: number
  employeeId: number
  amount: number
  installment: number
  firstMonth: string
  givenOn: string
  note: string | null
  cancelledAt: string | null
  cancelReason: string | null
}

export interface AdvanceView extends Advance {
  name: string
  taken: number // by approved months, this one included
  thisMonth: number // this month's installment (approved or draft)
  left: number
  status: "active" | "paid" | "cancelled"
}

type Result = { ok: true; [k: string]: unknown } | { ok: false; status: number; error: string }
const fail = (status: number, error: string): Result => ({ ok: false, status, error })
const num = (v: unknown) => (Number.isFinite(Number(v)) ? Number(v) : 0)
const cents = (n: number) => Math.round(n * 100)
const MONTH = /^\d{4}-\d{2}$/
const DAY = /^\d{4}-\d{2}-\d{2}$/

const advanceOf = (r: any): Advance => ({
  id: Number(r.id),
  employeeId: Number(r.employee_id),
  amount: num(r.amount),
  installment: num(r.installment),
  firstMonth: String(r.first_month),
  givenOn: String(r.given_on ?? "").slice(0, 10),
  note: r.note ?? null,
  cancelledAt: r.cancelled_at ?? null,
  cancelReason: r.cancel_reason ?? null,
})

const missingTable = (e: any) => MISSING_TABLE_CODES.includes(String(e?.code ?? "")) || /does not exist|could not find the table/i.test(String(e?.message ?? ""))

/** The advances of these employees, oldest first; null when the table is not there yet. Any other error throws: a
 *  salary must never be approved without its installment because of a passing database error. */
async function loadAdvances(db: any, ids?: number[]): Promise<Advance[] | null> {
  if (ids && !ids.length) return []
  let q = db.from("attendance_advances").select("*")
  if (ids) q = q.in("employee_id", ids)
  const { data, error } = await q
  if (error) {
    if (missingTable(error)) return null
    throw new Error(`salary advances: ${error.message || error}`)
  }
  return ((data ?? []) as any[]).map(advanceOf).sort((a, b) => a.givenOn.localeCompare(b.givenOn) || a.id - b.id)
}

type Took = { employeeId: number; month: string; approved: boolean; byId: Map<number, number> }

/** What each advance took per stored month (frozen lines; a reopened month keeps its old lines until approved again). */
async function loadTaken(db: any, ids: number[]): Promise<Took[]> {
  if (!ids.length) return []
  const { data, error } = await db.from("attendance_months").select("employee_id, month, status, lines").in("employee_id", ids)
  if (error) throw new Error(error.message)
  return ((data ?? []) as any[]).map((r) => {
    const byId = new Map<number, number>()
    const line = ((r.lines?.lines ?? []) as any[]).find((l) => l?.key === "advance")
    for (const p of (line?.parts ?? []) as any[]) byId.set(Number(p.id), (byId.get(Number(p.id)) ?? 0) + num(p.amount))
    return { employeeId: Number(r.employee_id), month: String(r.month), approved: r.status === "approved", byId }
  })
}

const sumTaken = (all: Took[], skip?: string) => {
  const taken = all.filter((t) => t.approved)
  const out = new Map<number, number>()
  for (const t of taken) if (t.month !== skip) for (const [id, v] of t.byId) out.set(id, cents((out.get(id) ?? 0) + v) / 100)
  return out
}

/**
 * Pure: what each advance asks of `month`, given what other approved months already took. A stopped advance asks
 * nothing, except in a reopened month that had taken an installment before (`kept`): that month keeps taking it.
 */
export function advanceDue(
  advances: Pick<Advance, "id" | "amount" | "installment" | "firstMonth" | "cancelledAt">[],
  taken: Map<number, number>,
  month: string,
  kept: Map<number, number> = new Map(),
): { id: number; due: number }[] {
  const out: { id: number; due: number }[] = []
  for (const a of advances) {
    if (a.firstMonth > month) continue
    const left = cents(a.amount) - cents(taken.get(a.id) ?? 0)
    const due = Math.min(a.cancelledAt ? cents(kept.get(a.id) ?? 0) : cents(a.installment), left)
    if (due > 0) out.push({ id: a.id, due: due / 100 })
  }
  return out
}

/** For the salary drafts of `month`: each employee's installments due (empty when the table is not there). */
export async function loadAdvanceDue(db: any, ids: number[], month: string): Promise<Map<number, { id: number; due: number }[]>> {
  const out = new Map<number, { id: number; due: number }[]>()
  const advances = await loadAdvances(db, ids)
  if (!advances?.length) return out
  const owing = [...new Set(advances.map((a) => a.employeeId))]
  const stored = await loadTaken(db, owing)
  // every other approved month counts, earlier or later, so the total never passes the advance
  const taken = sumTaken(stored, month)
  // this month reopened: what it took before (a stopped advance keeps that)
  const kept = new Map<number, number>()
  for (const t of stored) if (t.month === month && !t.approved) for (const [id, v] of t.byId) kept.set(id, v)
  for (const id of owing) {
    const due = advanceDue(advances.filter((a) => a.employeeId === id), taken, month, kept)
    if (due.length) out.set(id, due)
  }
  return out
}

/**
 * The Salaries tab's advances list for `month`. `draftParts`: what this month's drafts take per advance (it can be
 * less than the installment when a salary is short). Null before the SQL is applied.
 */
export async function advancesView(db: any, month: string, draftParts?: Map<number, number>): Promise<AdvanceView[] | null> {
  const advances = await loadAdvances(db)
  if (!advances) return null
  if (!advances.length) return []
  const ids = [...new Set(advances.map((a) => a.employeeId))]
  const [taken, people] = await Promise.all([
    loadTaken(db, ids),
    db.from("hr_employees").select("employee_id, full_name").in("employee_id", ids),
  ])
  const names = new Map<number, string>(((people.data ?? []) as any[]).map((p) => [Number(p.employee_id), String(p.full_name ?? "")]))
  const all = sumTaken(taken)
  const approvedNow = taken.filter((t) => t.month === month && t.approved)
  const otherMonths = sumTaken(taken, month)
  return advances
    .map((a): AdvanceView => {
      const takenAll = all.get(a.id) ?? 0
      const left = cents(a.amount - takenAll) / 100
      const approvedHere = approvedNow.reduce((s, t) => s + (t.byId.get(a.id) ?? 0), 0)
      // not approved yet this month: what the draft would take (the draft may take less if the salary is short)
      const thisMonth = approvedNow.some((t) => t.employeeId === a.employeeId)
        ? approvedHere
        : (draftParts?.get(a.id) ?? advanceDue([a], otherMonths, month)[0]?.due ?? 0)
      return {
        ...a,
        name: names.get(a.employeeId) ?? `#${a.employeeId}`,
        taken: takenAll,
        thisMonth,
        left,
        status: a.cancelledAt ? "cancelled" : left <= 0 ? "paid" : "active",
      }
    })
    // open ones, any taking something this month, and the rest given in the 12 months before (then they drop off)
    .filter((v) => v.status === "active" || v.thisMonth > 0 || v.givenOn >= yearBefore(month))
    .sort((x, y) => Number(x.status !== "active") - Number(y.status !== "active") || x.givenOn.localeCompare(y.givenOn) || x.id - y.id)
}

/**
 * For the worker's monthly paper (spec 2026-12-27): what each employee still owes on their advances once `month`'s
 * installments are paid, as of that month. Approved months before it count, then `month`'s own installments
 * (`installments`: advance id → amount, from its draft or its frozen lines). Advances given after the month, or stopped
 * by its end, are left out. Null when the table is not there yet.
 */
export async function advanceOwedAfter(db: any, month: string, installments: Map<number, number>): Promise<Map<number, number> | null> {
  const period = salaryPeriod(month, await loadPeriodEnds(db))
  const advances = await loadAdvances(db)
  if (!advances || !period) return advances ? new Map() : null
  const taken = await loadTaken(db, [...new Set(advances.map((a) => a.employeeId))])
  const before = new Map<number, number>()
  for (const t of taken) if (t.approved && t.month < month) for (const [id, v] of t.byId) before.set(id, (before.get(id) ?? 0) + cents(v))
  const out = new Map<number, number>()
  for (const a of advances) {
    if (a.givenOn > period.to || (a.cancelledAt && String(a.cancelledAt).slice(0, 10) <= period.to)) continue
    const left = cents(a.amount) - (before.get(a.id) ?? 0) - cents(installments.get(a.id) ?? 0)
    if (left > 0) out.set(a.employeeId, (out.get(a.employeeId) ?? 0) + left)
  }
  for (const [k, v] of out) out.set(k, v / 100)
  return out
}

const yearBefore = (month: string) => salaryPeriod(nextMonth(month, -12))!.from

const nextMonth = (month: string, by: number) => {
  const [y, m] = month.split("-").map(Number)
  const i = y * 12 + (m - 1) + by
  return `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`
}

/** The CEO's advance actions; null when `body.action` is not one of them. */
export async function runAdvanceAction(db: any, body: any, actor: number | null, now: Date, ceo: boolean): Promise<Result | null> {
  const action = String(body?.action ?? "")
  if (!ADVANCE_ACTIONS.has(action)) return null
  if (!ceo) return fail(403, "ceo_only")
  const stamp = now.toISOString()

  if (action === "advance_add") {
    const employeeId = Number(body.employee_id)
    const amount = cents(Number(body.amount)) / 100
    const installment = cents(Number(body.installment)) / 100
    const firstMonth = String(body.first_month ?? "")
    const givenOn = String(body.given_on ?? cairoParts(now).day)
    if (!Number.isInteger(employeeId) || employeeId <= 0) return fail(400, "employee")
    if (!Number.isFinite(amount) || amount <= 0 || amount > 1_000_000) return fail(400, "amount")
    if (!Number.isFinite(installment) || installment <= 0 || installment > amount) return fail(400, "installment")
    if (!MONTH.test(firstMonth) || !salaryPeriod(firstMonth)) return fail(400, "month")
    const parsed = Date.parse(`${givenOn}T00:00:00Z`)
    if (!DAY.test(givenOn) || Number.isNaN(parsed) || new Date(parsed).toISOString().slice(0, 10) !== givenOn) return fail(400, "day")
    const { data: person } = await db.from("hr_employees").select("employee_id").eq("employee_id", employeeId).maybeSingle()
    if (!person) return fail(404, "employee")
    const { error } = await db.from("attendance_advances").insert({
      employee_id: employeeId,
      amount,
      installment,
      first_month: firstMonth,
      given_on: givenOn,
      note: String(body.note ?? "").trim().slice(0, 300) || null,
      created_by: actor,
      created_at: stamp,
    })
    return error ? fail(500, error.message) : { ok: true }
  }

  // advance_cancel: stops the installments still to come; what approved months took stays taken
  const id = Number(body.id)
  if (!Number.isInteger(id) || id <= 0) return fail(400, "advance")
  const reason = String(body.reason ?? "").trim().slice(0, 300)
  if (!reason) return fail(400, "reason")
  const { data, error } = await db
    .from("attendance_advances")
    .update({ cancelled_at: stamp, cancelled_by: actor, cancel_reason: reason })
    .eq("id", id)
    .is("cancelled_at", null)
    .select("id")
  if (error) return fail(500, error.message)
  return data?.length ? { ok: true } : fail(409, "not_open")
}

/** The salary months the CEO can pick as an advance's first month: this one and the next five. */
export function firstMonthChoices(now: Date, ends: PeriodEnds = {}): { month: string; from: string; to: string }[] {
  const here = periodOfDay(cairoParts(now).day, ends)
  return Array.from({ length: 6 }, (_, i) => nextMonth(here, i)).map((m) => ({ month: m, ...salaryPeriod(m, ends)! }))
}
