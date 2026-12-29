// What the CEO changes on the attendance pages (spec 2026-12-22 §5.4). Scans are never deleted: a wrong one is
// cancelled with a reason; a forgotten one is added by hand with a reason.
import { hashSecret, newSecret } from "../maintenance-photos"
import { cairoParts, cairoWallToDate } from "./time"
import { runMonthAction } from "./months"
import { runAdvanceAction } from "./advances"
import { casualRefusal } from "./leave"
import { suggestedHolidays } from "./holidays"
import { runTripAction, TRAVEL_KINDS } from "./trip-actions"

export type ActionResult = { ok: true; [k: string]: unknown } | { ok: false; status: number; error: string }

const fail = (status: number, error: string): ActionResult => ({ ok: false, status, error })
const id = (v: unknown) => {
  const n = Number(v)
  return Number.isInteger(n) && n > 0 ? n : null
}
const DAY = /^\d{4}-\d{2}-\d{2}$/
const realDay = (d: string) => DAY.test(d) && !Number.isNaN(Date.parse(`${d}T00:00:00Z`)) && new Date(`${d}T00:00:00Z`).toISOString().slice(0, 10) === d
/** `days` (picked on the calendar, owner 2026-12-29: 1 to 62 real days, repeats dropped, in order) or the one `day`. */
function dayList(body: any): string[] | null {
  const raw: unknown[] = Array.isArray(body?.days) ? body.days : [body?.day]
  const days = [...new Set(raw.map((d) => String(d ?? "")))].sort()
  return days.length >= 1 && days.length <= 62 && days.every(realDay) ? days : null
}
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max)
export const NOTE_KINDS = ["annual", "casual", "sick", "permission", "mission", "excused", "extra"]

async function employeeExists(db: any, employeeId: number) {
  const { data } = await db.from("hr_employees").select("employee_id").eq("employee_id", employeeId).maybeSingle()
  return !!data
}

/** Attendance counts from the day the first device is approved or the first link is made (the CEO can move it). */
async function startCounting(db: any, now: Date, actor: number | null) {
  const { data } = await db.from("attendance_settings").select("key").eq("key", "count_from").maybeSingle()
  if (data) return null
  const { error } = await db
    .from("attendance_settings")
    .insert({ key: "count_from", value: cairoParts(now).day, updated_by: actor, updated_at: now.toISOString() })
  return error ? fail(500, error.message) : null
}

/** `ceo`: the caller is the CEO (attendanceCeo); approving or reopening a month, the bonus amount and salary advances need it. */
export async function runAction(db: any, body: any, actor: number | null, origin: string, now: Date, ceo = false): Promise<ActionResult> {
  const action = String(body?.action ?? "")
  const stamp = now.toISOString()
  const monthResult =
    (await runMonthAction(db, body, actor, now, ceo)) ?? (await runAdvanceAction(db, body, actor, now, ceo)) ?? (await runTripAction(db, body, actor, now, ceo))
  if (monthResult) return monthResult

  if (action === "approve_device" || action === "device_status") {
    const deviceId = id(body.device_id)
    if (!deviceId) return fail(400, "device")
    const status = action === "approve_device" ? "active" : body.status === "off" ? "off" : "active"
    const patch: Record<string, unknown> = { status }
    if (status === "active") Object.assign(patch, { approved_by: actor, approved_at: stamp })
    if (body.name !== undefined) patch.name = text(body.name, 80) || null
    const { data, error } = await db.from("attendance_devices").update(patch).eq("id", deviceId).select("id")
    if (error) return fail(500, error.message)
    if (!data?.length) return fail(404, "device")
    if (status === "active") {
      const failed = await startCounting(db, now, actor)
      if (failed) return failed
    }
    return { ok: true }
  }

  if (action === "save_profile") {
    const employeeId = id(body.employee_id)
    if (!employeeId || !(await employeeExists(db, employeeId))) return fail(400, "employee")
    const pin = body.device_pin === null || body.device_pin === "" || body.device_pin === undefined ? null : String(body.device_pin).trim()
    if (pin !== null && !/^[0-9]{1,9}$/.test(pin)) return fail(400, "pin")
    if (pin !== null) {
      const { data: taken } = await db.from("attendance_profiles").select("employee_id").eq("device_pin", pin).maybeSingle()
      if (taken && Number(taken.employee_id) !== employeeId) return fail(409, "pin_taken")
    }
    const workGroup = body.work_group === "field" ? "field" : "office"
    const { error } = await db
      .from("attendance_profiles")
      .upsert({ employee_id: employeeId, device_pin: pin, work_group: workGroup, updated_at: stamp }, { onConflict: "employee_id" })
    if (error) return fail(500, error.message)
    // scans already received under this number now belong to the employee
    if (pin !== null) {
      const { error: fillError } = await db
        .from("attendance_punches")
        .update({ employee_id: employeeId })
        .eq("device_pin", pin)
        .eq("source", "device")
        .is("employee_id", null)
      if (fillError) return fail(500, fillError.message)
    }
    return { ok: true }
  }

  if (action === "make_link" || action === "stop_link") {
    const employeeId = id(body.employee_id)
    if (!employeeId || !(await employeeExists(db, employeeId))) return fail(400, "employee")
    if (action === "stop_link") {
      const { error } = await db.from("attendance_profiles").update({ link_active: false, updated_at: stamp }).eq("employee_id", employeeId)
      return error ? fail(500, error.message) : { ok: true }
    }
    // a new link replaces the old one; only its fingerprint is kept, so the address is shown this once
    const secret = newSecret()
    const { data: existing } = await db.from("attendance_profiles").select("employee_id").eq("employee_id", employeeId).maybeSingle()
    const patch = { link_secret_hash: hashSecret(secret), link_active: true, link_made_at: stamp, updated_at: stamp }
    const { error } = existing
      ? await db.from("attendance_profiles").update(patch).eq("employee_id", employeeId)
      : await db.from("attendance_profiles").insert({ employee_id: employeeId, work_group: "field", ...patch })
    if (error) return fail(500, error.message)
    const failed = await startCounting(db, now, actor)
    if (failed) return failed
    return { ok: true, url: `${origin}/a/${secret}` }
  }

  if (action === "add_punch") {
    const employeeId = id(body.employee_id)
    if (!employeeId || !(await employeeExists(db, employeeId))) return fail(400, "employee")
    const day = String(body.day ?? "")
    const time = String(body.time ?? "")
    const at = DAY.test(day) && /^\d{2}:\d{2}$/.test(time) ? cairoWallToDate(`${day} ${time}:00`) : null
    if (!at) return fail(400, "time")
    if (at.getTime() > now.getTime()) return fail(400, "future")
    const direction = body.direction === "in" || body.direction === "out" ? body.direction : null
    if (!direction) return fail(400, "direction")
    const reason = text(body.reason, 300)
    if (!reason) return fail(400, "reason")
    const { error } = await db
      .from("attendance_punches")
      .insert({ source: "manual", employee_id: employeeId, punched_at: at.toISOString(), direction, made_by: actor, reason })
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "cancel_punch") {
    const punchId = id(body.punch_id)
    const reason = text(body.reason, 300)
    if (!punchId) return fail(400, "punch")
    if (!reason) return fail(400, "reason")
    const { data, error } = await db
      .from("attendance_punches")
      .update({ cancelled_at: stamp, cancelled_by: actor, cancel_reason: reason })
      .eq("id", punchId)
      .is("cancelled_at", null)
      .select("id")
    if (error) return fail(500, error.message)
    return data?.length ? { ok: true } : fail(404, "punch")
  }

  if (action === "add_note") {
    const employeeId = id(body.employee_id)
    if (!employeeId || !(await employeeExists(db, employeeId))) return fail(400, "employee")
    const days = dayList(body)
    if (!days) return fail(400, "day")
    const kind = String(body.kind ?? "")
    if (!NOTE_KINDS.includes(kind)) return fail(400, "kind")
    const minutes = body.minutes === undefined || body.minutes === null || body.minutes === "" ? null : Number(body.minutes)
    if (minutes !== null && (!Number.isInteger(minutes) || minutes <= 0 || minutes > 24 * 60)) return fail(400, "minutes")
    if (kind === "extra" && minutes === null) return fail(400, "minutes")
    if (kind === "casual") {
      const { data: casual, error: casualError } = await db
        .from("attendance_day_notes")
        .select("day, cancelled_at")
        .eq("employee_id", employeeId)
        .eq("kind", "casual")
        .gte("day", `${Number(days[0].slice(0, 4)) - 1}-12-01`)
        .lte("day", `${days[days.length - 1].slice(0, 4)}-12-31`)
      if (casualError) return fail(500, casualError.message)
      // each new day is checked with the ones before it: one refused day saves none of them
      const taken = (casual ?? []).filter((n: any) => !n.cancelled_at).map((n: any) => String(n.day))
      for (const day of days) {
        const refused = casualRefusal(day, taken)
        if (refused) return fail(400, refused)
        taken.push(day)
      }
    }
    const note = text(body.note, 300) || null
    const { error } = await db
      .from("attendance_day_notes")
      .insert(days.map((day) => ({ employee_id: employeeId, day, kind, minutes, note, made_by: actor })))
    return error ? fail(500, error.message) : { ok: true, saved: days.length }
  }

  if (action === "cancel_note") {
    const noteId = id(body.note_id)
    if (!noteId) return fail(400, "note")
    // a trip decision changes pay: only the CEO undoes it
    if (!ceo) {
      const { data: note } = await db.from("attendance_day_notes").select("kind").eq("id", noteId).maybeSingle()
      if (note && TRAVEL_KINDS.includes(String(note.kind))) return fail(403, "ceo_only")
    }
    const { data, error } = await db
      .from("attendance_day_notes")
      .update({ cancelled_at: stamp, cancelled_by: actor })
      .eq("id", noteId)
      .is("cancelled_at", null)
      .select("id")
    if (error) return fail(500, error.message)
    return data?.length ? { ok: true } : fail(404, "note")
  }

  if (action === "add_holiday") {
    const days = dayList(body)
    if (!days) return fail(400, "day")
    const name = text(body.name, 80)
    if (!name) return fail(400, "name")
    const { error } = await db.from("attendance_holidays").upsert(days.map((day) => ({ day, name, made_by: actor })), { onConflict: "day" })
    return error ? fail(500, error.message) : { ok: true, saved: days.length }
  }

  if (action === "remove_holiday") {
    const day = String(body.day ?? "")
    if (!DAY.test(day)) return fail(400, "day")
    const { error } = await db.from("attendance_holidays").delete().eq("day", day)
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "add_suggested_holidays") {
    const year = Number(body.year)
    if (!Number.isInteger(year) || year < 2020 || year > 2100) return fail(400, "year")
    const rows = suggestedHolidays(year).map((h) => ({ ...h, made_by: actor }))
    // never overwrites a day the CEO already set
    const { error } = await db.from("attendance_holidays").upsert(rows, { onConflict: "day", ignoreDuplicates: true })
    return error ? fail(500, error.message) : { ok: true, added: rows.length }
  }

  if (action === "set_leave_opening") {
    const employeeId = id(body.employee_id)
    if (!employeeId || !(await employeeExists(db, employeeId))) return fail(400, "employee")
    const year = Number(body.year)
    const days = Number(body.days)
    if (!Number.isInteger(year) || year < 2000 || year > 2100) return fail(400, "year")
    if (!Number.isFinite(days) || days < 0 || days > 120 || Math.round(days * 2) !== days * 2) return fail(400, "days")
    const { error } = await db
      .from("attendance_leave_opening")
      .upsert({ employee_id: employeeId, year, days, note: text(body.note, 200) || null, updated_by: actor, updated_at: stamp }, { onConflict: "employee_id,year" })
    return error ? fail(500, error.message) : { ok: true }
  }

  if (action === "set_count_from") {
    const day = String(body.day ?? "")
    if (!DAY.test(day)) return fail(400, "day")
    if (day > cairoParts(now).day) return fail(400, "future")
    const { error } = await db
      .from("attendance_settings")
      .upsert({ key: "count_from", value: day, updated_by: actor, updated_at: stamp }, { onConflict: "key" })
    return error ? fail(500, error.message) : { ok: true }
  }

  return fail(400, "action")
}
