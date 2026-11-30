// Job orders A2a: the customer's quotation for the parts a job needs. The document is a normal sales quotation
// (PDF, e-mail and editor reused) linked to the job by job_order_quotes; it never goes through "Approve quotations".
import type { Actor, Fail } from "./actions"
import { readOptional, isMissingTable } from "./a2-read"
import { logEvent } from "./events"
import { buildQuoteLines, stockFor, type PricingPart, type QuoteLineDraft } from "./pricing"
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
