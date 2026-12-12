"use client"
// Photos / PDFs the person attaches in an AI Assistant chat (accountant and CEO). Each file is uploaded at once
// through /api/upload (Vercel Blob, the same place receipts go); the message then carries only the links.
import { useRef, useState } from "react"
import { FileText, Loader2, Paperclip, X } from "lucide-react"

export type PendingFile = { url: string; name: string; type: string }
export type AttachLabels = { attach: string; attachMax: string; uploading: string; removeFile: string; fileFailed: string; fileType: string }

export const MAX_FILES = 3
const okType = (f: File) => f.type.startsWith("image/") || f.type === "application/pdf" || /\.pdf$/i.test(f.name)

// Phone photos are big (and iPhones may send HEIC, which the AI cannot read): a photo is redrawn as a JPEG of at
// most 1600 px before upload, which keeps it readable and well under the AI's size limit. If the browser cannot
// open the photo, it is uploaded as it is (the AI then only sees its name).
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/") || file.type === "image/gif" || typeof createImageBitmap !== "function") return file
  try {
    const bmp = await createImageBitmap(file)
    const scale = Math.min(1, 1600 / Math.max(bmp.width, bmp.height))
    const canvas = document.createElement("canvas")
    canvas.width = Math.max(1, Math.round(bmp.width * scale))
    canvas.height = Math.max(1, Math.round(bmp.height * scale))
    const ctx = canvas.getContext("2d")
    if (!ctx) return file
    ctx.drawImage(bmp, 0, 0, canvas.width, canvas.height)
    bmp.close?.()
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85))
    if (!blob) return file
    return new File([blob], `${file.name.replace(/\.[^.]*$/, "") || "photo"}.jpg`, { type: "image/jpeg" })
  } catch {
    return file
  }
}

async function upload(file: File): Promise<string | null> {
  const form = new FormData()
  form.append("file", file)
  form.append("folder", "chat-files")
  try {
    const res = await fetch("/api/upload", { method: "POST", body: form })
    const body = await res.json().catch(() => ({}))
    return res.ok && typeof body.url === "string" ? body.url : null
  } catch {
    return null
  }
}

export function useAttachments(labels: AttachLabels) {
  const [files, setFiles] = useState<PendingFile[]>([])
  const [uploading, setUploading] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const count = useRef(0)
  count.current = files.length + uploading

  const add = async (list: FileList | null) => {
    setError(null)
    const picked = Array.from(list || [])
    if (!picked.length) return
    if (picked.some((f) => !okType(f))) setError(labels.fileType)
    const room = MAX_FILES - count.current
    const wanted = picked.filter(okType)
    if (wanted.length > room) setError(labels.attachMax)
    for (const f of wanted.slice(0, Math.max(0, room))) {
      setUploading((n) => n + 1)
      const ready = await shrink(f)
      const url = await upload(ready)
      setUploading((n) => n - 1)
      if (url) setFiles((l) => [...l, { url, name: ready.name, type: ready.type || (/\.pdf$/i.test(ready.name) ? "application/pdf" : "") }])
      else setError(labels.fileFailed)
    }
  }
  const remove = (i: number) => setFiles((l) => l.filter((_, k) => k !== i))
  const clear = () => {
    setFiles([])
    setError(null)
  }
  return { files, uploading: uploading > 0, error, add, remove, clear, full: files.length + uploading >= MAX_FILES }
}

/** The 📎 button: opens the picker (camera on a phone). */
export function AttachButton({ labels, onPick, disabled }: { labels: AttachLabels; onPick: (l: FileList | null) => void; disabled?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <>
      <button
        type="button"
        onClick={() => input.current?.click()}
        disabled={disabled}
        aria-label={labels.attach}
        title={labels.attach}
        className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-muted-foreground hover:bg-muted hover:text-foreground disabled:opacity-50"
      >
        <Paperclip className="h-5 w-5" />
      </button>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf"
        multiple
        className="hidden"
        onChange={(e) => {
          onPick(e.target.files)
          e.target.value = ""
        }}
      />
    </>
  )
}

/** The files waiting to be sent, above the input. */
export function PendingFiles({ files, uploading, error, onRemove, labels }: { files: PendingFile[]; uploading: boolean; error: string | null; onRemove: (i: number) => void; labels: AttachLabels }) {
  if (!files.length && !uploading && !error) return null
  return (
    <div className="flex flex-wrap items-center gap-2 px-1 pb-2">
      {files.map((f, i) => (
        <span key={f.url} className="flex max-w-[12rem] items-center gap-1.5 rounded-lg border bg-card py-1 pe-1 ps-1.5 text-xs">
          {f.type.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.url} alt="" className="h-8 w-8 rounded object-cover" />
          ) : (
            <FileText className="h-5 w-5 shrink-0 text-destructive" aria-hidden="true" />
          )}
          <span className="truncate" dir="auto">{f.name}</span>
          <button type="button" onClick={() => onRemove(i)} aria-label={`${labels.removeFile}: ${f.name}`} className="flex h-7 w-7 shrink-0 items-center justify-center rounded hover:bg-muted">
            <X className="h-3.5 w-3.5" />
          </button>
        </span>
      ))}
      {uploading && (
        <span className="flex items-center gap-1 text-xs text-muted-foreground">
          <Loader2 className="h-3.5 w-3.5 animate-spin" /> {labels.uploading}
        </span>
      )}
      {error && <span role="alert" className="text-xs text-destructive">{error}</span>}
    </div>
  )
}

/** The files a sent message carried, inside its bubble. */
export function SentFiles({ files }: { files: PendingFile[] }) {
  return (
    <div className="mb-1 flex flex-wrap gap-1.5">
      {files.map((f) => (
        <a key={f.url} href={f.url} target="_blank" rel="noreferrer" className="block overflow-hidden rounded-lg bg-white/15">
          {f.type.startsWith("image/") ? (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={f.url} alt={f.name} className="h-28 max-w-[14rem] object-cover" />
          ) : (
            <span className="flex items-center gap-1.5 px-2 py-1.5 text-xs">
              <FileText className="h-4 w-4" aria-hidden="true" /> <span dir="auto">{f.name}</span>
            </span>
          )}
        </a>
      ))}
    </div>
  )
}
