"use client"
// "Download PDF" under a CEO-chat answer (owner, 2026-12-04): the server prints the answer to an A4 PDF.
import { useState } from "react"
import { FileDown, Loader2 } from "lucide-react"
import { useI18n } from "@/lib/i18n-context"

export function PdfButton({ text, endpoint = "/api/ai/ceo-chat/pdf" }: { text: string; endpoint?: string }) {
  const { t } = useI18n()
  const [busy, setBusy] = useState(false)
  const [failed, setFailed] = useState(false)

  const download = async () => {
    setBusy(true)
    setFailed(false)
    try {
      const res = await fetch(endpoint, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ text }) })
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      const name = /filename="([^"]+)"/.exec(res.headers.get("Content-Disposition") || "")?.[1] || "report.pdf"
      const url = URL.createObjectURL(blob)
      const a = document.createElement("a")
      a.href = url
      a.download = name
      document.body.appendChild(a)
      a.click()
      a.remove()
      setTimeout(() => URL.revokeObjectURL(url), 60_000)
    } catch {
      setFailed(true)
    } finally {
      setBusy(false)
    }
  }

  return (
    <div className="flex items-center justify-end gap-2 pt-1">
      {failed && <span className="text-xs text-destructive" role="alert">{t("ceo.pdf-failed")}</span>}
      <button
        type="button"
        onClick={download}
        disabled={busy}
        className="inline-flex items-center gap-1 rounded-md border border-border bg-background px-2 py-1 text-xs text-muted-foreground hover:text-foreground disabled:opacity-60"
      >
        {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <FileDown className="h-3.5 w-3.5" aria-hidden="true" />}
        {busy ? t("ceo.pdf-making") : t("ceo.pdf-download")}
      </button>
    </div>
  )
}
