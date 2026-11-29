// Reading the worker's handwritten job slip (phase A1). The reading is only a draft: nothing on it counts until the
// manager confirms it (confirmVisit). Mirrors lib/maintenance-photos.ts, which stays untouched.
import { readPhoto, type PhotoRequest } from "../photo-reader"
import { handNumber } from "../maintenance-photos"
import { MAX_VISIT_WORKERS, ZONES, type PartState, type SlipRead, type VisitResult, type Zone } from "./types"

const RESULTS: VisitResult[] = ["fixed", "needs_parts", "another_visit"]
const ARABIC_DIGITS = "٠١٢٣٤٥٦٧٨٩"
const latin = (v: string) => v.replace(/[٠-٩]/g, (d) => String(ARABIC_DIGITS.indexOf(d)))
const text = (v: unknown, max: number) => String(v ?? "").trim().slice(0, max)
const code = (v: unknown) => latin(String(v ?? "")).replace(/\s+/g, "").toUpperCase().slice(0, 50)

/** "9:10", "٩:١٠" or "09:10:00" -> "09:10"; anything that is not a 24h time -> null. */
export function cleanTime(value: unknown): string | null {
  const m = latin(String(value ?? "").trim()).match(/^(\d{1,2})[:.](\d{2})(?::\d{2})?$/)
  if (!m) return null
  const h = Number(m[1])
  const min = Number(m[2])
  return h < 24 && min < 60 ? `${String(h).padStart(2, "0")}:${m[2]}` : null
}

/** The AI answer, made safe. Every field may end up empty or null. */
export function normalizeSlipRead(raw: unknown): SlipRead {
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
    job_number: code(r.jobNumber),
    visit_date: text(r.date, 20),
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
    unsure: (Array.isArray(r.unsure) ? r.unsure : []).map((u) => text(u, 40)).filter(Boolean).slice(0, 20),
  }
}

export function slipReadRequest(image: string, mediaType: string): PhotoRequest {
  return {
    tag: "[job-slip]",
    system:
      "You copy a handwritten maintenance job slip from an Egyptian workshop into JSON. The writing is mostly Arabic. " +
      "Copy exactly what is written; never invent a name, a number, a time or a part. Leave a field empty when you cannot read it.",
    text:
      "Return: slipNumber (the number printed on the slip, e.g. MH-0123), jobNumber (the job number if written, e.g. JOB-2026-0118), " +
      "date as written, customerName, branch, machine, workers (the workers' names as written, at most 4), " +
      "zone (near, medium, far or outside_cairo, only if it is marked), arrived and finished (24-hour HH:MM), " +
      "found (what the worker found), workDone (what was done), parts (name, quantity, state needed or installed), " +
      "result (fixed, needs_parts or another_visit) and customerSignedName. " +
      "unsure: a list of the field names you are not sure of.",
    image,
    mediaType,
    claudeMs: 100_000,
    jsonShape:
      '{"slipNumber":"MH-0123","jobNumber":"JOB-2026-0118","date":"30/11","customerName":"...","branch":"...","machine":"...",' +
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
    const answer = await readPhoto<unknown>(slipReadRequest(base64, mediaType))
    if (answer.ok && answer.data) data = normalizeSlipRead(answer.data)
    else if (!answer.ok) console.error(`[job-slip] draft ${draftId}: not read (${answer.kind})`)
  } catch (error) {
    console.error(`[job-slip] draft ${draftId}: reading failed`, error)
  }
  const { error } = await db
    .from("job_order_slip_drafts")
    .update({ read_status: data && hasContent(data) ? "done" : "failed", read_data: data })
    .eq("id", draftId)
  if (error) console.error(`[job-slip] draft ${draftId}: could not save the reading`, error.message)
}
