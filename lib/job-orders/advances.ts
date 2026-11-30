// إذن صرف (job orders A2b): the accountant hands a worker cash for one or more of their open jobs, under a numbered
// slip ES-0001. The balance of an advance is worked out from the purchases paid from it and the payments made on it.
// No row is ever deleted here. Workers' pages never import this file (it carries amounts).
import { insertWithNumber } from "../doc-number"
import { logEvent } from "./events"
import { nextEsNumber } from "./numbers"
import type { Actor, Fail } from "./actions"
import type { Advance, AdvanceReason, AdvanceState } from "./types"

export const ADVANCE_REASONS: readonly AdvanceReason[] = ["parts", "transport", "other"]
const CLOSED_JOB = ["closed", "cancelled"]
const MAX_NOTE = 500

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })
const dbFail = (e: any): Fail => {
  if (e) console.error("job advances: database error", e?.code ?? "", e?.message ?? e)
  return fail(500, "Could not save. Try again.", "تعذر الحفظ. حاول مرة أخرى.")
}
const must = <T>(r: { data: T[] | null; error: any }, what: string): T[] => {
  if (r.error) throw new Error(`job advances: could not read ${what}: ${r.error.message || "database error"}`)
  return r.data || []
}
const cents = (n: unknown) => Math.round(Number(n) * 100)
const money = (c: number) => c / 100

export type MakeAdvanceInput = { workerId: number; jobIds: number[]; amount: number; reason: AdvanceReason; note?: string }

/** Is the worker on the job? An assignment on that job that they did not decline. */
const isOnJob = (a: { answer?: string | null }) => a.answer !== "declined"

export async function makeAdvance(db: any, actor: Actor, input: MakeAdvanceInput): Promise<{ ok: true; advance: Advance } | Fail> {
  const workerId = Number(input?.workerId)
  if (!Number.isInteger(workerId) || workerId <= 0) return fail(400, "Choose the worker.", "اختر العامل.")
  const raw = Array.isArray(input?.jobIds) ? input.jobIds.map(Number) : []
  if (raw.some((n) => !Number.isInteger(n) || n <= 0)) return fail(400, "Choose valid jobs.", "اختر أوامر شغل صحيحة.")
  const jobIds = [...new Set(raw)]
  if (jobIds.length === 0) return fail(400, "Choose at least one job.", "اختر أمر شغل واحدًا على الأقل.")
  const amount = Number(input?.amount)
  if (!Number.isFinite(amount) || !(cents(amount) > 0)) return fail(400, "Enter an amount above zero.", "أدخل مبلغًا أكبر من صفر.")
  if (!ADVANCE_REASONS.includes(input?.reason)) return fail(400, "Choose the reason: parts, transport or other.", "اختر سبب الصرف: قطع غيار أو مواصلات أو أخرى.")
  const note = String(input?.note ?? "").trim()
  if (note.length > MAX_NOTE) return fail(400, `The note can be at most ${MAX_NOTE} characters.`, `الملاحظة لا تتجاوز ${MAX_NOTE} حرفًا.`)
  // made_by is required: an advance always names the person who handed out the cash
  if (actor.id === null) return fail(403, "Sign in to make an advance.", "يجب تسجيل الدخول لعمل إذن صرف.")

  const { data: worker, error: wErr } = await db.from("hr_employees").select("employee_id").eq("employee_id", workerId).maybeSingle()
  if (wErr) return dbFail(wErr)
  if (!worker) return fail(404, "Worker not found.", "العامل غير موجود.")

  const { data: jobs, error: jErr } = await db.from("job_orders").select("id, job_number, status").in("id", jobIds)
  if (jErr) return dbFail(jErr)
  const byId = new Map<number, { job_number: string; status: string }>(((jobs || []) as any[]).map((j) => [Number(j.id), j]))
  for (const id of jobIds) {
    const job = byId.get(id)
    if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
    if (CLOSED_JOB.includes(job.status)) {
      return fail(409, `${job.job_number} is closed or cancelled: no advance can be made on it.`, `أمر الشغل ${job.job_number} مغلق أو ملغى: لا يمكن الصرف عليه.`)
    }
  }
  const { data: assigned, error: aErr } = await db.from("job_order_assignments").select("job_id, employee_id, answer").eq("employee_id", workerId).in("job_id", jobIds)
  if (aErr) return dbFail(aErr)
  const onJobs = new Set(((assigned || []) as any[]).filter(isOnJob).map((a) => Number(a.job_id)))
  for (const id of jobIds) {
    if (!onJobs.has(id)) {
      const n = byId.get(id)!.job_number
      return fail(409, `The worker is not assigned to ${n}.`, `العامل غير معيّن على أمر الشغل ${n}.`)
    }
  }

  let made: Awaited<ReturnType<typeof insertWithNumber<Advance>>>
  try {
    made = await insertWithNumber<Advance>(
      null,
      () => nextEsNumber(db),
      (es_number) =>
        db
          .from("job_order_advances")
          .insert({ es_number, worker_id: workerId, amount: money(cents(amount)), reason: input.reason, note: note || null, made_by: actor.id, state: "open" })
          .select("*")
          .single(),
    )
  } catch (e) {
    made = { ok: false, reason: "error", error: e }
  }
  if (!made.ok) return dbFail(made.reason === "error" ? made.error : null)
  const advance = made.data
  const { error: lErr } = await db.from("job_order_advance_jobs").insert(jobIds.map((job_id) => ({ advance_id: advance.id, job_id })))
  if (lErr) {
    // rows are never deleted: the advance stays, without its jobs, and the log says which one
    console.error(`job advances: ${advance.es_number} saved but its jobs were not linked`, lErr?.message ?? lErr)
    return dbFail(lErr)
  }
  for (const jobId of jobIds) {
    await logEvent(db, { jobId, actor, action: "advance_made", details: { es_number: advance.es_number, amount: Number(advance.amount) } })
  }
  return { ok: true, advance }
}

export type AdvanceBalance = { amount: number; spent: number; returned: number; companyPaid: number; left: number; owedToWorker: number }

/** The balances of several advances at once (each id gets an entry). A failed read throws. */
export async function advanceBalances(db: any, advances: { id: number; amount: number }[]): Promise<Map<number, AdvanceBalance>> {
  const ids = advances.map((a) => Number(a.id))
  const out = new Map<number, AdvanceBalance>()
  if (ids.length === 0) return out
  const purchases = must<any>(await db.from("job_order_purchases").select("id, advance_id, paid_by, state").in("advance_id", ids), "purchases")
  const counted = purchases.filter((p) => p.state === "confirmed" && p.paid_by === "advance")
  const lines = counted.length
    ? must<any>(await db.from("job_order_purchase_lines").select("purchase_id, quantity, unit_price").in("purchase_id", counted.map((p) => p.id)), "purchase lines")
    : []
  const payments = must<any>(await db.from("job_order_advance_payments").select("advance_id, kind, amount").in("advance_id", ids), "advance payments")
  const advanceOf = new Map<number, number>(counted.map((p) => [Number(p.id), Number(p.advance_id)]))
  const spent = new Map<number, number>()
  for (const l of lines) {
    const a = advanceOf.get(Number(l.purchase_id))
    if (a === undefined) continue
    spent.set(a, (spent.get(a) ?? 0) + Math.round(Number(l.quantity) * Number(l.unit_price) * 100))
  }
  const sum = (id: number, kind: string) => payments.filter((p) => Number(p.advance_id) === id && p.kind === kind).reduce((s, p) => s + cents(p.amount), 0)
  for (const a of advances) {
    const id = Number(a.id)
    const amount = cents(a.amount)
    const s = spent.get(id) ?? 0
    const returned = sum(id, "worker_returned")
    const companyPaid = sum(id, "company_paid")
    out.set(id, {
      amount: money(amount),
      spent: money(s),
      returned: money(returned),
      companyPaid: money(companyPaid),
      left: money(Math.max(0, amount - s - returned + companyPaid)),
      owedToWorker: money(Math.max(0, s - amount - companyPaid + returned)),
    })
  }
  return out
}

export async function advanceBalance(db: any, advanceId: number): Promise<AdvanceBalance> {
  const { data, error } = await db.from("job_order_advances").select("id, amount").eq("id", advanceId).maybeSingle()
  if (error) throw new Error(`job advances: could not read the advance: ${error.message || "database error"}`)
  if (!data) throw new Error(`job advances: advance ${advanceId} not found`)
  return (await advanceBalances(db, [data]))!.get(Number(data.id))!
}

export type AdvanceRow = Advance & { workerName: string; jobNumbers: string[]; jobIds: number[]; balance: AdvanceBalance }

async function describe(db: any, advances: Advance[]): Promise<AdvanceRow[]> {
  if (advances.length === 0) return []
  const ids = advances.map((a) => Number(a.id))
  const links = must<any>(await db.from("job_order_advance_jobs").select("advance_id, job_id").in("advance_id", ids), "advance jobs")
  const jobIds = [...new Set(links.map((l) => Number(l.job_id)))]
  const jobs = jobIds.length ? must<any>(await db.from("job_orders").select("id, job_number").in("id", jobIds), "jobs") : []
  const jobNumber = new Map<number, string>(jobs.map((j) => [Number(j.id), String(j.job_number ?? "")]))
  const workerIds = [...new Set(advances.map((a) => Number(a.worker_id)))]
  const people = must<any>(await db.from("hr_employees").select("employee_id, full_name").in("employee_id", workerIds), "workers")
  const name = new Map<number, string>(people.map((p) => [Number(p.employee_id), String(p.full_name ?? "")]))
  const balances = await advanceBalances(db, advances)
  return advances.map((a) => {
    const mine = links.filter((l) => Number(l.advance_id) === Number(a.id)).map((l) => Number(l.job_id)).sort((x, y) => x - y)
    return {
      ...a,
      workerName: name.get(Number(a.worker_id)) ?? "",
      jobIds: mine,
      jobNumbers: mine.map((id) => jobNumber.get(id) ?? ""),
      balance: balances.get(Number(a.id))!,
    }
  })
}

/** The advances, newest first, with the worker's name, the job numbers and the balance. A failed read throws. */
export async function listAdvances(db: any, opts: { state?: AdvanceState } = {}): Promise<AdvanceRow[]> {
  let q = db.from("job_order_advances").select("*")
  if (opts.state === "open" || opts.state === "settled") q = q.eq("state", opts.state)
  const rows = must<Advance>(await q.order("created_at", { ascending: false }).order("id", { ascending: false }), "advances")
  return describe(db, rows)
}

/** One advance with its worker, jobs and balance; null when there is no such advance. A failed read throws. */
export async function getAdvance(db: any, id: number): Promise<AdvanceRow | null> {
  const { data, error } = await db.from("job_order_advances").select("*").eq("id", id).maybeSingle()
  if (error) throw new Error(`job advances: could not read the advance: ${error.message || "database error"}`)
  if (!data) return null
  return (await describe(db, [data as Advance]))[0]
}

/** For the «إذن صرف» form: every worker who is on at least one open job, with those jobs. A failed read throws. */
export async function workersWithOpenJobs(db: any): Promise<{ id: number; name: string; jobs: { id: number; jobNumber: string; status: string }[] }[]> {
  const jobs = must<any>(await db.from("job_orders").select("id, job_number, status").not("status", "in", "(closed,cancelled)"), "open jobs").filter(
    (j) => !CLOSED_JOB.includes(j.status),
  )
  if (jobs.length === 0) return []
  const open = new Map<number, any>(jobs.map((j) => [Number(j.id), j]))
  const assigned = must<any>(await db.from("job_order_assignments").select("job_id, employee_id, answer").in("job_id", [...open.keys()]), "assignments").filter(isOnJob)
  const byWorker = new Map<number, Set<number>>()
  for (const a of assigned) {
    const w = Number(a.employee_id)
    if (!byWorker.has(w)) byWorker.set(w, new Set())
    byWorker.get(w)!.add(Number(a.job_id))
  }
  if (byWorker.size === 0) return []
  const people = must<any>(await db.from("hr_employees").select("employee_id, full_name").in("employee_id", [...byWorker.keys()]), "workers")
  const name = new Map<number, string>(people.map((p) => [Number(p.employee_id), String(p.full_name ?? "")]))
  return [...byWorker.entries()]
    .map(([id, set]) => ({
      id,
      name: name.get(id) ?? "",
      jobs: [...set].sort((x, y) => x - y).map((j) => ({ id: j, jobNumber: String(open.get(j).job_number ?? ""), status: String(open.get(j).status) })),
    }))
    .sort((a, b) => a.name.localeCompare(b.name))
}
