"use client"
// The receipt picker on the payment cards. The browser's own file button shows "Choose File / no file selected"
// in the phone's language; this one speaks the screen's language (owner, 2026-12-12).
import { useRef } from "react"
import { Paperclip } from "lucide-react"

export function ReceiptPicker({ label, choose, none, fileName, onPick, small }: { label: string; choose: string; none: string; fileName?: string | null; onPick: (f: File | null) => void; small?: boolean }) {
  const input = useRef<HTMLInputElement>(null)
  return (
    <div className={`flex flex-wrap items-center gap-2 ${small ? "text-xs" : "text-sm"}`}>
      <Paperclip className={small ? "h-3.5 w-3.5" : "h-4 w-4"} aria-hidden="true" /> <span>{label}</span>
      <button type="button" onClick={() => input.current?.click()} className="min-h-9 rounded-md border bg-background px-3 hover:bg-muted">
        {choose}
      </button>
      <span className="max-w-[14rem] truncate text-muted-foreground" dir="auto">{fileName || none}</span>
      <input
        ref={input}
        type="file"
        accept="image/*,application/pdf"
        className="hidden"
        aria-label={label}
        onChange={(e) => {
          onPick(e.target.files?.[0] || null)
          e.target.value = ""
        }}
      />
    </div>
  )
}
