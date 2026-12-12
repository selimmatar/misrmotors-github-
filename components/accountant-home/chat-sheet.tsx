"use client"
// The AI Assistant on the accountant's home (owner-approved mockup, 2026-12-11): a thin bar at the bottom of the
// home ("اسأل المساعد الذكي…"); tapping it opens a full-screen chat like WhatsApp. The person's messages are blue
// bubbles, the assistant's are white; cards sit inside the chat; suggestion chips and 📎 sit above the input.
import { useEffect, useRef, useState } from "react"
import { ArrowRight, Loader2, X } from "lucide-react"
import { ChatText } from "@/components/ceo-chat/chat-text"
import { PdfButton } from "@/components/ceo-chat/pdf-button"
import { isReportLike } from "@/lib/ai/report-html"
import { AssistantIcon } from "@/components/ai-assistant/assistant-icon"
import { AttachButton, PendingFiles, SentFiles, useAttachments, type AttachLabels } from "@/components/ai-assistant/attachments"
import { stripCardLines } from "@/lib/ai/card-notes"
import { COPY, type Lang } from "./copy"
import { ChatProposalCard } from "./proposals"
import type { useAccountantChat } from "./use-accountant-chat"

type Chat = ReturnType<typeof useAccountantChat>

/** The bar at the bottom of the home that opens the chat. */
export function AskBar({ lang, onOpen }: { lang: Lang; onOpen: () => void }) {
  const c = COPY[lang]
  return (
    // a solid band: the cards scroll under it cleanly instead of showing around the rounded bar (owner, 2026-12-12)
    <div className="sticky bottom-[calc(4.25rem+env(safe-area-inset-bottom))] z-30 -mb-1 bg-background pb-2 pt-3 shadow-[0_-12px_12px_-4px_var(--background)] md:bottom-0 md:pb-4">
      <button
        type="button"
        onClick={onOpen}
        className="flex min-h-12 w-full items-center gap-3 rounded-full border bg-card px-2 py-1.5 text-start text-muted-foreground shadow-md hover:border-primary"
      >
        <AssistantIcon size={36} />
        <span className="flex-1 truncate text-base">{c.askBar}</span>
      </button>
    </div>
  )
}

export function ChatSheet({ lang, chat, onClose }: { lang: Lang; chat: Chat; onClose: () => void }) {
  const c = COPY[lang]
  const labels: AttachLabels = { attach: c.attach, attachMax: c.attachMax, uploading: c.uploading, removeFile: c.removeFile, fileFailed: c.fileFailed, fileType: c.fileType }
  const files = useAttachments(labels)
  const [text, setText] = useState("")
  const end = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLTextAreaElement>(null)

  useEffect(() => {
    end.current?.scrollIntoView({ behavior: "smooth", block: "end" })
  }, [chat.messages])
  useEffect(() => {
    input.current?.focus()
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose()
    window.addEventListener("keydown", onKey)
    // the page under the chat does not scroll while it is open
    const before = document.body.style.overflow
    document.body.style.overflow = "hidden"
    return () => {
      window.removeEventListener("keydown", onKey)
      document.body.style.overflow = before
    }
  }, [onClose])

  const tries = [c.tryPermit, c.tryOwe, c.tryStatement, c.trySales, c.tryBills]
  const canSend = !chat.busy && !files.uploading && (text.trim().length > 0 || files.files.length > 0)
  const submit = () => {
    if (!canSend) return
    chat.send(text, files.files)
    setText("")
    files.clear()
  }
  // a chip with an unfinished name ("…") fills the box so the person can add the number; the others ask at once
  const pick = (q: string) => {
    if (q.endsWith("…")) {
      setText(q.slice(0, -1) + " ")
      input.current?.focus()
    } else chat.send(q)
  }

  return (
    <div role="dialog" aria-modal="true" aria-label={c.assistantName} dir={lang === "ar" ? "rtl" : "ltr"} lang={lang} className="fixed inset-0 z-50 flex flex-col bg-[#efeae2] dark:bg-background">
      <header className="flex items-center gap-3 bg-card px-3 py-2 pt-[calc(0.5rem+env(safe-area-inset-top))] shadow-sm">
        <AssistantIcon size={40} />
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{c.assistantName}</h2>
          {chat.busy && <p className="text-xs text-muted-foreground">{c.thinking}</p>}
        </div>
        <button type="button" onClick={onClose} aria-label={c.close} className="flex h-11 w-11 items-center justify-center rounded-full hover:bg-muted">
          <X className="h-6 w-6" />
        </button>
      </header>

      <div className="flex-1 overflow-y-auto px-3 py-4" aria-live="polite">
        <div className="mx-auto max-w-2xl space-y-2">
          {chat.messages.length === 0 && (
            <div className="flex">
              <div className="max-w-[85%] rounded-2xl rounded-ss-sm bg-card px-3 py-2 text-sm shadow-sm">{c.assistantHello}</div>
            </div>
          )}
          {chat.messages.map((m) =>
            m.role === "user" ? (
              <div key={m.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-se-sm bg-blue-600 px-3 py-2 text-white shadow-sm">
                  {m.attachments?.length ? <SentFiles files={m.attachments} /> : null}
                  {m.content && <p className="whitespace-pre-wrap break-words text-sm">{m.content}</p>}
                </div>
              </div>
            ) : (
              <div key={m.id} className="flex">
                <div className="min-w-0 max-w-[85%] rounded-2xl rounded-ss-sm bg-card px-3 py-2 text-foreground shadow-sm">
                  {m.content ? <ChatText text={stripCardLines(m.content)} /> : <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" aria-label={c.thinking} />}
                  {/* "Download PDF" under report-like answers, once the answer has finished arriving (owner, 2026-12-13) */}
                  {m.content && !(chat.busy && m.id === chat.messages[chat.messages.length - 1]?.id) && isReportLike(stripCardLines(m.content)) && (
                    <PdfButton text={stripCardLines(m.content)} endpoint="/api/ai/accountant-chat/pdf" />
                  )}
                  {m.proposals?.map((p, i) => (
                    <ChatProposalCard key={i} proposal={p} lang={lang} outcome={m.outcomes?.[i]} onOutcome={(o) => chat.setOutcome(m.id, i, o)} />
                  ))}
                </div>
              </div>
            ),
          )}
          {chat.error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{chat.error}</p>}
          <div ref={end} />
        </div>
      </div>

      <footer className="bg-card/95 px-2 pb-[calc(0.5rem+env(safe-area-inset-bottom))] pt-2 shadow-[0_-1px_3px_rgba(0,0,0,0.06)]">
        <div className="mx-auto max-w-2xl">
          <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-2">
            {tries.map((q) => (
              <button key={q} type="button" disabled={chat.busy} onClick={() => pick(q)} className="min-h-9 shrink-0 rounded-full border bg-card px-3 py-1 text-xs hover:border-primary hover:text-primary disabled:opacity-50">
                {q}
              </button>
            ))}
          </div>
          <PendingFiles files={files.files} uploading={files.uploading} error={files.error} onRemove={files.remove} labels={labels} />
          <form
            onSubmit={(e) => {
              e.preventDefault()
              submit()
            }}
            className="flex items-end gap-1"
          >
            <AttachButton labels={labels} onPick={files.add} disabled={chat.busy || files.full} />
            <label htmlFor="acct-ask" className="sr-only">{c.askBar}</label>
            <textarea
              id="acct-ask"
              ref={input}
              rows={1}
              value={text}
              onChange={(e) => setText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault()
                  submit()
                }
              }}
              placeholder={c.askBar}
              autoComplete="off"
              className="max-h-32 min-h-11 flex-1 resize-none rounded-3xl border bg-background px-4 py-2.5 text-base outline-none focus:border-primary"
            />
            <button type="submit" disabled={!canSend} aria-label={c.send} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-blue-600 text-white disabled:opacity-50">
              {chat.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5 rtl:rotate-180" />}
            </button>
          </form>
        </div>
      </footer>
    </div>
  )
}
