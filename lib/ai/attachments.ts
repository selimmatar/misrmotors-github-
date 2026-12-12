// Files (photos / PDFs) a person attaches in the AI Assistant chat (owner, 2026-12-11). The file is uploaded first
// through /api/upload (Vercel Blob); the chat only carries its link. Only links from our own Blob store are accepted.

/** A file uploaded through /api/upload (Vercel Blob); nothing else is accepted as a receipt or a chat attachment. */
export const isReceiptUrl = (v: unknown) => typeof v === "string" && v.length <= 1000 && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/[^\s?#]+$/i.test(v)

/** "other": an image Claude cannot read (e.g. an iPhone HEIC photo): the model gets its name only, but it can still be the receipt */
export type ChatFile = { url: string; name: string; kind: "image" | "pdf" | "other" }

// the image types Claude reads; anything else would make the whole request fail
const CLAUDE_IMAGE = /^image\/(png|jpe?g|gif|webp)$/
const CLAUDE_IMAGE_EXT = /\.(png|jpe?g|gif|webp)$/i

export const MAX_FILES_PER_MESSAGE = 3
/** files are shown to Claude only in the last few messages; older ones become a short note (cost and speed) */
export const FILES_SHOWN_IN_LAST = 4

/** The valid files of one message (at most 3); anything not from our Blob store, or not an image / PDF, is dropped. */
export function parseFiles(raw: unknown): ChatFile[] {
  if (!Array.isArray(raw)) return []
  const out: ChatFile[] = []
  for (const f of raw) {
    if (!f || !isReceiptUrl(f.url)) continue
    const name = String(f.name || "file").replace(/[\r\n[\]]/g, " ").trim().slice(0, 80) || "file"
    const type = String(f.type || "").toLowerCase()
    const pdf = type === "application/pdf" || type === "pdf" || /\.pdf$/i.test(name) || /\.pdf$/i.test(f.url)
    if (!pdf && !(type.startsWith("image/") || type === "image" || CLAUDE_IMAGE_EXT.test(f.url))) continue
    const readable = CLAUDE_IMAGE.test(type) || (!/^image\/./.test(type) && CLAUDE_IMAGE_EXT.test(f.url))
    out.push({ url: f.url, name, kind: pdf ? "pdf" : readable ? "image" : "other" })
    if (out.length >= MAX_FILES_PER_MESSAGE) break
  }
  return out
}

/** The note that stands for files the model cannot see (older messages, or the backup AI). */
export const filesNote = (files: ChatFile[]) => (files.length ? `[Attached: ${files.map((f) => f.name).join(", ")}]` : "")

/** Claude content blocks for a message with files: the files first, then the text. */
export function claudeBlocks(text: string, files: ChatFile[]) {
  const unreadable = files.filter((f) => f.kind === "other")
  return [
    ...files.filter((f) => f.kind !== "other").map((f) => (f.kind === "pdf" ? { type: "document", source: { type: "url", url: f.url } } : { type: "image", source: { type: "url", url: f.url } })),
    { type: "text", text: unreadable.length ? `${text}\n${filesNote(unreadable)} (this file type cannot be opened here: ask for the amount and details)` : text },
  ]
}

/** YYYY-MM-DD and a real day, or null. */
export function isoDay(v: unknown): string | null {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null
  const d = new Date(`${v}T00:00:00Z`)
  return Number.isNaN(d.getTime()) || d.toISOString().slice(0, 10) !== v ? null : v
}
