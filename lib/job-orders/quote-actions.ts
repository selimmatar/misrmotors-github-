// Job orders A2a: the customer's quotation for the parts a job needs. The document is a normal sales quotation
// (PDF, e-mail and editor reused) linked to the job by job_order_quotes; it never goes through "Approve quotations".
import type { Actor, Fail } from "./actions"
import { readOptional, isMissingTable } from "./a2-read"
import { logEvent } from "./events"
import { buildQuoteLines, stockFor, type PricingPart, type QuoteLineDraft } from "./pricing"
import { loadAvailability } from "../stock-hold"
import { sayStockMove } from "./stock-moves"
import { createSalesQuotation, quotationLineRows, quotationTotals, type NewQuotationItem } from "../sales-quotations/create"
import type { JobQuote, QuoteStatus } from "./types"

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })
const dbFail = (e: any): Fail => {
  if (e) console.error("job quotes: database error", e?.code ?? "", e?.message ?? e)
  if (isMissingTable(e)) return fail(503, "Job quotations are not set up yet.", "عروض أسعار أوامر الشغل غير مفعلة بعد.")
  return fail(500, "Could not save. Try again.", "تعذر الحفظ. حاول مرة أخرى.")
}

export const OPEN_QUOTE_STATUSES: QuoteStatus[] = ["draft", "sent", "other_price"]
const EDITABLE: QuoteStatus[] = ["draft", "other_price"]
const CLOSED_JOB = ["closed", "cancelled"]

export const JOB_QUOTE_LOCKED = {
  error: "This is a job order quotation; record the customer's answer from the job page.",
  errorAr: "هذا عرض سعر أمر شغل؛ سجّل رد العميل من صفحة الأمر",
}

/** Ids of every sales quotation that belongs to a job (empty before the A2a tables exist). */
export async function jobQuotationIds(db: any): Promise<Set<number>> {
  const rows = await readOptional<{ quotation_id: number }>(db.from("job_order_quotes").select("quotation_id"))
  return new Set(rows.map((r) => Number(r.quotation_id)))
}

/** Is this sales quotation a job quotation? */
export async function isJobQuotation(db: any, quotationId: number): Promise<boolean> {
  const rows = await readOptional(db.from("job_order_quotes").select("id").eq("quotation_id", quotationId))
  return rows.length > 0
}

/** The job's quote that is not answered for good yet (R1: at most one). */
export async function openJobQuote(db: any, jobId: number): Promise<JobQuote | null> {
  const rows = await readOptional<JobQuote>(db.from("job_order_quotes").select("*").eq("job_id", jobId).in("status", OPEN_QUOTE_STATUSES))
  return rows[0] ?? null
}

const toItems = (lines: QuoteLineDraft[]): NewQuotationItem[] =>
  lines.map((l) => ({
    item_type: l.kind === "stock" ? "inventory" : "outsourced",
    product_id: l.kind === "stock" ? l.productId : null,
    product_name: l.name,
    quantity: l.quantity,
    unit_price: l.unitPrice,
    unit_cost: l.unitCost,
  }))

const lineRows = (quoteId: number, lines: QuoteLineDraft[]) =>
  lines.map((l) => ({
    quote_id: quoteId,
    part_id: l.partId,
    kind: l.kind,
    product_id: l.productId,
    name: l.name,
    quantity: l.quantity,
    unit_cost: l.unitCost,
    unit_price: l.unitPrice,
  }))

type QuoteInput = { marginPct: number; labour: number; parts: PricingPart[] }

/** Prices the parts: stock cost always comes from the stock (never typed); parts must belong to the job. */
async function priceLines(db: any, jobId: number, input: QuoteInput): Promise<{ ok: true; lines: QuoteLineDraft[] } | Fail> {
  const parts = Array.isArray(input?.parts) ? input.parts : []
  const partIds = parts.map((p) => p?.partId).filter((x): x is number => x != null)
  if (partIds.length > 0) {
    const { data, error } = await db.from("job_order_parts").select("id").eq("job_id", jobId).in("id", partIds)
    if (error) return dbFail(error)
    const own = new Set((data || []).map((r: any) => Number(r.id)))
    if (partIds.some((id) => !own.has(Number(id)))) return fail(400, "A part does not belong to this job.", "قطعة لا تخص هذا الأمر.")
  }
  const stockIds = parts.filter((p) => p?.kind === "stock" && p.productId != null).map((p) => Number(p.productId))
  let stock: Awaited<ReturnType<typeof stockFor>>
  try {
    stock = await stockFor(db, stockIds)
  } catch (e) {
    return dbFail(e)
  }
  const priced: PricingPart[] = []
  for (const p of parts) {
    if (p?.kind === "stock" && p.productId != null) {
      const s = stock.get(Number(p.productId))
      if (!s) return fail(400, `${p.name} is not in stock; mark it to buy.`, `${p.name} غير موجودة في المخزن؛ اخترها «شراء».`)
      priced.push({ ...p, unitCost: s.unitCost })
    } else priced.push(p)
  }
  const built = buildQuoteLines({ marginPct: input?.marginPct, labour: input?.labour, parts: priced })
  if (!built.ok) return built
  return { ok: true, lines: built.lines }
}

async function loadJob(db: any, jobId: number): Promise<{ ok: true; job: any } | Fail> {
  const { data: job, error } = await db.from("job_orders").select("id, status, job_number, customer_id").eq("id", jobId).maybeSingle()
  if (error) return dbFail(error)
  if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
  if (CLOSED_JOB.includes(job.status)) return fail(409, "This job is closed.", "هذا الأمر مغلق.")
  return { ok: true, job }
}

/** Removes a half-made job quotation (the sales quotation, its lines and the link). */
async function undoMake(db: any, quotationId: number, quoteId: number | null) {
  try {
    if (quoteId !== null) {
      await db.from("job_order_quote_lines").delete().eq("quote_id", quoteId)
      await db.from("job_order_quotes").delete().eq("id", quoteId)
    }
    await db.from("sales_quotation_items").delete().eq("quotation_id", quotationId)
    await db.from("sales_quotations").delete().eq("id", quotationId)
  } catch (e) {
    console.error("job quotes: undo failed", e)
  }
}

export async function makeJobQuote(db: any, actor: Actor, jobId: number, input: QuoteInput): Promise<{ ok: true; quote: JobQuote } | Fail> {
  const j = await loadJob(db, jobId)
  if (!j.ok) return j
  let existing: JobQuote | null
  try {
    existing = await openJobQuote(db, jobId)
  } catch (e) {
    return dbFail(e)
  }
  if (existing) return fail(409, "This job already has an open quotation.", "يوجد عرض سعر مفتوح لهذا الأمر بالفعل.")
  const priced = await priceLines(db, jobId, input)
  if (!priced.ok) return priced
  const { data: customer } = await db.from("customers").select("customer_name").eq("customer_id", j.job.customer_id).maybeSingle()
  const created = await createSalesQuotation(db, {
    customerId: j.job.customer_id ?? null,
    customerName: String(customer?.customer_name ?? "").trim() || String(j.job.job_number),
    items: toItems(priced.lines),
    notes: `أمر شغل ${j.job.job_number}`,
    createdBy: actor.name || "job orders",
  })
  if (!created.ok) return created
  const { data: saved, error } = await db
    .from("job_order_quotes")
    .insert({ job_id: jobId, quotation_id: created.id, margin_pct: input.marginPct, labour: Number(input.labour) || 0, status: "draft", created_by: actor.id })
    .select("*")
    .single()
  if (error || !saved) {
    await undoMake(db, created.id, null)
    if (error?.code === "23505") return fail(409, "This job already has an open quotation.", "يوجد عرض سعر مفتوح لهذا الأمر بالفعل.")
    return dbFail(error)
  }
  const { error: lErr } = await db.from("job_order_quote_lines").insert(lineRows(saved.id, priced.lines))
  if (lErr) {
    await undoMake(db, created.id, saved.id)
    return dbFail(lErr)
  }
  await logEvent(db, { jobId, actor, action: "quote_made", details: { quotation_id: created.id, quotation_number: created.number, margin_pct: input.marginPct } })
  return { ok: true, quote: saved as JobQuote }
}

async function loadQuote(db: any, quoteId: number): Promise<{ ok: true; quote: JobQuote } | Fail> {
  const { data, error } = await db.from("job_order_quotes").select("*").eq("id", quoteId).maybeSingle()
  if (error) return dbFail(error)
  if (!data) return fail(404, "Quotation not found.", "عرض السعر غير موجود.")
  return { ok: true, quote: data as JobQuote }
}

/** Re-prices a draft (or an "other price") quote: new lines are written first, then the old ones removed. */
export async function editJobQuote(db: any, actor: Actor, quoteId: number, input: QuoteInput): Promise<{ ok: true; quote: JobQuote } | Fail> {
  const q = await loadQuote(db, quoteId)
  if (!q.ok) return q
  if (!EDITABLE.includes(q.quote.status)) return fail(409, "This quotation can no longer be changed.", "لا يمكن تعديل عرض السعر هذا الآن.")
  const j = await loadJob(db, q.quote.job_id)
  if (!j.ok) return j
  const priced = await priceLines(db, q.quote.job_id, input)
  if (!priced.ok) return priced
  const quotationId = Number(q.quote.quotation_id)
  const items = toItems(priced.lines)
  const [oldItems, oldLines] = await Promise.all([
    db.from("sales_quotation_items").select("id").eq("quotation_id", quotationId),
    db.from("job_order_quote_lines").select("id").eq("quote_id", quoteId),
  ])
  if (oldItems.error) return dbFail(oldItems.error)
  if (oldLines.error) return dbFail(oldLines.error)
  const { data: newItems, error: iErr } = await db.from("sales_quotation_items").insert(quotationLineRows(quotationId, items)).select("id")
  if (iErr) return dbFail(iErr)
  const { data: newLines, error: lErr } = await db.from("job_order_quote_lines").insert(lineRows(quoteId, priced.lines)).select("id")
  if (lErr) {
    await db.from("sales_quotation_items").delete().in("id", (newItems || []).map((r: any) => r.id))
    return dbFail(lErr)
  }
  // Guarded on the status just read, so a quote sent or answered meanwhile is not re-priced.
  const { data: updated, error: uErr } = await db
    .from("job_order_quotes")
    .update({ margin_pct: input.marginPct, labour: Number(input.labour) || 0 })
    .eq("id", quoteId)
    .eq("status", q.quote.status)
    .select("*")
  if (uErr || !updated || updated.length === 0) {
    await db.from("sales_quotation_items").delete().in("id", (newItems || []).map((r: any) => r.id))
    await db.from("job_order_quote_lines").delete().in("id", (newLines || []).map((r: any) => r.id))
    return uErr ? dbFail(uErr) : fail(409, "This quotation changed meanwhile. Open the job again.", "تغيّر عرض السعر في هذه الأثناء. افتح الأمر مرة أخرى.")
  }
  const totals = quotationTotals(items)
  const { error: hErr } = await db
    .from("sales_quotations")
    .update({ subtotal: totals.subtotal, tax: totals.tax, total: totals.total, net_total: totals.total, updated_at: new Date().toISOString() })
    .eq("id", quotationId)
  if (hErr) console.error("job quotes: quotation totals not updated", hErr.message || hErr)
  await db.from("sales_quotation_items").delete().in("id", (oldItems.data || []).map((r: any) => r.id))
  await db.from("job_order_quote_lines").delete().in("id", (oldLines.data || []).map((r: any) => r.id))
  await logEvent(db, { jobId: q.quote.job_id, actor, action: "quote_edited", details: { quotation_id: quotationId, margin_pct: input.marginPct } })
  return { ok: true, quote: updated[0] as JobQuote }
}

/** The manager sends the quotation: draft / other price → sent; the job waits for the customer. */
export async function sendJobQuote(db: any, actor: Actor, quoteId: number): Promise<{ ok: true; quote: JobQuote } | Fail> {
  const q = await loadQuote(db, quoteId)
  if (!q.ok) return q
  if (!EDITABLE.includes(q.quote.status)) return fail(409, "This quotation was already sent.", "تم إرسال عرض السعر بالفعل.")
  const j = await loadJob(db, q.quote.job_id)
  if (!j.ok) return j
  const at = new Date().toISOString()
  const { data: sent, error } = await db.from("job_order_quotes").update({ status: "sent", sent_at: at }).eq("id", quoteId).in("status", EDITABLE).select("*")
  if (error) return dbFail(error)
  if (!sent || sent.length === 0) return fail(409, "This quotation was already sent.", "تم إرسال عرض السعر بالفعل.")
  const { error: jErr } = await db.from("job_orders").update({ status: "waiting_customer", updated_at: at }).eq("id", q.quote.job_id).eq("status", j.job.status)
  if (jErr) console.error("job quotes: job status not moved", jErr.message || jErr)
  await logEvent(db, { jobId: q.quote.job_id, actor, action: "quote_sent", details: { quotation_id: q.quote.quotation_id } })
  return { ok: true, quote: sent[0] as JobQuote }
}

export type QuoteAnswer = "approved" | "refused" | "other_price"
const ANSWERS: QuoteAnswer[] = ["approved", "refused", "other_price"]
const JOB_STATUS_AFTER: Record<QuoteAnswer, string> = { approved: "getting_parts", refused: "quote_refused", other_price: "waiting_parts" }
export const MAX_ANSWER_NOTE = 500

/**
 * Records the customer's answer to a sent quote. The quote is claimed first (sent → answer), so a double click answers
 * once. Approved: each stock line is reserved for what is free (never more); the short rest and the bought parts are
 * returned as `toBuy`. Refused: the job stays open as quote_refused until the manager closes it with a reason.
 */
export async function answerJobQuote(
  db: any,
  actor: Actor,
  quoteId: number,
  answer: QuoteAnswer,
  note?: string | null,
): Promise<{ ok: true; quote: JobQuote; toBuy: { name: string; quantity: number }[] } | Fail> {
  if (!ANSWERS.includes(answer)) return fail(400, "Choose the customer's answer.", "اختر رد العميل.")
  const q = await loadQuote(db, quoteId)
  if (!q.ok) return q
  if (q.quote.status !== "sent") return fail(409, "This quotation is not waiting for an answer.", "عرض السعر هذا لا ينتظر رد العميل.")
  const j = await loadJob(db, q.quote.job_id)
  if (!j.ok) return j
  const { data: lines, error: lErr } = await db.from("job_order_quote_lines").select("*").eq("quote_id", quoteId).order("id", { ascending: true })
  if (lErr) return dbFail(lErr)
  const at = new Date().toISOString()
  const cleanNote = String(note ?? "").trim().slice(0, MAX_ANSWER_NOTE) || null
  const { data: claimed, error: cErr } = await db
    .from("job_order_quotes")
    .update({ status: answer, answered_at: at, answered_by: actor.id, answer_note: cleanNote })
    .eq("id", quoteId)
    .eq("status", "sent")
    .select("*")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return fail(409, "This quotation was already answered.", "تم تسجيل رد العميل على عرض السعر بالفعل.")
  const undoClaim = () => db.from("job_order_quotes").update({ status: "sent", answered_at: null, answered_by: null, answer_note: null }).eq("id", quoteId).eq("status", answer)

  const toBuy: { name: string; quantity: number }[] = []
  let reserved: { product_id: number; quantity: number }[] = []
  if (answer === "approved") {
    const all = (lines || []) as any[]
    const stockLines = all.filter((l) => l.kind === "stock" && l.product_id != null)
    let free: Map<number, number>
    try {
      const avail = await loadAvailability(db, stockLines.map((l) => Number(l.product_id)))
      free = new Map([...avail].map(([id, a]) => [id, a.available]))
    } catch (e) {
      await undoClaim()
      return dbFail(e)
    }
    const rows: any[] = []
    let madeRows: any[] = []
    for (const l of all) {
      if (l.kind === "labour") continue
      if (l.kind === "buy" || l.product_id == null) {
        toBuy.push({ name: String(l.name), quantity: Number(l.quantity) })
        continue
      }
      const want = Math.floor(Number(l.quantity))
      const left = free.get(Number(l.product_id)) || 0
      const take = Math.max(0, Math.min(want, left))
      free.set(Number(l.product_id), left - take)
      if (take > 0) rows.push({ job_id: q.quote.job_id, quote_line_id: l.id, product_id: Number(l.product_id), quantity: take, state: "reserved", changed_at: at, changed_by: actor.id })
      if (want - take > 0) toBuy.push({ name: String(l.name), quantity: want - take })
    }
    if (rows.length > 0) {
      const { data: made, error: rErr } = await db.from("job_order_reservations").insert(rows).select("id, quote_line_id, quantity")
      if (rErr) {
        await undoClaim()
        return dbFail(rErr)
      }
      madeRows = (made || []) as any[]
    }
    reserved = rows.map((r) => ({ product_id: r.product_id, quantity: r.quantity }))
    // The job may have been closed or cancelled while this answer was saved: its close released nothing yet, so the
    // new reservations would hold stock on a closed job for good. Take them back and leave the quote unanswered.
    const { data: now } = await db.from("job_orders").select("status").eq("id", q.quote.job_id).maybeSingle()
    if (now && (now.status === "closed" || now.status === "cancelled")) {
      if (rows.length > 0) await releaseJobReservations(db, actor, q.quote.job_id)
      await undoClaim()
      return fail(409, "This job was closed meanwhile.", "تم إغلاق هذا الأمر في هذه الأثناء.")
    }
    await sayInstalledTakes(db, actor, q.quote.job_id, all, madeRows)
  }
  if (answer === "refused") {
    const { error } = await db.from("sales_quotations").update({ status: "rejected", updated_at: at }).eq("id", q.quote.quotation_id)
    if (error) console.error("job quotes: quotation not marked rejected", error.message || error)
  }
  const { error: jErr } = await db.from("job_orders").update({ status: JOB_STATUS_AFTER[answer], updated_at: at }).eq("id", q.quote.job_id).eq("status", j.job.status)
  if (jErr) console.error("job quotes: job status not moved", jErr.message || jErr)
  await logEvent(db, { jobId: q.quote.job_id, actor, action: `quote_${answer}`, details: { quotation_id: q.quote.quotation_id, note: cleanNote, reserved, toBuy } })
  return { ok: true, quote: claimed[0] as JobQuote, toBuy }
}

/**
 * Parts the worker installed that went on the quote as stock lines: after the reservation, say the take («خدته») for
 * the reserved quantity so the manager's confirm in the stock-moves panel takes it out of stock. Never confirmed here.
 * A failure is logged and left to the manager (the reservation stands); it does not undo the customer's answer.
 */
async function sayInstalledTakes(db: any, actor: Actor, jobId: number, lines: any[], reservations: any[]) {
  const partIds = [...new Set(lines.filter((l) => l.kind === "stock" && l.part_id != null).map((l) => Number(l.part_id)))]
  if (partIds.length === 0 || reservations.length === 0) return
  const { data, error } = await db.from("job_order_parts").select("id, state").eq("job_id", jobId).in("id", partIds)
  if (error) return console.error("job quotes: could not read installed parts", error.message || error)
  const installed = new Set((data || []).filter((p: any) => p.state === "installed").map((p: any) => Number(p.id)))
  const partOfLine = new Map<number, number>(lines.filter((l) => l.part_id != null).map((l) => [Number(l.id), Number(l.part_id)]))
  for (const r of reservations) {
    const partId = partOfLine.get(Number(r.quote_line_id))
    if (partId === undefined || !installed.has(partId)) continue
    const said = await sayStockMove(db, actor, jobId, { reservationId: Number(r.id), kind: "take", quantity: Number(r.quantity) })
    if (!said.ok) {
      console.error("job quotes: take move not said for an installed part", said.error)
      const line = lines.find((l) => Number(l.id) === Number(r.quote_line_id))
      await logEvent(db, { jobId, actor, action: "installed_take_failed", details: { name: String(line?.name ?? ""), part_id: partId, reason: said.error } })
    }
  }
}

/** Stock reserved for the job goes back to free stock (close / cancel). Returns the released row ids, for undo. */
export async function releaseJobReservations(db: any, actor: Actor, jobId: number): Promise<{ ok: true; ids: number[] } | Fail> {
  const at = new Date().toISOString()
  const { data, error } = await db
    .from("job_order_reservations")
    .update({ state: "released", changed_at: at, changed_by: actor.id })
    .eq("job_id", jobId)
    .eq("state", "reserved")
    .select("id")
  if (error) {
    if (isMissingTable(error)) return { ok: true, ids: [] }
    return dbFail(error)
  }
  return { ok: true, ids: (data || []).map((r: any) => Number(r.id)) }
}

export async function unreleaseReservations(db: any, ids: number[]): Promise<void> {
  if (ids.length === 0) return
  const { error } = await db.from("job_order_reservations").update({ state: "reserved" }).in("id", ids).eq("state", "released")
  if (error) console.error("job quotes: reservations could not be put back", error.message || error)
}

/** Quotes sent to the customer more than `days` days ago with no answer yet (the "needs follow-up" list). */
export async function quotesWithoutAnswer(db: any, now: Date, days = 3): Promise<{ jobId: number; jobNumber: string; quoteId: number; sentAt: string }[]> {
  const sent = await readOptional<JobQuote>(db.from("job_order_quotes").select("id, job_id, sent_at, status").eq("status", "sent"))
  const cutoff = now.getTime() - days * 86_400_000
  const late = sent.filter((q) => q.sent_at && Date.parse(q.sent_at) < cutoff)
  if (late.length === 0) return []
  const { data: jobs, error } = await db.from("job_orders").select("id, job_number, status").in("id", [...new Set(late.map((q) => q.job_id))])
  if (error) throw new Error(`job attention: could not read quoted jobs: ${error.message || "database error"}`)
  const byId = new Map<number, any>((jobs || []).map((j: any) => [Number(j.id), j]))
  return late
    .filter((q) => !CLOSED_JOB.includes(byId.get(Number(q.job_id))?.status))
    .sort((a, b) => Date.parse(a.sent_at!) - Date.parse(b.sent_at!))
    .map((q) => ({ jobId: Number(q.job_id), jobNumber: String(byId.get(Number(q.job_id))?.job_number ?? ""), quoteId: Number(q.id), sentAt: String(q.sent_at) }))
}
