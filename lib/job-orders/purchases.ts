// Purchase records (job orders A2b): what a worker bought for one job, numbered PUR-<year>-0001, with the shop
// receipt. Each record starts «to check»; the maintenance manager confirms it, or corrects it (a new record replaces
// the old one, which is kept and marked «corrected» so it never counts twice). No row is ever deleted here.
// Workers' pages never import this file (it carries prices).
import { insertWithNumber } from "../doc-number"
import { addToRow, takeFromRow } from "../dp-stock"
import { logEvent } from "./events"
import { nextPurNumber } from "./numbers"
import type { Actor, Fail } from "./actions"
import type { Purchase, PurchaseLine, PurchaseLineKind, PurchasePaidBy, PurchaseState } from "./types"

export const PAID_BY: readonly PurchasePaidBy[] = ["advance", "transfer", "company", "worker"]
export const LINE_KINDS: readonly PurchaseLineKind[] = ["part", "transport"]
const CLOSED_JOB = ["closed", "cancelled"]
const CORRECTABLE: PurchaseState[] = ["to_check", "confirmed"]
const MAX_NOTE = 500
const MAX_SHOP = 200
const MAX_NAME = 200
const MAX_BOOKLET = 50
const MAX_LINES = 100

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })
const dbFail = (e: any): Fail => {
  if (e) console.error("job purchases: database error", e?.code ?? "", e?.message ?? e)
  return fail(500, "Could not save. Try again.", "تعذر الحفظ. حاول مرة أخرى.")
}
const must = <T>(r: { data: T[] | null; error: any }, what: string): T[] => {
  if (r.error) throw new Error(`job purchases: could not read ${what}: ${r.error.message || "database error"}`)
  return r.data || []
}
const cents = (n: unknown) => Math.round(Number(n) * 100)
const money = (c: number) => c / 100
/** A line's amount in cents: the same sum the advance balance uses, so the two never drift. */
export const lineCents = (l: { quantity: unknown; unit_price: unknown }) => Math.round(Number(l.quantity) * Number(l.unit_price) * 100)
const optionalId = (v: unknown): number | null | "bad" => {
  if (v === undefined || v === null || v === "") return null
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : "bad"
}
/** YYYY-MM-DD and a real calendar day (2026-02-30 is refused, not rolled over). */
const isDay = (s: string) => /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(`${s}T00:00:00Z`)) && new Date(`${s}T00:00:00Z`).toISOString().slice(0, 10) === s

export type PurchaseLineInput = {
  kind: PurchaseLineKind
  name: string
  quantity: number
  unitPrice: number
  partId?: number | null
  productId?: number | null
}
export type PurchaseInput = {
  workerId: number
  advanceId?: number | null
  paidBy: PurchasePaidBy
  shop?: string
  boughtOn: string
  bookletNumber?: string
  note?: string
  lines: PurchaseLineInput[]
}
export type CorrectPurchaseInput = Omit<PurchaseInput, "workerId">

type Header = { advance_id: number | null; paid_by: PurchasePaidBy; shop: string | null; bought_on: string; booklet_number: string | null; note: string | null }
type LineRow = { kind: PurchaseLineKind; name: string; quantity: number; unit_price: number; part_id: number | null; product_id: number | null }
type Checked = { ok: true; header: Header; lines: LineRow[] }

/** Everything that can be checked without the database: 400 on any bad field. */
function checkFields(input: CorrectPurchaseInput): Checked | Fail {
  if (!PAID_BY.includes(input?.paidBy)) return fail(400, "Choose how it was paid: advance, transfer, company or the worker's own money.", "اختر طريقة الدفع: إذن صرف أو تحويل أو الشركة أو من جيب الفني.")
  const advanceId = optionalId(input.advanceId)
  if (advanceId === "bad") return fail(400, "Choose a valid advance.", "اختر إذن صرف صحيحًا.")
  if (input.paidBy === "advance" && advanceId === null) return fail(400, "Choose the advance (إذن صرف) it was paid from.", "اختر إذن الصرف الذي تم الدفع منه.")
  const boughtOn = String(input.boughtOn ?? "").trim()
  if (!isDay(boughtOn)) return fail(400, "Enter a valid purchase date.", "أدخل تاريخ شراء صحيحًا.")
  const shop = String(input.shop ?? "").trim()
  if (shop.length > MAX_SHOP) return fail(400, `The shop name can be at most ${MAX_SHOP} characters.`, `اسم المحل لا يتجاوز ${MAX_SHOP} حرفًا.`)
  const booklet = String(input.bookletNumber ?? "").trim()
  if (booklet.length > MAX_BOOKLET) return fail(400, `The booklet number can be at most ${MAX_BOOKLET} characters.`, `رقم الدفتر لا يتجاوز ${MAX_BOOKLET} حرفًا.`)
  const note = String(input.note ?? "").trim()
  if (note.length > MAX_NOTE) return fail(400, `The note can be at most ${MAX_NOTE} characters.`, `الملاحظة لا تتجاوز ${MAX_NOTE} حرفًا.`)
  const raw = Array.isArray(input.lines) ? input.lines : []
  if (raw.length === 0) return fail(400, "Add at least one line.", "أضف بندًا واحدًا على الأقل.")
  if (raw.length > MAX_LINES) return fail(400, `At most ${MAX_LINES} lines.`, `الحد الأقصى ${MAX_LINES} بندًا.`)
  const lines: LineRow[] = []
  for (const l of raw) {
    if (!LINE_KINDS.includes(l?.kind)) return fail(400, "Each line is a part or transport.", "كل بند إما قطعة غيار أو مواصلات.")
    const name = String(l.name ?? "").trim()
    if (!name) return fail(400, "Each line needs a name.", "كل بند يحتاج إلى اسم.")
    if (name.length > MAX_NAME) return fail(400, `A line name can be at most ${MAX_NAME} characters.`, `اسم البند لا يتجاوز ${MAX_NAME} حرفًا.`)
    const q = Number(l.quantity)
    if (!Number.isFinite(q) || !(cents(q) > 0)) return fail(400, "Each quantity must be above zero.", "يجب أن تكون الكمية أكبر من صفر.")
    const p = Number(l.unitPrice)
    if (!Number.isFinite(p) || cents(p) < 0) return fail(400, "A price cannot be below zero.", "لا يمكن أن يكون السعر أقل من صفر.")
    const partId = optionalId(l.partId)
    const productId = optionalId(l.productId)
    if (partId === "bad" || productId === "bad") return fail(400, "Choose a valid part.", "اختر قطعة غيار صحيحة.")
    const isPart = l.kind === "part"
    lines.push({ kind: l.kind, name, quantity: money(cents(q)), unit_price: money(cents(p)), part_id: isPart ? partId : null, product_id: isPart ? productId : null })
  }
  return {
    ok: true,
    header: { advance_id: input.paidBy === "advance" ? advanceId : null, paid_by: input.paidBy, shop: shop || null, bought_on: boughtOn, booklet_number: booklet || null, note: note || null },
    lines,
  }
}

/** The field checks, then the job (open), the parts (this job's) and the advance (open, this worker's, covers this job). */
async function check(db: any, jobId: number, workerId: number, input: CorrectPurchaseInput): Promise<(Checked & { jobNumber: string }) | Fail> {
  const fields = checkFields(input)
  if (!fields.ok) return fields
  const { data: job, error: jErr } = await db.from("job_orders").select("id, job_number, status").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
  if (CLOSED_JOB.includes(job.status)) return fail(409, `${job.job_number} is closed or cancelled: no purchase can be recorded on it.`, `أمر الشغل ${job.job_number} مغلق أو ملغى: لا يمكن تسجيل مشتريات عليه.`)

  const partIds = [...new Set(fields.lines.map((l) => l.part_id).filter((id): id is number => id !== null))]
  if (partIds.length) {
    const { data: parts, error } = await db.from("job_order_parts").select("id").eq("job_id", jobId).in("id", partIds)
    if (error) return dbFail(error)
    const found = new Set(((parts || []) as any[]).map((p) => Number(p.id)))
    if (partIds.some((id) => !found.has(id))) return fail(400, "A part is not one of this job's parts.", "قطعة الغيار ليست من قطع هذا الأمر.")
  }

  const advanceId = fields.header.advance_id
  if (advanceId !== null) {
    const { data: adv, error: aErr } = await db.from("job_order_advances").select("id, es_number, worker_id, state").eq("id", advanceId).maybeSingle()
    if (aErr) return dbFail(aErr)
    if (!adv) return fail(404, "Advance not found.", "إذن الصرف غير موجود.")
    if (adv.state !== "open") return fail(409, `${adv.es_number} is settled: no purchase can be paid from it.`, `إذن الصرف ${adv.es_number} مُسوّى: لا يمكن الدفع منه.`)
    if (Number(adv.worker_id) !== workerId) return fail(409, `${adv.es_number} was given to another worker.`, `إذن الصرف ${adv.es_number} صُرف لعامل آخر.`)
    const { data: link, error: lErr } = await db.from("job_order_advance_jobs").select("id").eq("advance_id", advanceId).eq("job_id", jobId)
    if (lErr) return dbFail(lErr)
    if (!link || link.length === 0) return fail(409, `${adv.es_number} does not cover ${job.job_number}.`, `إذن الصرف ${adv.es_number} لا يشمل أمر الشغل ${job.job_number}.`)
  }
  return { ...fields, jobNumber: String(job.job_number ?? "") }
}

/** Number and insert the record, then its lines. If the lines fail, the record is set «corrected» so it never counts. */
async function insertPurchase(db: any, row: Record<string, any>, lines: LineRow[]): Promise<{ ok: true; purchase: Purchase } | Fail> {
  let made: Awaited<ReturnType<typeof insertWithNumber<Purchase>>>
  try {
    made = await insertWithNumber<Purchase>(
      null,
      () => nextPurNumber(db, new Date().getFullYear()),
      (pur_number) => db.from("job_order_purchases").insert({ ...row, pur_number }).select("*").single(),
    )
  } catch (e) {
    made = { ok: false, reason: "error", error: e }
  }
  if (!made.ok) return dbFail(made.reason === "error" ? made.error : null)
  const purchase = made.data
  const { error } = await db.from("job_order_purchase_lines").insert(lines.map((l) => ({ ...l, purchase_id: purchase.id })))
  if (error) {
    console.error(`job purchases: ${purchase.pur_number} saved but its lines were not; it is set corrected so it never counts`)
    await voidPurchase(db, purchase.id)
    return dbFail(error)
  }
  return { ok: true, purchase }
}

async function voidPurchase(db: any, id: number) {
  const { error } = await db.from("job_order_purchases").update({ state: "corrected" }).eq("id", id)
  if (error) console.error(`job purchases: could not set purchase ${id} corrected`, error?.message ?? error)
}

export async function makePurchase(db: any, actor: Actor, jobId: number, input: PurchaseInput): Promise<{ ok: true; purchase: Purchase } | Fail> {
  const workerId = Number(input?.workerId)
  if (!Number.isInteger(workerId) || workerId <= 0) return fail(400, "Choose the worker.", "اختر العامل.")
  const checked = await check(db, jobId, workerId, input)
  if (!checked.ok) return checked
  // made_by is required: a purchase record always names the person who entered it
  if (actor.id === null) return fail(403, "Sign in to record a purchase.", "يجب تسجيل الدخول لتسجيل المشتريات.")
  const { data: worker, error: wErr } = await db.from("hr_employees").select("employee_id").eq("employee_id", workerId).maybeSingle()
  if (wErr) return dbFail(wErr)
  if (!worker) return fail(404, "Worker not found.", "العامل غير موجود.")

  const made = await insertPurchase(db, { ...checked.header, job_id: jobId, worker_id: workerId, state: "to_check", made_by: actor.id }, checked.lines)
  if (!made.ok) return made
  await logEvent(db, { jobId, actor, action: "purchase_made", details: { pur_number: made.purchase.pur_number, total: money(checked.lines.reduce((s, l) => s + lineCents(l), 0)) } })
  return made
}

export async function confirmPurchase(db: any, actor: Actor, purchaseId: number): Promise<{ ok: true; purchase: Purchase } | Fail> {
  const { data: row, error } = await db.from("job_order_purchases").select("id, job_id, pur_number, state, advance_id").eq("id", purchaseId).maybeSingle()
  if (error) return dbFail(error)
  if (!row) return fail(404, "Purchase not found.", "سجل المشتريات غير موجود.")
  // paid from an advance that was settled meanwhile: confirming would add spending to a closed balance. The record can
  // still be corrected (to paid by the company or by transfer). The SQL trigger closes the race with settle.
  if (row.advance_id !== null && row.advance_id !== undefined) {
    const { data: adv, error: aErr } = await db.from("job_order_advances").select("id, es_number, state").eq("id", row.advance_id).maybeSingle()
    if (aErr) return dbFail(aErr)
    if (adv && adv.state !== "open") {
      return fail(
        409,
        `${adv.es_number} is settled: ${row.pur_number} cannot be confirmed on it. Correct it to paid by the company or by transfer.`,
        `إذن الصرف ${adv.es_number} مُسوّى: لا يمكن اعتماد سجل المشتريات ${row.pur_number} عليه. صحّحه إلى دفع الشركة أو التحويل.`,
      )
    }
  }
  const { data: updated, error: uErr } = await db
    .from("job_order_purchases")
    .update({ state: "confirmed", confirmed_by: actor.id, confirmed_at: new Date().toISOString() })
    .eq("id", purchaseId)
    .eq("state", "to_check")
    .select("*")
  if (uErr) return dbFail(uErr)
  if (!updated || updated.length === 0) return fail(409, `${row.pur_number} is not waiting to be checked.`, `سجل المشتريات ${row.pur_number} ليس في انتظار المراجعة.`)
  await logEvent(db, { jobId: Number(row.job_id), actor, action: "purchase_confirmed", details: { pur_number: row.pur_number } })
  return { ok: true, purchase: updated[0] as Purchase }
}

/**
 * Replaces a «to check» or «confirmed» record with a new one (same job and worker, «to check», corrects_id = old id),
 * then marks the old one «corrected». If the old one cannot be marked, the new one is marked instead: one counts, never two.
 */
export async function correctPurchase(db: any, actor: Actor, purchaseId: number, input: CorrectPurchaseInput): Promise<{ ok: true; purchase: Purchase } | Fail> {
  const { data: old, error } = await db.from("job_order_purchases").select("*").eq("id", purchaseId).maybeSingle()
  if (error) return dbFail(error)
  if (!old) return fail(404, "Purchase not found.", "سجل المشتريات غير موجود.")
  const busy = fail(409, `${old.pur_number} was already corrected.`, `تم تصحيح سجل المشتريات ${old.pur_number} بالفعل.`)
  if (!CORRECTABLE.includes(old.state)) return busy
  // the worker was already paid back for it: changing the amount now would leave what he got and the record disagreeing
  if (old.repaid_at) return fail(409, `${old.pur_number} was already paid back to the worker: it cannot be corrected.`, `سجل المشتريات ${old.pur_number} اتصرف للفني بالفعل: لا يمكن تصحيحه.`)
  // a confirmed purchase paid from an advance that is now settled stays as it is: correcting it would reopen a closed
  // balance. A «to check» one never counted on the advance, so it may be corrected (check() refuses keeping it on the ES).
  if (old.state === "confirmed" && old.advance_id !== null && old.advance_id !== undefined) {
    const { data: adv, error: aErr } = await db.from("job_order_advances").select("id, es_number, state").eq("id", old.advance_id).maybeSingle()
    if (aErr) return dbFail(aErr)
    if (adv && adv.state !== "open") {
      return fail(409, `${adv.es_number} is settled: ${old.pur_number} cannot be corrected.`, `إذن الصرف ${adv.es_number} مُسوّى: لا يمكن تصحيح سجل المشتريات ${old.pur_number}.`)
    }
  }
  // a part already back in stock: correcting would leave the money and the stock disagreeing
  const { data: stocked, error: sErr } = await db.from("job_order_purchase_lines").select("id").eq("purchase_id", old.id).not("put_in_stock_at", "is", null)
  if (sErr) return dbFail(sErr)
  if (stocked && stocked.length > 0) {
    return fail(409, `${old.pur_number} has a part already put back in stock: it cannot be corrected.`, `سجل المشتريات ${old.pur_number} فيه قطعة أُعيدت إلى المخزن: لا يمكن تصحيحه.`)
  }
  const jobId = Number(old.job_id)
  const checked = await check(db, jobId, Number(old.worker_id), input)
  if (!checked.ok) return checked
  if (actor.id === null) return fail(403, "Sign in to correct a purchase.", "يجب تسجيل الدخول لتصحيح المشتريات.")

  const made = await insertPurchase(
    db,
    { ...checked.header, job_id: jobId, worker_id: Number(old.worker_id), receipt_path: old.receipt_path ?? null, corrects_id: old.id, state: "to_check", made_by: actor.id },
    checked.lines,
  )
  if (!made.ok) return made
  const { data: marked, error: mErr } = await db.from("job_order_purchases").update({ state: "corrected" }).eq("id", old.id).eq("state", old.state).select("id")
  if (mErr || !marked || marked.length === 0) {
    await voidPurchase(db, made.purchase.id)
    return mErr ? dbFail(mErr) : busy
  }
  await logEvent(db, { jobId, actor, action: "purchase_corrected", details: { from: old.pur_number, to: made.purchase.pur_number } })
  return { ok: true, purchase: made.purchase }
}

/** Saves the receipt's storage path on a record that is not corrected. */
export async function saveReceipt(db: any, actor: Actor, purchaseId: number, receiptPath: string): Promise<{ ok: true } | Fail> {
  const { data, error } = await db
    .from("job_order_purchases")
    .update({ receipt_path: receiptPath })
    .eq("id", purchaseId)
    .in("state", CORRECTABLE)
    .select("id, job_id, pur_number")
  if (error) return dbFail(error)
  if (!data || data.length === 0) return fail(409, "This purchase was corrected: add the receipt to the new record.", "تم تصحيح هذا السجل: أضف الإيصال إلى السجل الجديد.")
  await logEvent(db, { jobId: Number(data[0].job_id), actor, action: "purchase_receipt", details: { pur_number: data[0].pur_number } })
  return { ok: true }
}

/**
 * After a job is cancelled, a bought part goes back on the shelf: the manager picks the product, its quantity is added to
 * the fullest sellable inventory row of that product, an inventory_transactions row is written and the line is marked.
 * Lock first: the guarded update (put_in_stock_at is null → set) is the lock, then the stock moves; if the stock add or
 * the transaction fails, everything is undone so nothing is half-done. Returning a part to the supplier is a purchase
 * correction, not handled here.
 */
export async function putLineInStock(db: any, actor: Actor, lineId: number, productId: number | null): Promise<{ ok: true; line: PurchaseLine } | Fail> {
  const { data: line, error } = await db.from("job_order_purchase_lines").select("*").eq("id", lineId).maybeSingle()
  if (error) return dbFail(error)
  if (!line) return fail(404, "Purchase line not found.", "بند المشتريات غير موجود.")
  const picked = optionalId(productId)
  if (picked === "bad") return fail(400, "Choose a valid product.", "اختر صنفًا صحيحًا.")
  const own = line.product_id === null || line.product_id === undefined ? null : Number(line.product_id)
  if (own !== null && picked !== null && own !== picked) {
    return fail(409, "This line is already linked to a different product.", "هذا البند مرتبط بصنف آخر.")
  }
  const product = picked ?? own
  if (product === null) return fail(400, "Choose the product the part goes back to.", "اختر الصنف الذي ترجع إليه القطعة.")
  if (line.kind !== "part") return fail(409, "Only a part can go back to stock.", "لا يرجع إلى المخزن إلا بند قطعة غيار.")
  if (line.put_in_stock_at) return fail(409, "This part was already put back in stock.", "هذه القطعة أُعيدت إلى المخزن بالفعل.")
  if (actor.id === null) return fail(403, "Sign in to put a part back in stock.", "يجب تسجيل الدخول لإعادة القطعة إلى المخزن.")

  const { data: purchase, error: pErr } = await db.from("job_order_purchases").select("id, job_id, pur_number, state").eq("id", line.purchase_id).maybeSingle()
  if (pErr) return dbFail(pErr)
  if (!purchase || purchase.state !== "confirmed") return fail(409, "Only a confirmed purchase can go back to stock.", "لا يرجع إلى المخزن إلا بند من مشتريات مؤكدة.")
  const { data: job, error: jErr } = await db.from("job_orders").select("id, job_number, status").eq("id", purchase.job_id).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job || job.status !== "cancelled") return fail(409, "Parts go back to stock only after the job is cancelled.", "لا ترجع القطع إلى المخزن إلا بعد إلغاء أمر الشغل.")

  const qty = Number(line.quantity)
  const { data: rows, error: iErr } = await db.from("inventory").select("inventory_id, product_id, warehouse_id, quantity").eq("product_id", product).eq("is_returned", false)
  if (iErr) return dbFail(iErr)
  const best = ((rows || []) as any[]).sort((a, b) => Number(b.quantity) - Number(a.quantity))[0]
  if (!best) return fail(409, "This product has no inventory row to add the stock to.", "هذا الصنف ليس له سجل في المخزن لإضافة الكمية إليه.")

  // lock: only the call that sets put_in_stock_at from null touches the stock
  const at = new Date().toISOString()
  const { data: claimed, error: cErr } = await db
    .from("job_order_purchase_lines")
    .update({ put_in_stock_at: at, put_in_stock_by: actor.id, product_id: product })
    .eq("id", lineId)
    .is("put_in_stock_at", null)
    .select("*")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return fail(409, "This part was already put back in stock.", "هذه القطعة أُعيدت إلى المخزن بالفعل.")
  const unlock = async () => {
    const { error: uErr } = await db
      .from("job_order_purchase_lines")
      .update({ put_in_stock_at: null, put_in_stock_by: null, product_id: own })
      .eq("id", lineId)
      .eq("put_in_stock_at", at)
    if (uErr) console.error(`job purchases: line ${lineId} could not be unmarked after a failed put in stock`, uErr?.message ?? uErr)
  }
  const back = { inventoryId: Number(best.inventory_id) }
  let added: Awaited<ReturnType<typeof addToRow>>
  try {
    added = await addToRow(db, back.inventoryId, qty) // compare-and-swap: reports the exact before/after it wrote
  } catch (e) {
    await unlock()
    return dbFail(e)
  }
  if (!added.ok) {
    await unlock()
    return fail(500, "Could not put the stock back. Try again.", "تعذر إرجاع الكمية إلى المخزن. حاول مرة أخرى.")
  }
  const { error: tErr } = await db.from("inventory_transactions").insert({
    product_id: product,
    transaction_type: "adjustment",
    quantity_change: qty,
    quantity_before: added.before,
    quantity_after: added.after,
    reference_type: "JOB_ORDER",
    reference_id: Number(purchase.job_id),
    reference_number: job.job_number,
    notes: `رجوع للمخزن بعد إلغاء — ${job.job_number}`,
  })
  if (tErr) {
    // no stock moves without its record: take the quantity out again and clear the mark
    let again: Awaited<ReturnType<typeof takeFromRow>> | null = null
    try {
      again = await takeFromRow(db, back.inventoryId, qty)
    } catch (e) {
      console.error("job purchases: could not take the stock out again", (e as any)?.message ?? e)
    }
    if (!again?.ok) {
      // the stock stays added: keep the mark so a retry cannot add it twice
      console.error(`job purchases: ${qty} added to inventory ${back.inventoryId} could not be taken out again (line ${lineId}); check the stock`)
      return fail(500, "The part went back to stock but its record failed. Ask for a check.", "رجعت القطعة إلى المخزن لكن تعذر تسجيلها. اطلب المراجعة.")
    }
    await unlock()
    return dbFail(tErr)
  }
  await logEvent(db, {
    jobId: Number(purchase.job_id),
    actor,
    action: "purchase_line_in_stock",
    details: { pur_number: purchase.pur_number, line_id: lineId, product_id: product, quantity: qty, inventory_id: back.inventoryId },
  })
  return { ok: true, line: claimed[0] as PurchaseLine }
}

export type PurchaseRow = Purchase & { lines: PurchaseLine[]; total: number; esNumber: string | null; workerName: string }

/** The job's purchase records, newest first, with their lines, total, ES number and worker name. A failed read throws. */
export async function listPurchases(db: any, jobId: number): Promise<PurchaseRow[]> {
  const rows = must<Purchase>(
    await db.from("job_order_purchases").select("*").eq("job_id", jobId).order("created_at", { ascending: false }).order("id", { ascending: false }),
    "purchases",
  )
  if (rows.length === 0) return []
  const lines = must<PurchaseLine>(await db.from("job_order_purchase_lines").select("*").in("purchase_id", rows.map((p) => p.id)).order("id", { ascending: true }), "purchase lines")
  const advanceIds = [...new Set(rows.map((p) => p.advance_id).filter((id) => id !== null).map(Number))]
  const advances = advanceIds.length ? must<any>(await db.from("job_order_advances").select("id, es_number").in("id", advanceIds), "advances") : []
  const es = new Map<number, string>(advances.map((a) => [Number(a.id), String(a.es_number ?? "")]))
  const people = must<any>(await db.from("hr_employees").select("employee_id, full_name").in("employee_id", [...new Set(rows.map((p) => Number(p.worker_id)))]), "workers")
  const name = new Map<number, string>(people.map((p) => [Number(p.employee_id), String(p.full_name ?? "")]))
  return rows.map((p) => {
    const mine = lines.filter((l) => Number(l.purchase_id) === Number(p.id))
    return {
      ...p,
      lines: mine,
      total: money(mine.reduce((s, l) => s + lineCents(l), 0)),
      esNumber: p.advance_id === null ? null : (es.get(Number(p.advance_id)) ?? null),
      workerName: name.get(Number(p.worker_id)) ?? "",
    }
  })
}

export type PurchasesPanel = {
  purchases: PurchaseRow[]
  workers: { id: number; name: string }[]
  advances: { id: number; es_number: string; worker_id: number }[]
}

/** For the order page: the records, the workers on the job and the open advances that cover it. A failed read throws. */
export async function purchasesPanel(db: any, jobId: number): Promise<PurchasesPanel> {
  const purchases = await listPurchases(db, jobId)
  const assigned = must<any>(await db.from("job_order_assignments").select("employee_id, answer").eq("job_id", jobId), "assignments").filter((a) => a.answer !== "declined")
  const workerIds = [...new Set(assigned.map((a) => Number(a.employee_id)))]
  const people = workerIds.length ? must<any>(await db.from("hr_employees").select("employee_id, full_name").in("employee_id", workerIds), "workers") : []
  const workers = people.map((p) => ({ id: Number(p.employee_id), name: String(p.full_name ?? "") })).sort((a, b) => a.name.localeCompare(b.name))
  const links = must<any>(await db.from("job_order_advance_jobs").select("advance_id").eq("job_id", jobId), "advance jobs")
  const ids = [...new Set(links.map((l) => Number(l.advance_id)))]
  const advances = ids.length
    ? must<any>(await db.from("job_order_advances").select("id, es_number, worker_id, state").in("id", ids), "advances")
        .filter((a) => a.state === "open")
        .map((a) => ({ id: Number(a.id), es_number: String(a.es_number ?? ""), worker_id: Number(a.worker_id) }))
        .sort((a, b) => a.id - b.id)
    : []
  return { purchases, workers, advances }
}

export type OwedRow = { id: number; pur_number: string; job_id: number; jobNumber: string; worker_id: number; workerName: string; bought_on: string; total: number }

/** «مستحق للفنيين»: confirmed purchases a worker paid for with his own money and was not yet paid back. A failed read throws. */
export async function listOwedToWorkers(db: any): Promise<OwedRow[]> {
  const rows = must<Purchase>(
    await db.from("job_order_purchases").select("*").eq("paid_by", "worker").eq("state", "confirmed").is("repaid_at", null).order("id", { ascending: true }),
    "purchases",
  )
  if (rows.length === 0) return []
  const lines = must<PurchaseLine>(await db.from("job_order_purchase_lines").select("purchase_id, quantity, unit_price").in("purchase_id", rows.map((p) => p.id)), "purchase lines")
  const jobs = must<any>(await db.from("job_orders").select("id, job_number").in("id", [...new Set(rows.map((p) => Number(p.job_id)))]), "jobs")
  const people = must<any>(await db.from("hr_employees").select("employee_id, full_name").in("employee_id", [...new Set(rows.map((p) => Number(p.worker_id)))]), "workers")
  const job = new Map<number, string>(jobs.map((j) => [Number(j.id), String(j.job_number ?? "")]))
  const name = new Map<number, string>(people.map((p) => [Number(p.employee_id), String(p.full_name ?? "")]))
  return rows.map((p) => ({
    id: Number(p.id),
    pur_number: p.pur_number,
    job_id: Number(p.job_id),
    jobNumber: job.get(Number(p.job_id)) ?? "",
    worker_id: Number(p.worker_id),
    workerName: name.get(Number(p.worker_id)) ?? "",
    bought_on: p.bought_on,
    total: money(lines.filter((l) => Number(l.purchase_id) === Number(p.id)).reduce((s, l) => s + lineCents(l), 0)),
  }))
}

/** «تم الصرف»: the accountant paid the worker back for a confirmed purchase he paid himself. Once only. */
export async function repayWorker(db: any, actor: Actor, purchaseId: number): Promise<{ ok: true; purchase: Purchase } | Fail> {
  if (actor.id === null) return fail(403, "Sign in to record this.", "يجب تسجيل الدخول للتسجيل.")
  const { data: row, error } = await db.from("job_order_purchases").select("id, job_id, pur_number, paid_by, state, repaid_at").eq("id", purchaseId).maybeSingle()
  if (error) return dbFail(error)
  if (!row) return fail(404, "Purchase not found.", "سجل المشتريات غير موجود.")
  if (row.paid_by !== "worker") return fail(409, `${row.pur_number} was not paid by the worker.`, `سجل المشتريات ${row.pur_number} لم يدفعه الفني من جيبه.`)
  if (row.repaid_at) return fail(409, `${row.pur_number} was already paid back.`, `سجل المشتريات ${row.pur_number} اتصرف للفني بالفعل.`)
  if (row.state !== "confirmed") return fail(409, `${row.pur_number} must be confirmed by the manager first.`, `سجل المشتريات ${row.pur_number} لازم يتأكد من المدير الأول.`)
  const { data: updated, error: uErr } = await db
    .from("job_order_purchases")
    .update({ repaid_at: new Date().toISOString(), repaid_by: actor.id })
    .eq("id", purchaseId)
    .eq("state", "confirmed")
    .is("repaid_at", null)
    .select("*")
  if (uErr) return dbFail(uErr)
  if (!updated || updated.length === 0) return fail(409, `${row.pur_number} was already paid back or changed. Reload.`, `سجل المشتريات ${row.pur_number} اتصرف أو اتغير. حدّث الصفحة.`)
  await logEvent(db, { jobId: Number(row.job_id), actor, action: "purchase_repaid", details: { pur_number: row.pur_number } })
  return { ok: true, purchase: updated[0] as Purchase }
}
