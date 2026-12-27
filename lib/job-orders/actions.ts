// Job order actions: open a job, assign 1-4 workers, record their answers, and the "needs attention" list.
// Every action answers { ok: true, ... } or { ok: false, error, errorAr, status } (the shape readApiError reads).
import { insertWithNumber } from "../doc-number"
import { nextJobNumber } from "./numbers"
import { canAssign, latestVisit, statusAfterVisit } from "./status"
import { MAX_REJECT_REASON } from "../maintenance-photos"
import { logEvent } from "./events"
import { readOptional } from "./a2-read"
import { fullSlipNumber, latin } from "./slip-read"
import { quotesWithoutAnswer, releaseJobReservations, unreleaseReservations } from "./quote-actions"
import { stockCountsToCheck, type CountToCheck } from "./stock-moves"
import { MAX_VISIT_WORKERS, ZONES, type Assignment, type JobOrder, type PartState, type SlipDraft, type SlipRead, type Visit, type VisitResult, type Zone } from "./types"

export type Actor = { id: number | null; name: string }
export type Fail = { ok: false; error: string; errorAr: string; status: number }

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })
/** The raw database error stays in the server log; the person gets a plain message (never Postgres text). */
const dbFail = (e: any): Fail => {
  if (e) console.error("job orders: database error", e?.code ?? "", e?.message ?? e)
  return fail(500, "Could not save. Try again.", "تعذر الحفظ. حاول مرة أخرى.")
}
/** needsAttention reads only: any failed query is an error, never an empty list ("nothing late"). */
const mustRead = <T>(r: { data: T[] | null; error: any }, what: string): T[] => {
  if (r.error) throw new Error(`job attention: could not read ${what}: ${r.error.message || "database error"}`)
  return r.data || []
}

const DEFAULT_REPEAT_DAYS = 30
const DAY_MS = 86_400_000
const UNASSIGNED_AFTER_MS = 60 * 60_000

/** Case and spacing never make two machine names differ. */
const normMachine = (m: string | null | undefined) => String(m ?? "").replace(/\s+/g, " ").trim().toLowerCase()

async function repeatDays(db: any): Promise<number> {
  const { data } = await db.from("company_settings").select("setting_value").eq("setting_key", "job_repeat_days").maybeSingle()
  const n = Number(String(data?.setting_value ?? "").trim())
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_REPEAT_DAYS
}

export type OpenJobInput = {
  customerId: number
  siteId?: number | null
  site?: { name: string; address?: string; zone?: Zone }
  machine?: string
  problem?: string
  salesOrderId?: number | null
}

export async function openJob(
  db: any,
  actor: Actor,
  input: OpenJobInput,
  opts: { now?: Date } = {},
): Promise<{ ok: true; job: JobOrder } | Fail> {
  const now = opts.now ?? new Date()
  const customerId = Number(input?.customerId)
  if (!Number.isInteger(customerId) || customerId <= 0) return fail(400, "Choose a customer.", "اختر العميل.")
  const { data: customer, error: cErr } = await db.from("customers").select("customer_id").eq("customer_id", customerId).maybeSingle()
  if (cErr) return dbFail(cErr)
  if (!customer) return fail(404, "Customer not found.", "العميل غير موجود.")

  let siteId: number | null = null
  let createdSiteId: number | null = null
  if (input.site) {
    const name = String(input.site.name ?? "").trim()
    if (!name) return fail(400, "The site needs a name.", "يجب إدخال اسم الموقع.")
    if (input.site.zone !== undefined && !ZONES.includes(input.site.zone)) return fail(400, "Choose a valid zone.", "اختر منطقة صحيحة.")
    const { data: site, error } = await db
      .from("customer_sites")
      .insert({ customer_id: customerId, name, address: input.site.address?.trim() || null, zone: input.site.zone ?? null })
      .select("id")
      .single()
    if (error || !site) return dbFail(error)
    siteId = createdSiteId = Number(site.id)
  } else if (input.siteId !== undefined && input.siteId !== null) {
    const { data: site, error } = await db.from("customer_sites").select("id, customer_id").eq("id", input.siteId).maybeSingle()
    if (error) return dbFail(error)
    if (!site || Number(site.customer_id) !== customerId) {
      return fail(400, "That site does not belong to this customer.", "هذا الموقع لا يخص هذا العميل.")
    }
    siteId = Number(site.id)
  }

  // Repeat: same customer + same machine, closed as fixed/closed within job_repeat_days.
  let repeatOf: number | null = null
  const machine = input.machine?.trim() || null
  if (machine) {
    const since = new Date(now.getTime() - (await repeatDays(db)) * DAY_MS).toISOString()
    const { data: earlier, error } = await db
      .from("job_orders")
      .select("id, machine, updated_at")
      .eq("customer_id", customerId)
      .in("status", ["fixed", "closed"])
      .gte("updated_at", since)
      .order("updated_at", { ascending: false })
    if (error) return dbFail(error)
    const hit = ((earlier || []) as { id: number; machine: string | null }[]).find((j) => normMachine(j.machine) === normMachine(machine))
    if (hit) repeatOf = Number(hit.id)
  }

  let made: Awaited<ReturnType<typeof insertWithNumber<JobOrder>>>
  try {
    made = await insertWithNumber<JobOrder>(
    null,
    () => nextJobNumber(db, now.getFullYear()),
    (job_number) =>
      db
        .from("job_orders")
        .insert({
          job_number,
          customer_id: customerId,
          site_id: siteId,
          machine,
          problem: input.problem?.trim() || null,
          status: "open",
          sales_order_id: input.salesOrderId ?? null,
          repeat_of: repeatOf,
          created_by: actor.id,
        })
        .select("*")
        .single(),
    )
  } catch (e) {
    made = { ok: false, reason: "error", error: e }
  }
  if (!made.ok) {
    if (createdSiteId !== null) await db.from("customer_sites").delete().eq("id", createdSiteId) // no orphan site
    return dbFail(made.reason === "error" ? made.error : null)
  }
  await logEvent(db, { jobId: made.data.id, actor, action: "opened", details: { job_number: made.number, repeat_of: repeatOf, site_id: siteId } })
  return { ok: true, job: made.data }
}

export async function assignWorkers(
  db: any,
  actor: Actor,
  jobId: number,
  input: { employeeIds: number[]; visitDate: string },
): Promise<{ ok: true; assignments: Assignment[] } | Fail> {
  const ids = Array.isArray(input?.employeeIds) ? input.employeeIds.map(Number) : []
  if (ids.length < 1 || ids.length > MAX_VISIT_WORKERS) {
    return fail(400, `Choose 1 to ${MAX_VISIT_WORKERS} workers.`, `اختر من 1 إلى ${MAX_VISIT_WORKERS} عمال.`)
  }
  if (ids.some((n) => !Number.isInteger(n) || n <= 0) || new Set(ids).size !== ids.length) {
    return fail(400, "Each worker can be chosen only once.", "لا يمكن اختيار العامل أكثر من مرة.")
  }
  const visitDate = String(input?.visitDate ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visitDate) || Number.isNaN(Date.parse(visitDate))) {
    return fail(400, "Enter the visit date.", "أدخل تاريخ الزيارة.")
  }

  const { data: job, error: jErr } = await db.from("job_orders").select("id, status").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
  if (!canAssign(job.status)) return fail(409, "Workers cannot be assigned to this job now.", "لا يمكن تعيين عمال لهذا الأمر الآن.")

  const { data: found, error: eErr } = await db.from("hr_employees").select("employee_id").in("employee_id", ids)
  if (eErr) return dbFail(eErr)
  if ((found || []).length !== ids.length) return fail(400, "One of the workers was not found.", "أحد العمال غير موجود.")

  const { data: rows, error } = await db
    .from("job_order_assignments")
    .insert(ids.map((employee_id) => ({ job_id: jobId, employee_id, visit_date: visitDate, answer: "pending", assigned_by: actor.id })))
    .select("*")
  if (error) {
    if (error.code === "23505") return fail(409, "A worker is already assigned to this job for that date.", "أحد العمال معيّن بالفعل لهذا الأمر في هذا التاريخ.")
    return dbFail(error)
  }
  if (job.status === "open") {
    const { error: sErr } = await db.from("job_orders").update({ status: "assigned", updated_at: new Date().toISOString() }).eq("id", jobId).eq("status", "open")
    if (sErr) return dbFail(sErr)
  }
  await logEvent(db, { jobId, actor, action: "assigned", details: { employee_ids: ids, visit_date: visitDate } })
  return { ok: true, assignments: (rows || []) as Assignment[] }
}

export async function answerAssignment(
  db: any,
  actor: Actor,
  assignmentId: number,
  answer: "accepted" | "declined",
  reason?: string,
): Promise<{ ok: true; assignment: Assignment } | Fail> {
  if (answer !== "accepted" && answer !== "declined") return fail(400, "Answer accepted or declined.", "الإجابة إما قبول أو رفض.")
  const why = String(reason ?? "").trim()
  if (answer === "declined" && !why) return fail(400, "Say why the job is declined.", "اذكر سبب الرفض.")
  const { data: existing, error: gErr } = await db.from("job_order_assignments").select("*").eq("id", assignmentId).maybeSingle()
  if (gErr) return dbFail(gErr)
  if (!existing) return fail(404, "Assignment not found.", "التعيين غير موجود.")
  const { data, error } = await db
    .from("job_order_assignments")
    .update({ answer, decline_reason: answer === "declined" ? why : null })
    .eq("id", assignmentId)
    .select("*")
    .single()
  if (error || !data) return dbFail(error)
  await logEvent(db, { jobId: existing.job_id, actor, action: answer, details: { employee_id: existing.employee_id, ...(why && answer === "declined" ? { reason: why } : {}) } })
  return { ok: true, assignment: data as Assignment }
}

/** Open jobs nobody was assigned to within the hour, slips waiting to be checked, declined assignments, quotes with no
 * answer, and parts confirmed «مش موجود» whose stock count is not checked yet. */
export async function needsAttention(
  db: any,
  now: Date,
): Promise<{
  unassigned: JobOrder[]
  slipsToCheck: number
  declined: Assignment[]
  quotesNoAnswer: { jobId: number; jobNumber: string; quoteId: number; sentAt: string }[]
  stockCountToCheck: CountToCheck[]
}> {
  const cutoff = now.getTime() - UNASSIGNED_AFTER_MS
  const open = mustRead<JobOrder>(await db.from("job_orders").select("*").eq("status", "open").order("created_at", { ascending: true }), "open jobs")
  const unassigned = open.filter((j) => Date.parse(j.created_at) < cutoff)
  const slips = mustRead<{ id: number }>(await db.from("job_order_slip_drafts").select("id").eq("status", "to_check"), "slips")
  const declinedList = mustRead<Assignment>(
    await db.from("job_order_assignments").select("*").eq("answer", "declined").order("created_at", { ascending: false }),
    "declined assignments",
  )
  // A decline stops counting once the job was given to someone else later (a later pending or accepted assignment on
  // the same job) or the job is closed or cancelled (owner, 2026-11-30).
  let declined = declinedList
  const jobIds = [...new Set(declinedList.map((d) => d.job_id).filter((x) => x != null))]
  if (jobIds.length > 0) {
    const jobs = mustRead<{ id: number; status: string }>(await db.from("job_orders").select("id, status").in("id", jobIds), "declined jobs")
    const all = mustRead<Assignment>(await db.from("job_order_assignments").select("*").in("job_id", jobIds), "assignments")
    const status = new Map<number, string>(jobs.map((j) => [Number(j.id), j.status]))
    const others = all.filter((a) => a.answer !== "declined")
    const later = (a: Assignment, d: Assignment) => {
      const ta = Date.parse(a.created_at ?? ""), td = Date.parse(d.created_at ?? "")
      if (Number.isFinite(ta) && Number.isFinite(td) && ta !== td) return ta > td
      return Number(a.id) > Number(d.id)
    }
    declined = declinedList.filter((d) => {
      const st = status.get(Number(d.job_id))
      if (st === "closed" || st === "cancelled") return false
      return !others.some((a) => Number(a.job_id) === Number(d.job_id) && later(a, d))
    })
  }
  // a quotation sent to the customer more than 3 days ago with no answer (job orders A2a)
  const quotesNoAnswer = await quotesWithoutAnswer(db, now)
  // a part confirmed «مش موجود»: «راجع عدّ المخزن» until the manager checked the count (job orders A2b)
  const stockCountToCheck = await stockCountsToCheck(db)
  return { unassigned, slipsToCheck: slips.length, declined, quotesNoAnswer, stockCountToCheck }
}

/** The worker's slip photo is stored as a draft to check; the reading happens in the background (readSlipDraft). */
export async function receiveSlipPhoto(
  db: any,
  link: { id: number },
  photo: { path: string; type: string },
): Promise<{ ok: true; draftId: number } | Fail> {
  const { data, error } = await db
    .from("job_order_slip_drafts")
    .insert({ link_id: link.id, photo_path: photo.path, photo_type: photo.type, read_status: "pending", status: "to_check" })
    .select("id")
    .single()
  if (error || !data) return dbFail(error)
  return { ok: true, draftId: Number(data.id) }
}

export type ConfirmVisitInput = {
  jobId: number
  slipNumber: string
  /** «متابعة لتقرير رقم»: the earlier slip this visit follows up; empty when it is a first visit. */
  followsSlipNumber?: string | null
  visitDate: string
  arrived: string | null
  finished: string | null
  zone: Zone | null
  found: string
  workDone: string
  /** Prefilled from the reading by the screen; only what the manager confirms is stored. */
  customerSignedName: string | null
  result: VisitResult
  workerIds: number[]
  parts: { name: string; quantity: number; state: PartState }[]
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/
const blank = (v: unknown) => String(v ?? "").trim() || null
const OPEN_FOR_VISIT = ["open", "assigned", "visited", "waiting_parts", "waiting_customer", "getting_parts", "quote_refused", "fixed"]

/** Puts a claimed draft back to "to check" and removes whatever a half-finished confirm wrote. */
async function undoConfirm(db: any, draftId: number, visitId: number | null): Promise<void> {
  try {
    if (visitId !== null) {
      await db.from("job_order_parts").delete().eq("visit_id", visitId)
      await db.from("job_order_visit_workers").delete().eq("visit_id", visitId)
      await db.from("job_order_visits").delete().eq("id", visitId)
    }
    const { error } = await db.from("job_order_slip_drafts").update({ status: "to_check", job_id: null }).eq("id", draftId).eq("status", "confirmed")
    if (error) console.error(`job slip draft ${draftId}: could not undo the claim`, error.message)
  } catch (e) {
    console.error(`job slip draft ${draftId}: could not undo the claim`, e)
  }
}

/** The manager's check: the slip as confirmed becomes a visit. The read job number is only a suggestion (D3). */
export async function confirmVisit(
  db: any,
  actor: Actor,
  draftId: number,
  input: ConfirmVisitInput,
): Promise<{ ok: true; visit: Visit } | Fail> {
  const jobId = Number(input?.jobId)
  if (!Number.isInteger(jobId) || jobId <= 0) return fail(400, "Choose the job this slip belongs to.", "اختر أمر الشغل الخاص بهذه الورقة.")
  // Arabic digits (٠-٩) typed by the manager become Latin digits before the unique check and the save.
  const slipNumber = latin(String(input.slipNumber ?? "")).replace(/\s+/g, "").toUpperCase()
  if (!slipNumber || slipNumber.length > 50) return fail(400, "Enter the slip number.", "أدخل رقم الورقة.")
  // the length is checked on what was typed (no silent cut), then a bare "4" takes this slip's letters (B-0004)
  const followsTyped = latin(String(input.followsSlipNumber ?? "")).replace(/\s+/g, "")
  const followsSlipNumber = fullSlipNumber(followsTyped, slipNumber)
  if (followsTyped.length > 50) return fail(400, "The follow-up slip number is too long.", "رقم الورقة في «متابعة لتقرير رقم» طويل جدًا.")
  if (followsSlipNumber === slipNumber) return fail(400, "A slip cannot follow up itself.", "لا يمكن أن تكون الورقة متابعة لنفسها.")
  const visitDate = String(input.visitDate ?? "")
  if (!/^\d{4}-\d{2}-\d{2}$/.test(visitDate) || Number.isNaN(Date.parse(visitDate))) return fail(400, "Enter the visit date.", "أدخل تاريخ الزيارة.")
  const times = [input.arrived ?? null, input.finished ?? null]
  if (times.some((t) => t !== null && !TIME.test(String(t)))) return fail(400, "Times must look like 09:30.", "الوقت يجب أن يكون بالشكل 09:30.")
  if (input.zone !== null && input.zone !== undefined && !ZONES.includes(input.zone)) return fail(400, "Choose a valid zone.", "اختر منطقة صحيحة.")
  if (!["fixed", "needs_parts", "another_visit"].includes(input.result)) return fail(400, "Choose the result of the visit.", "اختر نتيجة الزيارة.")
  const workerIds = Array.isArray(input.workerIds) ? input.workerIds.map(Number) : []
  if (workerIds.length < 1 || workerIds.length > MAX_VISIT_WORKERS) {
    return fail(400, `Choose 1 to ${MAX_VISIT_WORKERS} workers.`, `اختر من 1 إلى ${MAX_VISIT_WORKERS} عمال.`)
  }
  if (workerIds.some((n) => !Number.isInteger(n) || n <= 0) || new Set(workerIds).size !== workerIds.length) {
    return fail(400, "Each worker can be chosen only once.", "لا يمكن اختيار العامل أكثر من مرة.")
  }
  const parts: { name: string; quantity: number; state: PartState }[] = []
  for (const p of Array.isArray(input.parts) ? input.parts : []) {
    const name = String(p?.name ?? "").trim().slice(0, 200)
    const quantity = Number(p?.quantity)
    if (!name || !Number.isFinite(quantity) || quantity <= 0 || (p.state !== "needed" && p.state !== "installed")) {
      return fail(400, "Each part needs a name, a quantity and a state.", "كل قطعة تحتاج اسمًا وكمية وحالة.")
    }
    parts.push({ name, quantity, state: p.state })
  }

  const { data: draft, error: dErr } = await db.from("job_order_slip_drafts").select("*").eq("id", draftId).maybeSingle()
  if (dErr) return dbFail(dErr)
  if (!draft) return fail(404, "Slip not found.", "الورقة غير موجودة.")
  if (draft.status !== "to_check") return fail(409, "This slip was already checked.", "تمت مراجعة هذه الورقة بالفعل.")

  const { data: job, error: jErr } = await db.from("job_orders").select("id, job_number, status, site_id").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job) return fail(400, "That job was not found.", "أمر الشغل غير موجود.")
  if (job.status === "closed" || job.status === "cancelled") return fail(409, "This job is closed.", "هذا الأمر مغلق.")

  const { data: found, error: eErr } = await db.from("hr_employees").select("employee_id").in("employee_id", workerIds)
  if (eErr) return dbFail(eErr)
  if ((found || []).length !== workerIds.length) return fail(400, "One of the workers was not found.", "أحد العمال غير موجود.")

  // Claim first: only one request can move the draft from "to check" to "confirmed".
  const { data: claimed, error: cErr } = await db
    .from("job_order_slip_drafts")
    .update({ status: "confirmed", job_id: jobId })
    .eq("id", draftId)
    .eq("status", "to_check")
    .select("id")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return fail(409, "This slip was already checked.", "تمت مراجعة هذه الورقة بالفعل.")

  const { data: visit, error: vErr } = await db
    .from("job_order_visits")
    .insert({
      job_id: jobId,
      draft_id: draftId,
      slip_number: slipNumber,
      follows_slip_number: followsSlipNumber,
      visit_date: visitDate,
      arrived_at: input.arrived ?? null,
      finished_at: input.finished ?? null,
      zone: input.zone ?? null,
      found: blank(input.found),
      work_done: blank(input.workDone),
      result: input.result,
      customer_signed_name: blank(input.customerSignedName),
      confirmed_by: actor.id,
    })
    .select("*")
    .single()
  if (vErr || !visit) {
    await undoConfirm(db, draftId, null)
    if (vErr?.code === "23505") {
      const { data: other } = await db.from("job_order_visits").select("job_id").eq("slip_number", slipNumber).maybeSingle()
      let jobNumber = ""
      if (other) {
        const { data: oj } = await db.from("job_orders").select("job_number").eq("id", other.job_id).maybeSingle()
        jobNumber = oj?.job_number ?? ""
      }
      return fail(409, `Slip number already on ${jobNumber || "another job"}.`, `رقم الورقة مسجل بالفعل على ${jobNumber || "أمر آخر"}.`)
    }
    return dbFail(vErr)
  }
  const visitId = Number(visit.id)

  const { error: wErr } = await db.from("job_order_visit_workers").insert(workerIds.map((employee_id) => ({ visit_id: visitId, employee_id })))
  if (wErr) {
    await undoConfirm(db, draftId, visitId)
    return dbFail(wErr)
  }
  if (parts.length > 0) {
    const { error: pErr } = await db.from("job_order_parts").insert(parts.map((p) => ({ job_id: jobId, visit_id: visitId, ...p })))
    if (pErr) {
      await undoConfirm(db, draftId, visitId)
      return dbFail(pErr)
    }
  }

  // The status follows the latest visit by visit date (then arrival time, then visit id), not the order in which
  // slips are confirmed (owner, 2026-11-30): a Monday slip confirmed after Tuesday's "fixed" leaves the job fixed.
  const { data: visits, error: lErr } = await db.from("job_order_visits").select("id, visit_date, arrived_at, result").eq("job_id", jobId)
  if (lErr) {
    await undoConfirm(db, draftId, visitId)
    return dbFail(lErr)
  }
  const latest = latestVisit((visits || []) as Pick<Visit, "id" | "visit_date" | "arrived_at" | "result">[]) ?? visit
  const newStatus = statusAfterVisit(job.status, latest.result)
  // A closed or cancelled job never moves: the update only matches a job that is still open for visits.
  const { data: moved, error: sErr } = await db
    .from("job_orders")
    .update({ status: newStatus, updated_at: new Date().toISOString() })
    .eq("id", jobId)
    .in("status", OPEN_FOR_VISIT)
    .select("id")
  if (sErr || !moved || moved.length === 0) {
    await undoConfirm(db, draftId, visitId)
    return sErr ? dbFail(sErr) : fail(409, "This job is closed.", "هذا الأمر مغلق.")
  }

  // The site remembers its zone the first time a slip names one.
  if (input.zone && job.site_id) {
    const { error: zErr } = await db.from("customer_sites").update({ zone: input.zone }).eq("id", job.site_id).is("zone", null)
    if (zErr) console.error(`job ${jobId}: could not remember the site zone`, zErr.message)
  }

  const read = (draft.read_data ?? null) as SlipRead | null
  const changed: string[] = []
  if (read) {
    const norm = (v: unknown) => String(v ?? "").trim() || null
    const pairs: [string, unknown, unknown][] = [
      ["slipNumber", read.slip_number, slipNumber],
      ["followsSlipNumber", read.follows_slip_number, followsSlipNumber],
      ["visitDate", /^\d{4}-\d{2}-\d{2}$/.test(String(read.visit_date ?? "")) ? read.visit_date : visitDate, visitDate],
      ["arrived", read.arrived_at, input.arrived],
      ["finished", read.finished_at, input.finished],
      ["zone", read.zone, input.zone],
      ["found", read.found, input.found],
      ["workDone", read.work_done, input.workDone],
      ["customerSignedName", read.customer_signed_name, input.customerSignedName],
      ["result", read.result, input.result],
    ]
    for (const [name, was, now] of pairs) if (norm(was) !== norm(now)) changed.push(name)
  }
  await logEvent(db, {
    jobId,
    actor,
    action: "visit_confirmed",
    details: { visit_id: visitId, draft_id: draftId, slip_number: slipNumber, follows_slip_number: followsSlipNumber, result: input.result, status: newStatus, worker_ids: workerIds, read, changed },
  })
  return { ok: true, visit: visit as Visit }
}

/** The manager sends a slip back as unusable; nothing on it counts. */
export async function rejectSlip(db: any, actor: Actor, draftId: number, reason: string): Promise<{ ok: true; draft: SlipDraft } | Fail> {
  const why = String(reason ?? "").trim().slice(0, MAX_REJECT_REASON)
  if (!why) return fail(400, "Say why the slip is rejected.", "اذكر سبب رفض الورقة.")
  const { data, error } = await db
    .from("job_order_slip_drafts")
    .update({ status: "rejected", reject_reason: why, rejected_by: actor.id, rejected_at: new Date().toISOString() })
    .eq("id", draftId)
    .eq("status", "to_check")
    .select("*")
  if (error) return dbFail(error)
  if (!data || data.length === 0) {
    const { data: exists } = await db.from("job_order_slip_drafts").select("id").eq("id", draftId).maybeSingle()
    return exists ? fail(409, "This slip was already checked.", "تمت مراجعة هذه الورقة بالفعل.") : fail(404, "Slip not found.", "الورقة غير موجودة.")
  }
  return { ok: true, draft: data[0] as SlipDraft }
}


const MAX_CLOSE_REASON = 500

/**
 * A job cannot be closed or cancelled while an open advance (إذن صرف) covers it, or a purchase or a stock move on it is
 * still «to check».
 * Runs before anything is released. A missing A2b table reads as nothing open (the money screens are not live yet).
 */
async function openMoneyOnJob(db: any, jobId: number): Promise<Fail | null> {
  try {
    const links = await readOptional<{ advance_id: number }>(db.from("job_order_advance_jobs").select("advance_id").eq("job_id", jobId))
    const ids = [...new Set(links.map((l) => Number(l.advance_id)))]
    if (ids.length > 0) {
      const open = (await readOptional<{ id: number; es_number: string }>(db.from("job_order_advances").select("id, es_number").in("id", ids).eq("state", "open")))
        .sort((a, b) => Number(a.id) - Number(b.id))
        .map((a) => String(a.es_number))
      if (open.length > 0) {
        const list = open.join("، ")
        return fail(409, `The job cannot be closed while an advance is open: ${open.join(", ")}`, `لا يمكن إغلاق الأمر وعليه إذن صرف مفتوح: ${list}`)
      }
    }
    const toCheck = await readOptional<{ id: number }>(db.from("job_order_purchases").select("id").eq("job_id", jobId).eq("state", "to_check"))
    if (toCheck.length > 0) return fail(409, "Check the job's purchases first.", "راجع مشتريات الأمر أولاً")
    // «من جيبه»: the company still owes a worker for a purchase on this job
    const owed = (await readOptional<{ id: number; pur_number: string; repaid_at: string | null }>(
      db.from("job_order_purchases").select("*").eq("job_id", jobId).eq("paid_by", "worker").eq("state", "confirmed"),
    )).filter((p) => !p.repaid_at).map((p) => String(p.pur_number))
    if (owed.length > 0) {
      return fail(409, `The worker must be paid back first: ${owed.join(", ")}`, `لازم الفني ياخد فلوسه الأول (مستحق للفنيين): ${owed.join("، ")}`)
    }
    // a take, return or missing move still «to check» needs its reservation: releasing it would strand the move
    const moves = await readOptional<{ id: number }>(db.from("job_order_stock_moves").select("id").eq("job_id", jobId).eq("state", "to_check"))
    if (moves.length > 0) return fail(409, "Check the job's pending stock moves first.", "راجع حركات المخزن المعلقة على الأمر أولاً")
  } catch (e) {
    return dbFail(e)
  }
  return null
}

/**
 * Close or cancel a job (owner, 2026-11-30): the maintenance manager, CEO or admin, with a reason. Any job that is not
 * already closed or cancelled may be closed or cancelled. Records who, when and why, and logs the event.
 */
export async function closeJob(
  db: any,
  actor: Actor,
  jobId: number,
  input: { to: "closed" | "cancelled"; reason: string },
): Promise<{ ok: true; job: JobOrder } | Fail> {
  const to = input?.to
  if (to !== "closed" && to !== "cancelled") return fail(400, "Choose close or cancel.", "اختر الإغلاق أو الإلغاء.")
  const reason = String(input?.reason ?? "").trim().slice(0, MAX_CLOSE_REASON)
  if (!reason) {
    return to === "closed"
      ? fail(400, "Say why the job is closed.", "اذكر سبب إغلاق أمر الشغل.")
      : fail(400, "Say why the job is cancelled.", "اذكر سبب إلغاء أمر الشغل.")
  }
  const { data: job, error: jErr } = await db.from("job_orders").select("id, status").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
  if (job.status === "closed" || job.status === "cancelled") return fail(409, "This job is already closed.", "هذا الأمر مغلق بالفعل.")
  // Cash and purchases first: nothing is released while an advance or a purchase on the job is still open.
  const money = await openMoneyOnJob(db, jobId)
  if (money) return money
  const at = new Date().toISOString()
  // Stock reserved for the job is freed first; if the close then fails it is put back (job orders A2a, R7).
  const released = await releaseJobReservations(db, actor, jobId)
  if (!released.ok) return released
  // Guarded on the status just read, so a job closed or changed meanwhile is not overwritten.
  const { data: saved, error } = await db
    .from("job_orders")
    .update({ status: to, closed_by: actor.id, closed_at: at, close_reason: reason, updated_at: at })
    .eq("id", jobId)
    .eq("status", job.status)
    .select("*")
  if (error || !saved || saved.length === 0) await unreleaseReservations(db, released.ids)
  if (error) return dbFail(error)
  if (!saved || saved.length === 0) return fail(409, "This job changed meanwhile. Open it again.", "تغيّر هذا الأمر في هذه الأثناء. افتحه مرة أخرى.")
  await logEvent(db, { jobId, actor, action: to, details: { from: job.status, reason, ...(released.ids.length > 0 ? { released_reservations: released.ids.length } : {}) } })
  return { ok: true, job: saved[0] as JobOrder }
}
