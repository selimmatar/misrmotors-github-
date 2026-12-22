// The receiver for the fingerprint/face device (ZKTeco "ADMS" push, spec 2026-12-22 §5.1). The device calls
// https://<site>/iclock/... by itself: a handshake, the check-ins (table=ATTLOG), user names (OPERLOG/USERINFO) and a
// poll for commands every few seconds. It is identified by its serial number (SN): an unknown device is recorded as
// "pending" and gets no OK until the CEO approves it, so it keeps its check-ins and sends them again later.
// The device only deletes what it sent after "OK", so OK is answered only once the check-ins are stored.
import { cairoWallToDate } from "./time"

export const MISSING_TABLE_CODES = ["42P01", "PGRST205"]
export const isMissingTable = (error: any) =>
  MISSING_TABLE_CODES.includes(String(error?.code ?? "")) || /does not exist|could not find the table/i.test(String(error?.message ?? ""))

export interface IclockRequest {
  method: string
  /** the path after /iclock/, lower case, without ".aspx" (cdata, getrequest, devicecmd, registry, ping …) */
  path: string
  query: URLSearchParams
  body: string
  now: Date
}
export interface IclockReply {
  status: number
  body: string
}

const RAW_BODY_LIMIT = 4000
const RAW_KEEP_DAYS = 30
const SEEN_EVERY_MS = 60_000

/** The handshake answer: which data to send and how often to call (Delay = seconds between command polls). */
export function handshake(serial: string): string {
  return [
    `GET OPTION FROM: ${serial}`,
    "ATTLOGStamp=None",
    "OPERLOGStamp=9999",
    "ATTPHOTOStamp=None",
    "ErrorDelay=30",
    "Delay=30",
    "TransTimes=00:00;14:05",
    "TransInterval=1",
    "TransFlag=TransData AttLog OpLog EnrollUser ChgUser",
    "Realtime=1",
    "Encrypt=None",
  ].join("\n")
}

export interface AttLine {
  pin: string
  wall: string
  at: Date
  status: number | null
  verify: number | null
}

/** Check-in lines "PIN<TAB>YYYY-MM-DD HH:MM:SS<TAB>status<TAB>verify…"; unreadable lines are skipped, never guessed. */
export function parseAttlog(body: string): { lines: AttLine[]; skipped: number; total: number } {
  const lines: AttLine[] = []
  let skipped = 0
  let total = 0
  for (const raw of body.split(/\r?\n/)) {
    if (!raw.trim()) continue
    total += 1
    const parts = raw.split("\t").map((p) => p.trim())
    const pin = parts[0] ?? ""
    const wall = parts[1] ?? ""
    const at = /^[0-9]{1,9}$/.test(pin) ? cairoWallToDate(wall) : null
    if (!at) {
      skipped += 1
      continue
    }
    const num = (v: string | undefined) => (v !== undefined && /^-?\d+$/.test(v) ? Number(v) : null)
    lines.push({ pin, wall, at, status: num(parts[2]), verify: num(parts[3]) })
  }
  return { lines, skipped, total }
}

/** Names from "USER PIN=1<TAB>Name=Ali<TAB>…" lines (OPERLOG or USERINFO tables). */
export function parseUsers(body: string): { pin: string; name: string }[] {
  const out: { pin: string; name: string }[] = []
  for (const raw of body.split(/\r?\n/)) {
    const line = raw.replace(/^USER\s+/i, "")
    if (!/(^|\t)PIN=/i.test(line)) continue
    const fields: Record<string, string> = {}
    for (const part of line.split("\t")) {
      const eq = part.indexOf("=")
      if (eq > 0) fields[part.slice(0, eq).trim().toLowerCase()] = part.slice(eq + 1).trim()
    }
    const pin = fields.pin ?? ""
    if (/^[0-9]{1,9}$/.test(pin)) out.push({ pin, name: (fields.name ?? "").slice(0, 120) })
  }
  return out
}

const text = (status: number, body: string): IclockReply => ({ status, body })

async function logRaw(db: any, req: IclockRequest, serial: string, status: number) {
  try {
    await db.from("attendance_raw_requests").insert({
      serial_no: serial.slice(0, 64) || null,
      method: req.method,
      path: req.path.slice(0, 200),
      query: req.query.toString().slice(0, 1000),
      body: req.body.slice(0, RAW_BODY_LIMIT),
      reply_status: status,
    })
    // keep 30 days: pruned now and then, never in the way of the answer
    if (Math.random() < 0.02) {
      const cutoff = new Date(req.now.getTime() - RAW_KEEP_DAYS * 86400000).toISOString()
      await db.from("attendance_raw_requests").delete().lt("created_at", cutoff)
    }
  } catch {
    // the log is a help for setup day only; it never changes the device's answer
  }
}

/** One request from a device: stores what it sent and returns the plain-text answer. */
export async function handleIclock(db: any, req: IclockRequest): Promise<IclockReply> {
  const serial = String(req.query.get("SN") ?? req.query.get("sn") ?? "").trim()
  const isPoll = req.path === "getrequest"
  const reply = async (r: IclockReply, log = true) => {
    if (log) await logRaw(db, req, serial, r.status)
    return r
  }
  if (!serial || serial.length > 64 || !/^[A-Za-z0-9_-]+$/.test(serial)) return reply(text(400, "ERROR: no serial number"))

  let device: any
  try {
    const { data, error } = await db.from("attendance_devices").select("id, status, last_seen_at").eq("serial_no", serial).maybeSingle()
    if (error) {
      // tables not applied yet: the device keeps its check-ins and tries again later
      if (isMissingTable(error)) return text(503, "ERROR: not ready")
      throw new Error(error.message)
    }
    device = data
    if (!device) {
      const { data: made, error: addError } = await db
        .from("attendance_devices")
        .insert({ serial_no: serial, status: "pending", last_seen_at: req.now.toISOString() })
        .select("id, status, last_seen_at")
        .single()
      if (addError) throw new Error(addError.message)
      device = made
    }
  } catch (error: any) {
    console.error("[iclock] device lookup:", error?.message || error)
    return reply(text(500, "ERROR"))
  }

  const seenAt = Date.parse(String(device.last_seen_at ?? ""))
  if (!Number.isFinite(seenAt) || req.now.getTime() - seenAt > SEEN_EVERY_MS) {
    await Promise.resolve(db.from("attendance_devices").update({ last_seen_at: req.now.toISOString() }).eq("id", device.id)).catch(
      () => undefined,
    )
  }
  if (device.status === "off") return reply(text(403, "ERROR: device off"), !isPoll)

  const method = req.method.toUpperCase()
  // a device waiting for the CEO still gets the handshake (it shows as connected), but its check-ins get no OK, so
  // the device keeps them and sends them again once approved
  if (req.path === "cdata" && method === "GET") return reply(text(200, handshake(serial)))
  if (isPoll) return reply(text(200, "OK"), false)
  if (req.path !== "cdata" || method !== "POST") return reply(text(200, "OK"))
  if (device.status !== "active") return reply(text(503, "ERROR: device not approved"))

  const table = String(req.query.get("table") ?? "").toUpperCase()
  if (table === "ATTLOG") {
    const parsed = parseAttlog(req.body)
    if (parsed.lines.length) {
      try {
        const pins = [...new Set(parsed.lines.map((l) => l.pin))]
        const { data: profiles, error: profileError } = await db
          .from("attendance_profiles")
          .select("employee_id, device_pin")
          .in("device_pin", pins)
        if (profileError) throw new Error(profileError.message)
        const byPin = new Map<string, number>((profiles ?? []).map((p: any) => [String(p.device_pin), Number(p.employee_id)]))
        const rows = parsed.lines.map((l) => ({
          source: "device",
          device_id: device.id,
          device_pin: l.pin,
          employee_id: byPin.get(l.pin) ?? null,
          punched_at: l.at.toISOString(),
          device_status: l.status,
          verify_type: l.verify,
        }))
        // a resent batch is stored once (unique device + number + time)
        const { error } = await db.from("attendance_punches").upsert(rows, { onConflict: "device_id,device_pin,punched_at", ignoreDuplicates: true })
        if (error) throw new Error(error.message)
      } catch (error: any) {
        console.error("[iclock] check-ins not stored:", error?.message || error)
        return reply(text(500, "ERROR"))
      }
    }
    return reply(text(200, `OK: ${parsed.total}`))
  }
  if (table === "OPERLOG" || table === "USERINFO") {
    const users = parseUsers(req.body)
    if (users.length) {
      const now = req.now.toISOString()
      await Promise.resolve(
        db
          .from("attendance_device_users")
          .upsert(users.map((u) => ({ device_id: device.id, device_pin: u.pin, name: u.name || null, updated_at: now })), {
            onConflict: "device_id,device_pin",
          }),
      ).catch(() => undefined)
    }
    return reply(text(200, "OK"))
  }
  return reply(text(200, "OK"))
}
