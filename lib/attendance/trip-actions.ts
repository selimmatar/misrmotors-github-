// The CEO's trip-time actions (spec 2026-12-23-attendance-trip-time-design.md): approve or refuse a field day's trip
// time, and set the office pin and the formula in Setup. Both change pay, so both are the CEO's alone.
import { cairoParts } from "./time"
import { OUTSIDE_KM_DEFAULT, parseOffice, type Point } from "./trip"

type Result = { ok: true; [k: string]: unknown } | { ok: false; status: number; error: string }
const fail = (status: number, error: string): Result => ({ ok: false, status, error })
const DAY = /^\d{4}-\d{2}-\d{2}$/
export const TRAVEL_KINDS = ["travel", "travel_no"]

/** Google Maps share links: the short link is followed (only to Google Maps addresses) to the pin it opens. */
const MAPS_HOSTS = new Set(["maps.app.goo.gl", "goo.gl", "maps.google.com", "www.google.com", "google.com"])
export async function resolveMapsLink(link: string, fetcher: typeof fetch = fetch): Promise<Point | null> {
  let current = link.trim()
  for (let hop = 0; hop < 4; hop++) {
    let url: URL
    try {
      url = new URL(current)
    } catch {
      return null
    }
    if (url.protocol !== "https:" || !MAPS_HOSTS.has(url.hostname)) return null
    const point = parseOffice(current)
    if (point) return point
    try {
      const res = await fetcher(current, { redirect: "manual", signal: AbortSignal.timeout(5000) })
      const next = res.headers.get("location")
      if (!next) return null
      current = new URL(next, current).toString()
    } catch {
      return null
    }
  }
  return null
}

export async function runTripAction(
  db: any,
  body: any,
  actor: number | null,
  now: Date,
  ceo: boolean,
  resolve: (link: string) => Promise<Point | null> = resolveMapsLink,
): Promise<Result | null> {
  const action = String(body?.action ?? "")
  if (action !== "trip_decide" && action !== "set_trip") return null
  if (!ceo) return fail(403, "ceo_only")
  const stamp = now.toISOString()

  if (action === "trip_decide") {
    const employeeId = Number(body.employee_id)
    if (!Number.isInteger(employeeId) || employeeId <= 0) return fail(400, "employee")
    const { data: emp } = await db.from("hr_employees").select("employee_id").eq("employee_id", employeeId).maybeSingle()
    if (!emp) return fail(400, "employee")
    const day = String(body.day ?? "")
    if (!DAY.test(day)) return fail(400, "day")
    if (day > cairoParts(now).day) return fail(400, "future")
    const decision = String(body.decision ?? "")
    if (!["approved", "refused", "undo"].includes(decision)) return fail(400, "decision")
    // the day's earlier decision is cancelled (kept, never deleted), then the new one is written
    const { error: cancelError } = await db
      .from("attendance_day_notes")
      .update({ cancelled_at: stamp, cancelled_by: actor })
      .eq("employee_id", employeeId)
      .eq("day", day)
      .in("kind", TRAVEL_KINDS)
      .is("cancelled_at", null)
    if (cancelError) return fail(500, cancelError.message)
    if (decision === "undo") return { ok: true }
    const note = String(body.note ?? "").trim().slice(0, 300) || null
    const { error } = await db
      .from("attendance_day_notes")
      .insert({ employee_id: employeeId, day, kind: decision === "approved" ? "travel" : "travel_no", minutes: null, note, made_by: actor })
    return error ? fail(500, error.message) : { ok: true }
  }

  // set_trip: the office pin ("lat,lng" or a Google Maps link), the formula (minutes + minutes per km) and where
  // outside Cairo starts (km from the office; not sent = the default)
  const base = Number(body.base_minutes)
  const perKm = Number(body.per_km)
  const outsideKm = body.outside_km === undefined || body.outside_km === null || body.outside_km === "" ? OUTSIDE_KM_DEFAULT : Number(body.outside_km)
  if (!Number.isFinite(base) || base < 0 || base > 120 || !Number.isFinite(perKm) || perKm < 0 || perKm > 30) return fail(400, "formula")
  if (!Number.isFinite(outsideKm) || outsideKm < 10 || outsideKm > 1000) return fail(400, "formula")
  const typed = String(body.office ?? "").trim().slice(0, 500)
  const office = parseOffice(typed) ?? (typed ? await resolve(typed) : null)
  if (!office) return fail(400, "office")
  const rows = [
    { key: "office_location", value: `${office.lat},${office.lng}` },
    { key: "trip_formula", value: `${base},${perKm},${outsideKm}` },
  ].map((r) => ({ ...r, updated_by: actor, updated_at: stamp }))
  const { error } = await db.from("attendance_settings").upsert(rows, { onConflict: "key" })
  return error ? fail(500, error.message) : { ok: true, office, baseMinutes: base, perKm, outsideKm }
}
