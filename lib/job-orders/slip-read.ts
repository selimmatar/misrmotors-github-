// Reading the worker's handwritten job slip (phase A1). The reading is only a draft: nothing on it counts until the
// manager confirms it (confirmVisit). Mirrors lib/maintenance-photos.ts, which stays untouched.
import { readPhoto, type PhotoRequest } from "../photo-reader"
import { handNumber } from "../maintenance-photos"
import { unsureFields } from "./unsure"
import { MAX_VISIT_WORKERS, ZONES, type PartState, type SlipRead, type VisitResult, type Zone } from "./types"

const RESULTS: VisitResult[] = ["fixed", "needs_parts", "another_visit"]
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
/** Arabic-Indic digits (٠-٩) -> Latin digits; also used by confirmVisit for the typed slip number. */
export const latin = (v: string) => v.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max)
const code = (v: unknown) => latin(String(v ?? "")).replace(/\s+/g, "").toUpperCase().slice(0, 50)

/** The earlier slip in «متابعة لتقرير رقم» as a full slip number. Workers often write only the digits ("4"): those take
 *  this slip's own letters, so on B-0015 "4" is B-0004; "b4" and "B-4" become B-0004 too. Anything else stays as written. */
export function fullSlipNumber(written: unknown, ownSlipNumber: unknown): string | null {
  const w = code(written)
  if (!w) return null
  const pad = (n: string) => n.padStart(4, "0")
  const own = code(ownSlipNumber).match(/^([A-Z]{1,4})-\d+$/)
  let m = w.match(/^(\d{1,4})$/)
  if (m) return own ? `${own[1]}-${pad(m[1])}` : w
  m = w.match(/^([A-Z]{1,4})-?(\d{1,4})$/)
  return m ? `${m[1]}-${pad(m[2])}` : w
}

/** "9:10", "٩:١٠" or "09:10:00" -> "09:10"; anything that is not a 24h time -> null. */
export function cleanTime(value: unknown): string | null {
  const m = latin(String(value ?? "").trim()).match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null
}

const validIso = (y: number, m: number, d: number) => {
  const t = new Date(Date.UTC(y, m - 1, d))
  return t.getUTCFullYear() === y && t.getUTCMonth() === m - 1 && t.getUTCDate() === d
}

/**
 * A date as the worker wrote it ("30/11", "٣٠/١١/٢٠٢٦", "30-11-26", or already ISO) -> "YYYY-MM-DD", else null.
 * Day first (Egypt). When the slip has no year, `defaultYear` is used: the year the photo was received (the draft's
 * created_at). A slip written in late December and photographed in January would get the wrong year; the manager sees
 * the date on the screen and corrects it, which is then listed as a change.
 */
export function cleanSlipDate(value: unknown, defaultYear: number): string | null {
  const t = latin(String(value ?? "").trim())
  let y: number, m: number, d: number
  let x = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/)
  if (x) [y, m, d] = [Number(x[1]), Number(x[2]), Number(x[3])]
  else if ((x = t.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2}|\d{4}))?$/))) {
    d = Number(x[1])
    m = Number(x[2])
    y = x[3] ? (x[3].length === 2 ? 2000 + Number(x[3]) : Number(x[3])) : defaultYear
  } else return null
  return validIso(y, m, d) ? `${y}-${String(m).padStart(2, "0")}-${String(d).padStart(2, "0")}` : null
}

/** The AI answer, made safe. Every field may end up empty or null. `defaultYear`: see cleanSlipDate. */
export function normalizeSlipRead(raw: unknown, defaultYear: number = new Date().getFullYear()): SlipRead {
  const r = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>
  const workers = (Array.isArray(r.workers) ? r.workers : [])
    .map((w) => text(w, 80))
    .filter(Boolean)
    .slice(0, MAX_VISIT_WORKERS)
  const parts: NonNullable<SlipRead["parts"]> = []
  for (const row of Array.isArray(r.parts) ? r.parts : []) {
    if (parts.length >= 50) break
    const item = (row && typeof row === "object" ? row : {}) as Record<string, unknown>
    const name = text(item.name, 200)
    if (!name) continue
    const n = handNumber(item.quantity)
    const state = item.state === "needed" || item.state === "installed" ? (item.state as PartState) : null
    parts.push({ name, quantity: n >= 1 ? n : 1, state })
  }
  return {
    slip_number: code(r.slipNumber),
    follows_slip_number: fullSlipNumber(r.followsSlipNumber, r.slipNumber),
    job_number: code(r.jobNumber),
    visit_date: cleanSlipDate(r.date, defaultYear),
    customer_name: text(r.customerName, 200),
    branch: text(r.branch, 200),
    machine: text(r.machine, 200),
    worker_names: workers,
    zone: ZONES.includes(r.zone as Zone) ? (r.zone as Zone) : null,
    arrived_at: cleanTime(r.arrived),
    finished_at: cleanTime(r.finished),
    found: text(r.found, 2000),
    work_done: text(r.workDone, 2000),
    parts,
    result: RESULTS.includes(r.result as VisitResult) ? (r.result as VisitResult) : null,
    customer_signed_name: text(r.customerSignedName, 200),
    unsure: unsureFields((Array.isArray(r.unsure) ? r.unsure : []).map((u) => text(u, 40))).slice(0, 20),
  }
}

export function slipReadRequest(image: string, mediaType: string): PhotoRequest {
  return {
    tag: "[job-slip]",
    system:
      "You copy a handwritten maintenance job slip from an Egyptian workshop into JSON. The writing is mostly Arabic. " +
      "Copy exactly what is written; never invent a name, a number, a time or a part. Leave a field empty when you cannot read it.",
    text:
      "Return: slipNumber (the number printed on the slip in the green box: English letters, a dash and digits, e.g. MH-0123 or AK-0007; " +
      "never the handwritten number in the «متابعة لتقرير رقم» box, which is an earlier slip), " +
      "followsSlipNumber (the earlier slip number handwritten in the «متابعة لتقرير رقم» box, e.g. B-0004; empty when the box is empty), jobNumber (the job number if written, e.g. JOB-2026-0118), " +
      "date as written, customerName, branch, machine, workers (the workers' names as written, at most 4), " +
      "zone (near, medium, far or outside_cairo, only if it is marked), arrived and finished (24-hour HH:MM), " +
      "found (what the worker found), workDone (what was done), parts (name, quantity, state needed or installed), " +
      "result (fixed, needs_parts or another_visit) and customerSignedName. " +
      "unsure: a list of the field names you are not sure of.",
    image,
    mediaType,
    claudeMs: 100_000,
    jsonShape:
      '{"slipNumber":"MH-0123","followsSlipNumber":"","jobNumber":"JOB-2026-0118","date":"30/11","customerName":"...","branch":"...","machine":"...",' +
      '"workers":["محمود","أحمد"],"zone":"medium","arrived":"09:10","finished":"13:15","found":"...","workDone":"...",' +
      '"parts":[{"name":"...","quantity":"1","state":"needed"}],"result":"needs_parts","customerSignedName":"...","unsure":["arrived"]}',
  }
}

const hasContent = (d: SlipRead) =>
  Boolean(d.slip_number || d.job_number || d.found || d.work_done || d.arrived_at || d.result || (d.parts && d.parts.length) || (d.worker_names && d.worker_names.length))

/** Reads the photo and stores the result; a failed reading still leaves the draft for the manager to type. */
export async function readSlipDraft(db: any, draftId: number, base64: string, mediaType: string): Promise<void> {
  let data: SlipRead | null = null
  try {
    const { data: draft } = await db.from("job_order_slip_drafts").select("created_at").eq("id", draftId).maybeSingle()
    const received = draft?.created_at ? new Date(draft.created_at) : new Date()
    const year = Number.isNaN(received.getTime()) ? new Date().getFullYear() : received.getUTCFullYear()
    const answer = await readPhoto<unknown>(slipReadRequest(base64, mediaType))
    if (answer.ok && answer.data) data = normalizeSlipRead(answer.data, year)
    else if (!answer.ok) console.error(`[job-slip] draft ${draftId}: not read (${answer.kind})`)
  } catch (error) {
    console.error(`[job-slip] draft ${draftId}: reading failed`, error)
  }
  const { error } = await db
    .from("job_order_slip_drafts")
    .update({ read_status: data && hasContent(data) ? "done" : "failed", read_data: data })
    .eq("id", draftId)
    .eq("status", "to_check") // a slow reading never overwrites a slip the manager already confirmed or rejected
  if (error) console.error(`[job-slip] draft ${draftId}: could not save the reading`, error.message)
}
