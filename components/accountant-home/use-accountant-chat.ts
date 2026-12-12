"use client"
// The accountant assistant's thread: sends the history to /api/ai/accountant-chat and reads the answer
// (lines `0:"<text>"` for text and `p:{proposal}` for a card), the same format the CEO chat reads.
import { useCallback, useRef, useState } from "react"
import { withCardNotes, type CardOutcome } from "@/lib/ai/card-notes"
import type { ChatProposal } from "./proposals"

/** A photo / PDF already uploaded through /api/upload; the chat sends its link (lib/ai/attachments.ts). */
export type ChatAttachment = { url: string; name: string; type: string }

export type ChatMessage = {
  id: string
  role: "user" | "assistant"
  content: string
  attachments?: ChatAttachment[]
  proposals?: ChatProposal[]
  outcomes?: (CardOutcome | undefined)[]
}

export function useAccountantChat(failedText: string) {
  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const history = useRef<ChatMessage[]>([])
  history.current = messages

  const send = useCallback(
    async (raw: string, files: ChatAttachment[] = []) => {
      const text = raw.trim()
      if ((!text && !files.length) || busy) return
      const stamp = Date.now()
      const user: ChatMessage = { id: `u${stamp}`, role: "user", content: text, ...(files.length ? { attachments: files } : {}) }
      const botId = `a${stamp}`
      setMessages((prev) => [...prev, user, { id: botId, role: "assistant", content: "" }])
      setBusy(true)
      setError(null)
      const patch = (fn: (m: ChatMessage) => ChatMessage) => setMessages((prev) => prev.map((m) => (m.id === botId ? fn(m) : m)))
      const drop = () => setMessages((prev) => prev.filter((m) => m.id !== botId))
      try {
        const res = await fetch("/api/ai/accountant-chat", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            messages: [...history.current.filter((m) => m.content || m.role === "user"), user].map((m) => ({
              role: m.role,
              content: m.role === "assistant" ? withCardNotes(m.content, m.proposals as any, m.outcomes) : m.content,
              ...(m.attachments?.length ? { attachments: m.attachments } : {}),
            })),
          }),
        })
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          setError(typeof body?.error === "string" && body.error ? body.error : failedText)
          drop()
          return
        }
        const reader = res.body?.getReader()
        if (!reader) {
          setError(failedText)
          drop()
          return
        }
        const decoder = new TextDecoder()
        let full = ""
        let pending = ""
        for (;;) {
          const { done, value } = await reader.read()
          if (done) break
          // keep a line cut between two pieces until the rest arrives (a card line can be long)
          pending += decoder.decode(value, { stream: true })
          const lines = pending.split("\n")
          pending = lines.pop() || ""
          for (const line of lines) {
            try {
              if (line.startsWith("p:")) {
                const proposal = JSON.parse(line.slice(2)) as ChatProposal
                patch((m) => ({ ...m, proposals: [...(m.proposals || []), proposal] }))
              } else if (line.startsWith("0:")) {
                const piece = JSON.parse(line.slice(2))
                if (typeof piece === "string") {
                  full += piece
                  patch((m) => ({ ...m, content: full }))
                }
              }
            } catch {
              // skip a line that is not valid JSON
            }
          }
        }
        if (!full.trim()) {
          setError(failedText)
          drop()
        }
      } catch {
        setError(failedText)
        drop()
      } finally {
        setBusy(false)
      }
    },
    [busy, failedText],
  )

  const setOutcome = useCallback((id: string, index: number, o: CardOutcome) => {
    setMessages((prev) =>
      prev.map((m) => {
        if (m.id !== id) return m
        const outcomes = [...(m.outcomes || [])]
        outcomes[index] = o
        return { ...m, outcomes }
      }),
    )
  }, [])

  return { messages, busy, error, send, setOutcome }
}
