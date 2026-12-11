"use client"
// The ask box ("tell me what you need"), the try-chips and the conversation under them (mockup Option B).
import { useEffect, useRef, useState } from "react"
import { ArrowRight, Bot, Loader2, Sparkles, UserIcon } from "lucide-react"
import { ChatText } from "@/components/ceo-chat/chat-text"
import { stripCardLines } from "@/lib/ai/card-notes"
import { COPY, type Lang } from "./copy"
import { ChatProposalCard } from "./proposals"
import type { useAccountantChat } from "./use-accountant-chat"

type Chat = ReturnType<typeof useAccountantChat>

export function AskBox({ lang, chat }: { lang: Lang; chat: Chat }) {
  const c = COPY[lang]
  const [text, setText] = useState("")
  const end = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (chat.messages.length) end.current?.scrollIntoView({ behavior: "smooth", block: "nearest" })
  }, [chat.messages])

  const tries = [c.tryPermit, c.tryOwe, c.tryStatement, c.trySales, c.tryBills]
  const submit = (e: React.FormEvent) => {
    e.preventDefault()
    if (!text.trim()) return
    chat.send(text)
    setText("")
  }
  // a chip with an unfinished name ("…") fills the box so the person can add the number; the others ask at once
  const pick = (q: string) => {
    if (q.endsWith("…")) setText(q.slice(0, -1) + " ")
    else chat.send(q)
  }

  return (
    <section aria-label={c.askPlaceholder} className="space-y-3">
      <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl border-2 border-primary/40 bg-card p-2 shadow-sm focus-within:border-primary">
        <Sparkles className="ms-2 h-5 w-5 shrink-0 text-primary" aria-hidden="true" />
        <label htmlFor="acct-ask" className="sr-only">{c.askPlaceholder}</label>
        <input
          id="acct-ask"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={c.askPlaceholder}
          autoComplete="off"
          disabled={chat.busy}
          className="min-h-11 flex-1 bg-transparent px-1 text-base outline-none placeholder:text-muted-foreground"
        />
        <button type="submit" disabled={chat.busy || !text.trim()} aria-label={c.send} className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-primary text-primary-foreground disabled:opacity-50">
          {chat.busy ? <Loader2 className="h-5 w-5 animate-spin" /> : <ArrowRight className="h-5 w-5 rtl:rotate-180" />}
        </button>
      </form>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{c.tryLabel}</span>
        {tries.map((q) => (
          <button key={q} type="button" disabled={chat.busy} onClick={() => pick(q)} className="min-h-9 rounded-full border bg-card px-3 py-1 text-xs hover:border-primary hover:text-primary disabled:opacity-50">
            {q}
          </button>
        ))}
      </div>
      {chat.error && <p role="alert" className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">{chat.error}</p>}
      {chat.messages.length > 0 && (
        <div className="space-y-3 rounded-2xl border bg-card p-3" aria-live="polite">
          {chat.messages.map((m) => (
            <div key={m.id} className={`flex gap-2 ${m.role === "user" ? "[flex-direction:row-reverse]" : ""}`}>
              <div className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted text-primary"}`}>
                {m.role === "user" ? <UserIcon className="h-4 w-4" /> : <Bot className="h-4 w-4" />}
              </div>
              <div className={`min-w-0 max-w-[85%] rounded-2xl px-3 py-2 ${m.role === "user" ? "bg-primary text-primary-foreground" : "bg-muted"}`}>
                {m.role === "user" ? (
                  <p className="whitespace-pre-wrap break-words text-sm">{m.content}</p>
                ) : m.content ? (
                  <ChatText text={stripCardLines(m.content)} />
                ) : (
                  <span className="text-sm text-muted-foreground">{c.thinking}</span>
                )}
                {m.proposals?.map((p, i) => (
                  <ChatProposalCard key={i} proposal={p} lang={lang} onOutcome={(o) => chat.setOutcome(m.id, i, o)} />
                ))}
              </div>
            </div>
          ))}
          <div ref={end} />
        </div>
      )}
    </section>
  )
}
