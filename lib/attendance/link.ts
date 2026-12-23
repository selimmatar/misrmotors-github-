// The worker's personal check-in link /a/<secret> (spec 2026-12-22 §5.2): two buttons, "arrived" and "left". Each press
// stores the server time, the location at that moment and a live camera photo. No customer locations are kept.
import { hashSecret, isSecretShape } from "../maintenance-photos"
import { cairoParts, cairoWallToDate, hhmm } from "./time"
import { isMissingTable } from "./adms"

export const LINK_PHOTO_TYPES = ["image/jpeg", "image/png", "image/webp"]
export const LINK_PHOTO_MAX_BYTES = 5 * 1024 * 1024
/** presses one link may make in a Cairo day: far above real use, stops a leaked link filling the photo store */
export const LINK_DAILY_LIMIT = 20
/** a second press of the same button within 2 minutes is the same press (double tap, slow network) */
export const SAME_PRESS_MS = 2 * 60 * 1000

export interface LinkWorker {
  employeeId: number
  name: string
}

/** The employee behind an active link; null for an unknown, stopped or malformed link, or tables not applied yet. */
export async function findLinkWorker(db: any, secret: unknown): Promise<LinkWorker | null> {
  if (!isSecretShape(secret)) return null
  const { data, error } = await db
    .from("attendance_profiles")
    .select("employee_id, link_active")
    .eq("link_secret_hash", hashSecret(secret))
    .maybeSingle()
  if (error) {
    if (isMissingTable(error)) return null
    throw new Error(error.message)
  }
  if (!data?.link_active) return null
  const { data: emp } = await db.from("hr_employees").select("employee_id, full_name, employment_status").eq("employee_id", data.employee_id).maybeSingle()
  if (!emp || emp.employment_status === "terminated") return null
  return { employeeId: Number(data.employee_id), name: String(emp.full_name ?? "") }
}

export interface TodayPunch {
  id: number
  time: string
  direction: "in" | "out" | null
  source: string
}

/** The Cairo day's start and end as instants, for "today" lists. */
export function cairoDayRange(day: string): { from: string; to: string } {
  const from = cairoWallToDate(`${day} 00:00:00`)!
  const to = cairoWallToDate(`${day} 23:59:59`)!
  return { from: from.toISOString(), to: new Date(to.getTime() + 999).toISOString() }
}

export async function todayPunches(db: any, employeeId: number, now: Date): Promise<TodayPunch[]> {
  const { from, to } = cairoDayRange(cairoParts(now).day)
  const { data, error } = await db
    .from("attendance_punches")
    .select("id, punched_at, direction, source, cancelled_at")
    .eq("employee_id", employeeId)
    .gte("punched_at", from)
    .lte("punched_at", to)
    .order("punched_at", { ascending: true })
  if (error) throw new Error(error.message)
  return (data ?? [])
    .filter((p: any) => !p.cancelled_at)
    .map((p: any) => ({ id: Number(p.id), time: hhmm(cairoParts(new Date(p.punched_at)).minutes), direction: p.direction ?? null, source: p.source }))
}

export type PressInput = {
  direction: unknown
  lat: unknown
  lng: unknown
  accuracy: unknown
}
export type PressCheck =
  | { ok: true; direction: "in" | "out"; lat: number; lng: number; accuracy: number | null }
  | { ok: false; error: "direction" | "location" }

/** The press must say which button and carry a real location (the page refuses to send without one). */
export function checkPress(input: PressInput): PressCheck {
  const direction = input.direction === "in" || input.direction === "out" ? input.direction : null
  if (!direction) return { ok: false, error: "direction" }
  const lat = Number(input.lat)
  const lng = Number(input.lng)
  const blank = (v: unknown) => v === null || v === undefined || String(v).trim() === ""
  if (blank(input.lat) || blank(input.lng) || !Number.isFinite(lat) || !Number.isFinite(lng)) return { ok: false, error: "location" }
  if (Math.abs(lat) > 90 || Math.abs(lng) > 180 || (lat === 0 && lng === 0)) return { ok: false, error: "location" }
  const acc = Number(input.accuracy)
  const accuracy = blank(input.accuracy) || !Number.isFinite(acc) || acc < 0 ? null : Math.min(acc, 99999999)
  return { ok: true, direction, lat: Math.round(lat * 1e6) / 1e6, lng: Math.round(lng * 1e6) / 1e6, accuracy }
}

/** Before the photo is stored: the daily limit, and a repeat of the same button a moment ago (answered as done). */
export async function pressGate(
  db: any,
  employeeId: number,
  direction: "in" | "out",
  now: Date,
): Promise<{ kind: "go" } | { kind: "repeat"; time: string } | { kind: "limit" }> {
  const { from, to } = cairoDayRange(cairoParts(now).day)
  const { data, error } = await db
    .from("attendance_punches")
    .select("id, punched_at, direction")
    .eq("employee_id", employeeId)
    .eq("source", "link")
    .gte("punched_at", from)
    .lte("punched_at", to)
  if (error) throw new Error(error.message)
  const rows = data ?? []
  const recent = rows.find((r: any) => r.direction === direction && now.getTime() - Date.parse(r.punched_at) < SAME_PRESS_MS)
  if (recent) return { kind: "repeat", time: hhmm(cairoParts(new Date(recent.punched_at)).minutes) }
  if (rows.length >= LINK_DAILY_LIMIT) return { kind: "limit" }
  return { kind: "go" }
}

export async function savePress(
  db: any,
  employeeId: number,
  press: Extract<PressCheck, { ok: true }>,
  photo: { path: string; type: string },
  now: Date,
): Promise<string> {
  const { error } = await db.from("attendance_punches").insert({
    source: "link",
    employee_id: employeeId,
    punched_at: now.toISOString(),
    direction: press.direction,
    lat: press.lat,
    lng: press.lng,
    accuracy_m: press.accuracy,
    photo_path: photo.path,
    photo_type: photo.type,
  })
  if (error) throw new Error(error.message)
  return hhmm(cairoParts(now).minutes)
}
