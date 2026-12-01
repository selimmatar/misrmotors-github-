// Stock moves on a job (job orders A2b): the manager (or the office, for the worker) says a reserved part was taken
// «خدته», given back «رجعت», or not found on the shelf «مش موجود». Each move starts «to check»; stock changes only when
// the manager confirms it. No row is ever deleted here. Workers' pages never import this file (it carries unit cost).
//
// No database transactions, so safety comes from guarded updates: the move's state 'to_check' is the lock. Every
// confirm claims the move first (to_check -> confirmed); only then does stock move. A take that then finds the stock
// short puts the move back to «to check» (guarded on its own lock) and returns 409. A return adds the stock back.
import { readOptional } from "./a2-read"
import { addToRow, takeFromRow, undoMoves, type StockMove } from "../dp-stock"
import { logEvent } from "./events"
import type { Actor, Fail } from "./actions"
import type { JobStockMove, Reservation, StockMoveKind } from "./types"

export const MOVE_KINDS: readonly StockMoveKind[] = ["take", "return", "missing"]
const MAX_REASON = 500

const fail = (status: number, error: string, errorAr: string): Fail => ({ ok: false, error, errorAr, status })
const dbFail = (e: any): Fail => {
  if (e) console.error("job stock moves: database error", e?.code ?? "", e?.message ?? e)
  return fail(500, "Could not save. Try again.", "تعذر الحفظ. حاول مرة أخرى.")
}
const must = <T>(r: { data: T[] | null; error: any }, what: string): T[] => {
  if (r.error) throw new Error(`job stock moves: could not read ${what}: ${r.error.message || "database error"}`)
  return r.data || []
}
const short = () => fail(409, "Not enough in stock.", "الكمية في المخزن لا تكفي")
const notOpen = () => fail(409, "This stock move is not waiting to be checked.", "حركة المخزن هذه ليست في انتظار المراجعة.")

type Ok = { ok: true; move: JobStockMove }

/** Quantity of the take still out: the take less its confirmed returns (and, with `pending`, the returns waiting). */
async function stillOut(db: any, take: JobStockMove, opts: { pending: boolean; exceptId?: number }): Promise<number | Fail> {
  const { data, error } = await db
    .from("job_order_stock_moves")
    .select("id, quantity, state")
    .eq("job_id", take.job_id)
    .eq("reservation_id", take.reservation_id)
    .eq("kind", "return")
  if (error) return dbFail(error)
  const counted = ((data || []) as any[]).filter((r) => Number(r.id) !== opts.exceptId && (r.state === "confirmed" || (opts.pending && r.state === "to_check")))
  return Number(take.quantity) - counted.reduce((s, r) => s + Number(r.quantity), 0)
}

/** The confirmed take behind a reservation (one per reservation: a reservation is taken once). */
async function confirmedTake(db: any, jobId: number, reservationId: number): Promise<JobStockMove | null | Fail> {
  const { data, error } = await db
    .from("job_order_stock_moves")
    .select("*")
    .eq("job_id", jobId)
    .eq("reservation_id", reservationId)
    .eq("kind", "take")
    .eq("state", "confirmed")
    .order("id", { ascending: false })
    .limit(1)
  if (error) return dbFail(error)
  return ((data || [])[0] as JobStockMove) ?? null
}

/**
 * Say a stock move. take / missing: the reservation must be this job's and still reserved, quantity at most the
 * reserved quantity. return: a confirmed take on this reservation with at least that quantity not yet returned.
 * One open («to check») move per reservation at a time.
 */
export async function sayStockMove(
  db: any,
  actor: Actor,
  jobId: number,
  input: { reservationId: number; kind: StockMoveKind; quantity: number },
): Promise<Ok | Fail> {
  const kind = input?.kind
  if (!MOVE_KINDS.includes(kind)) return fail(400, "Choose taken, returned or not found.", "اختر: خدته أو رجعت أو مش موجود.")
  const quantity = Number(input.quantity)
  if (!Number.isInteger(quantity) || quantity <= 0) return fail(400, "The quantity must be a whole number above zero.", "يجب أن تكون الكمية عددًا صحيحًا أكبر من صفر.")
  const reservationId = Number(input.reservationId)
  if (!Number.isInteger(reservationId) || reservationId <= 0) return fail(400, "Choose a reserved part.", "اختر قطعة محجوزة.")
  if (actor.id === null) return fail(403, "Sign in to record a stock move.", "يجب تسجيل الدخول لتسجيل حركة المخزن.")

  const { data: job, error: jErr } = await db.from("job_orders").select("id, job_number, status").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  if (!job) return fail(404, "Job not found.", "أمر الشغل غير موجود.")
  const { data: r, error: rErr } = await db.from("job_order_reservations").select("*").eq("id", reservationId).maybeSingle()
  if (rErr) return dbFail(rErr)
  const reservation = r as Reservation | null
  if (!reservation || Number(reservation.job_id) !== jobId) return fail(404, "This part is not reserved for this job.", "هذه القطعة غير محجوزة لهذا الأمر.")

  if (kind === "return") {
    const take = await confirmedTake(db, jobId, reservationId)
    if (take && "ok" in take) return take
    if (!take) return fail(400, "Nothing was taken from stock for this part yet.", "لم يُصرف شيء من المخزن لهذه القطعة بعد.")
    const left = await stillOut(db, take, { pending: true })
    if (typeof left !== "number") return left
    if (quantity > left) return fail(400, `At most ${Math.max(left, 0)} can be returned.`, `أقصى كمية يمكن إرجاعها ${Math.max(left, 0)}.`)
  } else {
    if (reservation.state !== "reserved") return fail(409, "This part is no longer reserved.", "هذه القطعة لم تعد محجوزة.")
    // a reservation is taken or released whole: take all of it and give back the rest with «رجعت»
    if (quantity !== Number(reservation.quantity)) {
      return kind === "take"
        ? fail(400, `Take all ${reservation.quantity} reserved, then use «رجعت» for what is left over.`, `سجّل «خدته» بكامل الكمية المحجوزة (${reservation.quantity})، ثم استخدم «رجعت» لما يتبقى.`)
        : fail(400, `«مش موجود» is for all ${reservation.quantity} reserved.`, `«مش موجود» يكون بكامل الكمية المحجوزة (${reservation.quantity}).`)
    }
  }

  const { data: open, error: oErr } = await db.from("job_order_stock_moves").select("id").eq("reservation_id", reservationId).eq("state", "to_check")
  if (oErr) return dbFail(oErr)
  if (open && open.length > 0) return fail(409, "A move for this part is already waiting to be checked.", "توجد حركة لهذه القطعة في انتظار المراجعة بالفعل.")

  const { data: move, error } = await db
    .from("job_order_stock_moves")
    .insert({ job_id: jobId, reservation_id: reservationId, product_id: Number(reservation.product_id), quantity, kind, state: "to_check", said_by: actor.id })
    .select("*")
    .single()
  if (error?.code === "23505") return fail(409, "A move for this part is already waiting to be checked.", "توجد حركة لهذه القطعة في انتظار المراجعة بالفعل.")
  if (error || !move) return dbFail(error)
  await logEvent(db, { jobId, actor, action: "stock_take_said", details: { move_id: move.id, kind, product_id: move.product_id, quantity } })
  return { ok: true, move: move as JobStockMove }
}

const confirmFields = (actor: Actor, at: string) => ({ state: "confirmed", confirmed_by: actor.id, confirmed_at: at })

/** Put a move this confirm locked back to «to check», guarded on that lock (state, confirmed_at, confirmed_by). */
async function unlockMove(db: any, moveId: number, actor: Actor, at: string) {
  let q = db
    .from("job_order_stock_moves")
    .update({ state: "to_check", confirmed_by: null, confirmed_at: null, inventory_id: null, unit_cost: null })
    .eq("id", moveId)
    .eq("state", "confirmed")
    .eq("confirmed_at", at)
  q = actor.id === null ? q.is("confirmed_by", null) : q.eq("confirmed_by", actor.id)
  const { error } = await q
  if (error) console.error(`job stock moves: move ${moveId} could not be put back to check`, error.message || error)
}

/** Confirm a «to check» move. take: stock out of the fullest row; return: back into the take's row; missing: no stock. */
export async function confirmStockMove(db: any, actor: Actor, moveId: number): Promise<Ok | Fail> {
  const { data: m, error } = await db.from("job_order_stock_moves").select("*").eq("id", moveId).maybeSingle()
  if (error) return dbFail(error)
  if (!m) return fail(404, "Stock move not found.", "حركة المخزن غير موجودة.")
  const move = m as JobStockMove
  if (move.state !== "to_check") return notOpen()
  const jobId = Number(move.job_id)
  const { data: job, error: jErr } = await db.from("job_orders").select("id, job_number").eq("id", jobId).maybeSingle()
  if (jErr) return dbFail(jErr)
  const jobNumber = String(job?.job_number ?? "")
  if (move.kind === "take") return confirmTake(db, actor, move, jobNumber)
  if (move.kind === "return") return confirmReturn(db, actor, move, jobNumber)
  return confirmMissing(db, actor, move)
}

async function confirmTake(db: any, actor: Actor, move: JobStockMove, jobNumber: string): Promise<Ok | Fail> {
  const qty = Number(move.quantity)
  const { data: r, error: rErr } = await db.from("job_order_reservations").select("id, state").eq("id", move.reservation_id).maybeSingle()
  if (rErr) return dbFail(rErr)
  if (!r || r.state !== "reserved") return fail(409, "This part is no longer reserved.", "هذه القطعة لم تعد محجوزة.")
  // As the maintenance approve route: one sellable (not returned) row, the one holding the most.
  const { data: rows, error: iErr } = await db
    .from("inventory")
    .select("inventory_id, product_id, warehouse_id, quantity, unit_cost")
    .eq("product_id", Number(move.product_id))
    .eq("is_returned", false)
  if (iErr) return dbFail(iErr)
  const best = ((rows || []) as any[]).sort((a, b) => Number(b.quantity) - Number(a.quantity))[0]
  if (!best || Number(best.quantity) < qty) return short()
  // Lock first: only the confirm that moves the move out of «to check» touches the stock.
  const at = new Date().toISOString()
  const { data: claimed, error: cErr } = await db
    .from("job_order_stock_moves")
    .update({ state: "confirmed", confirmed_by: actor.id, confirmed_at: at, inventory_id: Number(best.inventory_id), unit_cost: Number(best.unit_cost) || 0 })
    .eq("id", move.id)
    .eq("state", "to_check")
    .select("*")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return notOpen()
  const unlock = () => unlockMove(db, move.id, actor, at)
  let taken: Awaited<ReturnType<typeof takeFromRow>>
  try {
    taken = await takeFromRow(db, best.inventory_id, qty)
  } catch (e) {
    await unlock()
    return dbFail(e)
  }
  if (!taken.ok) {
    await unlock()
    return short()
  }
  const out: StockMove = {
    inventoryId: Number(best.inventory_id),
    productId: Number(move.product_id),
    warehouseId: best.warehouse_id ?? null,
    quantity: qty,
    before: taken.before,
    after: taken.after,
    productName: "",
  }
  const putBack = async () => {
    const failed = await undoMoves(db, [out])
    if (failed.length) console.error(`job stock moves: ${qty} of product ${move.product_id} could not be put back into inventory ${out.inventoryId} (move ${move.id})`)
  }
  const { data: held, error: hErr } = await db
    .from("job_order_reservations")
    .update({ state: "taken", changed_at: new Date().toISOString(), changed_by: actor.id })
    .eq("id", move.reservation_id)
    .eq("state", "reserved")
    .select("id")
  if (hErr || !held || held.length === 0) {
    // the reservation was released meanwhile (the job was closed): undo the take and leave the move to check
    await putBack()
    await unlock()
    return hErr ? dbFail(hErr) : fail(409, "This part is no longer reserved.", "هذه القطعة لم تعد محجوزة.")
  }
  const { error: tErr } = await db.from("inventory_transactions").insert({
    product_id: out.productId,
    transaction_type: "adjustment",
    quantity_change: -qty,
    quantity_before: out.before,
    quantity_after: out.after,
    reference_type: "JOB_ORDER",
    reference_id: Number(move.job_id),
    reference_number: jobNumber,
    notes: `خدته — ${jobNumber}`,
  })
  if (tErr) {
    // no stock moves without its record: undo the take, the reservation and the lock
    await putBack()
    const { error: rbErr } = await db.from("job_order_reservations").update({ state: "reserved" }).eq("id", move.reservation_id).eq("state", "taken")
    if (rbErr) console.error(`job stock moves: reservation ${move.reservation_id} could not be put back to reserved`, rbErr.message || rbErr)
    await unlock()
    return dbFail(tErr)
  }
  await logEvent(db, { jobId: Number(move.job_id), actor, action: "stock_take_confirmed", details: { move_id: move.id, product_id: out.productId, quantity: qty, inventory_id: out.inventoryId } })
  return { ok: true, move: claimed[0] as JobStockMove }
}

async function confirmReturn(db: any, actor: Actor, move: JobStockMove, jobNumber: string): Promise<Ok | Fail> {
  const qty = Number(move.quantity)
  const take = await confirmedTake(db, Number(move.job_id), Number(move.reservation_id))
  if (take && "ok" in take) return take
  if (!take || take.inventory_id === null) return fail(409, "Nothing was taken from stock for this part.", "لم يُصرف شيء من المخزن لهذه القطعة.")
  const left = await stillOut(db, take, { pending: false, exceptId: move.id })
  if (typeof left !== "number") return left
  if (qty > left) return fail(409, `At most ${Math.max(left, 0)} can be returned.`, `أقصى كمية يمكن إرجاعها ${Math.max(left, 0)}.`)

  // claim first: adding stock is never short, and only one confirm gets past here
  const at = new Date().toISOString()
  const unlock = () => unlockMove(db, move.id, actor, at)
  const { data: claimed, error: cErr } = await db
    .from("job_order_stock_moves")
    .update({ ...confirmFields(actor, at), inventory_id: take.inventory_id, unit_cost: take.unit_cost })
    .eq("id", move.id)
    .eq("state", "to_check")
    .select("*")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return notOpen()
  const back = { inventoryId: Number(take.inventory_id), productId: Number(move.product_id) }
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
    product_id: back.productId,
    transaction_type: "adjustment",
    quantity_change: qty,
    quantity_before: added.before,
    quantity_after: added.after,
    reference_type: "JOB_ORDER",
    reference_id: Number(move.job_id),
    reference_number: jobNumber,
    notes: `رجعت — ${jobNumber}`,
  })
  if (tErr) {
    // no stock moves without its record: take the returned quantity out again and leave the move to check
    let again: Awaited<ReturnType<typeof takeFromRow>> | null = null
    try {
      again = await takeFromRow(db, back.inventoryId, qty)
    } catch (e) {
      console.error("job stock moves: could not take the returned stock out again", (e as any)?.message ?? e)
    }
    if (!again?.ok) {
      // the stock stays added: keep the move confirmed so a retry cannot add it twice
      console.error(`job stock moves: ${qty} returned to inventory ${back.inventoryId} could not be taken out again (move ${move.id}); check the stock`)
      return fail(500, "The part went back to stock but its record failed. Ask for a check.", "رجعت القطعة إلى المخزن لكن تعذر تسجيلها. اطلب المراجعة.")
    }
    await unlock()
    return dbFail(tErr)
  }
  await logEvent(db, { jobId: Number(move.job_id), actor, action: "stock_return_confirmed", details: { move_id: move.id, product_id: back.productId, quantity: qty, inventory_id: back.inventoryId } })
  return { ok: true, move: claimed[0] as JobStockMove }
}

async function confirmMissing(db: any, actor: Actor, move: JobStockMove): Promise<Ok | Fail> {
  const { data: r, error: rErr } = await db.from("job_order_reservations").select("id, state").eq("id", move.reservation_id).maybeSingle()
  if (rErr) return dbFail(rErr)
  if (r?.state === "taken") return fail(409, "This part was already taken from stock.", "هذه القطعة صُرفت من المخزن بالفعل.")
  const at = new Date().toISOString()
  const { data: claimed, error: cErr } = await db.from("job_order_stock_moves").update(confirmFields(actor, at)).eq("id", move.id).eq("state", "to_check").select("*")
  if (cErr) return dbFail(cErr)
  if (!claimed || claimed.length === 0) return notOpen()
  const { error: hErr } = await db
    .from("job_order_reservations")
    .update({ state: "released", changed_at: new Date().toISOString(), changed_by: actor.id })
    .eq("id", move.reservation_id)
    .eq("state", "reserved")
  if (hErr) {
    await unlockMove(db, move.id, actor, at)
    return dbFail(hErr)
  }
  await logEvent(db, { jobId: Number(move.job_id), actor, action: "stock_missing_confirmed", details: { move_id: move.id, product_id: move.product_id, quantity: move.quantity } })
  return { ok: true, move: claimed[0] as JobStockMove }
}

/** The manager refuses a «to check» move: nothing moves, the reservation stays as it is. The reason goes in the event. */
export async function refuseStockMove(db: any, actor: Actor, moveId: number, reason?: string): Promise<Ok | Fail> {
  const why = String(reason ?? "").trim().slice(0, MAX_REASON)
  const { data, error } = await db
    .from("job_order_stock_moves")
    .update({ state: "refused", confirmed_by: actor.id, confirmed_at: new Date().toISOString() })
    .eq("id", moveId)
    .eq("state", "to_check")
    .select("*")
  if (error) return dbFail(error)
  if (!data || data.length === 0) {
    const { data: exists } = await db.from("job_order_stock_moves").select("id").eq("id", moveId).maybeSingle()
    return exists ? notOpen() : fail(404, "Stock move not found.", "حركة المخزن غير موجودة.")
  }
  const move = data[0] as JobStockMove
  await logEvent(db, { jobId: Number(move.job_id), actor, action: "stock_move_refused", details: { move_id: move.id, kind: move.kind, ...(why ? { reason: why } : {}) } })
  return { ok: true, move }
}

/** After a confirmed «مش موجود», the manager checked the stock count: it leaves «يحتاج انتباه». */
export async function markCountChecked(db: any, actor: Actor, moveId: number): Promise<Ok | Fail> {
  const { data, error } = await db
    .from("job_order_stock_moves")
    .update({ count_checked_by: actor.id, count_checked_at: new Date().toISOString() })
    .eq("id", moveId)
    .eq("kind", "missing")
    .eq("state", "confirmed")
    .is("count_checked_at", null)
    .select("*")
  if (error) return dbFail(error)
  if (!data || data.length === 0) return fail(409, "There is no stock count to check on this move.", "لا يوجد عدّ مخزن للمراجعة في هذه الحركة.")
  const move = data[0] as JobStockMove
  await logEvent(db, { jobId: Number(move.job_id), actor, action: "stock_count_checked", details: { move_id: move.id, product_id: move.product_id } })
  return { ok: true, move }
}

export type CountToCheck = { moveId: number; jobId: number; jobNumber: string; productId: number; name: string; quantity: number }

/** Confirmed «مش موجود» moves whose stock count is not checked yet (on any job, closed or not). A missing A2b table reads as none. */
export async function stockCountsToCheck(db: any): Promise<CountToCheck[]> {
  const moves = (
    await readOptional<JobStockMove>(
      db.from("job_order_stock_moves").select("*").eq("kind", "missing").eq("state", "confirmed").is("count_checked_at", null).order("id", { ascending: true }),
    )
  )
  if (moves.length === 0) return []
  // a stock problem whatever happens to the job: closed and cancelled jobs stay listed (only the late number skips them)
  const jobs = must<any>(await db.from("job_orders").select("id, job_number").in("id", [...new Set(moves.map((m) => Number(m.job_id)))]), "jobs")
  const number = new Map<number, string>(jobs.map((j) => [Number(j.id), String(j.job_number ?? "")]))
  const names = await reservationNames(db, moves.map((m) => m.reservation_id).filter((x): x is number => x != null))
  return moves.map((m) => ({
    moveId: Number(m.id),
    jobId: Number(m.job_id),
    jobNumber: number.get(Number(m.job_id)) ?? "",
    productId: Number(m.product_id),
    name: names.get(Number(m.reservation_id)) ?? `#${m.product_id}`,
    quantity: Number(m.quantity),
  }))
}

/** Reservation id -> the quote line name it was made for. */
async function reservationNames(db: any, reservationIds: number[]): Promise<Map<number, string>> {
  const out = new Map<number, string>()
  if (reservationIds.length === 0) return out
  const res = must<any>(await db.from("job_order_reservations").select("id, quote_line_id").in("id", [...new Set(reservationIds)]), "reservations")
  const lineIds = [...new Set(res.map((r) => r.quote_line_id).filter((x) => x != null).map(Number))]
  const lines = lineIds.length ? must<any>(await db.from("job_order_quote_lines").select("id, name").in("id", lineIds), "quote lines") : []
  const lineName = new Map<number, string>(lines.map((l) => [Number(l.id), String(l.name ?? "")]))
  for (const r of res) if (r.quote_line_id != null && lineName.get(Number(r.quote_line_id))) out.set(Number(r.id), lineName.get(Number(r.quote_line_id))!)
  return out
}

export type PanelReservation = { id: number; productId: number; name: string; quantity: number; state: Reservation["state"]; returnable: number; open: boolean }
export type PanelMove = Omit<JobStockMove, "unit_cost" | "inventory_id"> & { name: string }
export type StockMovesPanel = { reservations: PanelReservation[]; moves: PanelMove[] }

/** For the order page: the job's reserved / taken parts and its stock moves, newest first. No cost. A failed read throws. */
export async function stockMovesPanel(db: any, jobId: number): Promise<StockMovesPanel> {
  const reservations = (await readOptional<Reservation>(db.from("job_order_reservations").select("*").eq("job_id", jobId))).filter((r) => r.state !== "released")
  const moves = await readOptional<JobStockMove>(db.from("job_order_stock_moves").select("*").eq("job_id", jobId).order("id", { ascending: false }))
  const names = await reservationNames(db, [...reservations.map((r) => Number(r.id)), ...moves.map((m) => m.reservation_id).filter((x): x is number => x != null)])
  const nameOf = (reservationId: number | null, productId: number) => (reservationId != null ? names.get(Number(reservationId)) : undefined) ?? `#${productId}`
  const panelReservations = reservations
    .sort((a, b) => Number(a.id) - Number(b.id))
    .map((r) => {
      const mine = moves.filter((m) => Number(m.reservation_id) === Number(r.id))
      const take = mine.find((m) => m.kind === "take" && m.state === "confirmed")
      const returned = mine.filter((m) => m.kind === "return" && (m.state === "confirmed" || m.state === "to_check")).reduce((s, m) => s + Number(m.quantity), 0)
      return {
        id: Number(r.id),
        productId: Number(r.product_id),
        name: nameOf(r.id, r.product_id),
        quantity: Number(r.quantity),
        state: r.state,
        returnable: take ? Math.max(Number(take.quantity) - returned, 0) : 0,
        open: mine.some((m) => m.state === "to_check"),
      }
    })
  const panelMoves = moves.map(({ unit_cost: _c, inventory_id: _i, ...m }) => ({ ...m, name: nameOf(m.reservation_id, m.product_id) }))
  return { reservations: panelReservations, moves: panelMoves }
}
