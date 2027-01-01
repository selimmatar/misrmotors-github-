"use client"
import { useState, useRef, useEffect } from "react"
import type React from "react"

import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  UserIcon,
  Send,
  Loader2,
  TrendingUp,
  DollarSign,
  Package,
  Users,
  AlertCircle,
  RefreshCw,
  Settings,
  Clock,
} from "lucide-react"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { useI18n, type TranslationKey } from "@/lib/i18n-context"
import { PageHeader } from "@/components/erp/page-header"
import { ChatText } from "@/components/ceo-chat/chat-text"
import { ProposalCard } from "@/components/ceo-chat/proposal-card"
import { PdfButton } from "@/components/ceo-chat/pdf-button"
import { isReportLike } from "@/lib/ai/report-html"
import { askForPo, stripCardLines, withCardNotes, type CardOutcome } from "@/lib/ai/card-notes"
import type { Proposal } from "@/lib/ai/ceo-tools"
import { AssistantIcon } from "@/components/ai-assistant/assistant-icon"
import { AttachButton, PendingFiles, SentFiles, useAttachments, type PendingFile } from "@/components/ai-assistant/attachments"
import { COPY } from "@/components/accountant-home/copy"

interface Message {
  id: string
  role: "user" | "assistant"
  content: string
  /** photos / PDFs the person attached (user messages only) */
  attachments?: PendingFile[]
  /** actions the assistant proposes; each is saved only when the person presses Confirm on its card */
  proposals?: Proposal[]
  /** what happened to each card (same order as proposals); sent back to the model with the history */
  outcomes?: (CardOutcome | undefined)[]
}

export function CEOChatAssistant() {
  const { t, language } = useI18n()
  const c = COPY[language === "ar" ? "ar" : "en"]
  const attach = useAttachments(c)
  const [mounted, setMounted] = useState(false)
  const [messages, setMessages] = useState<Message[]>([])
  const [inputValue, setInputValue] = useState("")
  const [isLoading, setIsLoading] = useState(false)
  const [chatError, setChatError] = useState<{ key: TranslationKey } | { text: string } | null>(null)
  const [aiNotConfigured, setAiNotConfigured] = useState(false)
  const [serviceUnavailable, setServiceUnavailable] = useState(false)
  const chatErrorText = chatError ? ("key" in chatError ? t(chatError.key) : chatError.text) : null
  const messagesEndRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    // Auto-scroll to bottom when messages change
    messagesEndRef.current?.scrollIntoView({ behavior: "smooth" })
  }, [messages])

  const suggestedQuestions = [
    {
      icon: DollarSign,
      text: "Financial position",
      questionKey: "ceo.q.financial-position",
      labelKey: "ceo.financial-position",
      color: "bg-emerald-100 text-emerald-700 dark:bg-emerald-900/30 dark:text-emerald-400",
    },
    {
      icon: TrendingUp,
      text: "Cash flow projection",
      questionKey: "ceo.q.cash-flow",
      labelKey: "ceo.cash-flow-projection",
      color: "bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400",
    },
    {
      icon: Package,
      text: "Low stock alerts",
      questionKey: "ceo.q.low-stock",
      labelKey: "ceo.low-stock-alerts",
      color: "bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400",
    },
    {
      icon: Users,
      text: "Top customers",
      questionKey: "ceo.q.top-customers",
      labelKey: "ceo.top-customers",
      color: "bg-purple-100 text-purple-700 dark:bg-purple-900/30 dark:text-purple-400",
    },
  ]

  const sendMessage = async (text: string, files: PendingFile[] = []) => {
    if ((!text.trim() && !files.length) || isLoading || aiNotConfigured || attach.uploading) return

    const userMessage: Message = {
      id: Date.now().toString(),
      role: "user",
      content: text.trim(),
      ...(files.length ? { attachments: files } : {}),
    }

    const assistantMessageId = (Date.now() + 1).toString()
    const assistantMessage: Message = {
      id: assistantMessageId,
      role: "assistant",
      content: "",
    }

    setMessages((prev) => [...prev, userMessage, assistantMessage])
    setInputValue("")
    if (files.length) attach.clear()
    setIsLoading(true)
    setChatError(null)
    setServiceUnavailable(false)

    try {
      const response = await fetch("/api/ai/ceo-chat", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          messages: [...messages, userMessage].map((m) => ({
            role: m.role,
            content: m.role === "assistant" ? withCardNotes(m.content, m.proposals, m.outcomes) : m.content,
            ...(m.role === "user" && m.attachments?.length ? { attachments: m.attachments } : {}),
          })),
        }),
      })

      if (!response.ok) {
        let errorMessage = "Failed to get response"
        try {
          const errorData = await response.json()
          errorMessage = errorData.error || errorMessage
        } catch {
          // Couldn't parse JSON
        }

        if (errorMessage.includes("API key") || response.status === 401) {
          setAiNotConfigured(true)
          setChatError({ key: "ceo.err-api-key" })
        } else if (response.status >= 500 || errorMessage.includes("temporarily unavailable")) {
          setServiceUnavailable(true)
          setChatError({ key: "ceo.err-service-unavailable" })
        } else if (response.status === 429) {
          setChatError({ key: "ceo.err-rate-limit" })
        } else {
          setChatError({ text: errorMessage })
        }

        setMessages((prev) => prev.filter((m) => m.id !== assistantMessageId))
        setIsLoading(false)
        return
      }

      const reader = response.body?.getReader()
      if (!reader) {
        setChatError({ key: "ceo.err-read-stream" })
        setMessages((prev) => prev.filter((m) => m.id !== assistantMessageId))
        setIsLoading(false)
        return
      }

      const decoder = new TextDecoder()
      let fullContent = ""
      let pending = ""

      while (true) {
        const { done, value } = await reader.read()
        if (done) break

        // keep a line cut between two pieces until the rest arrives (a card line can be long)
        pending += decoder.decode(value, { stream: true })
        const lines = pending.split("\n")
        pending = lines.pop() || ""

        for (const line of lines) {
          if (line.startsWith("p:")) {
            try {
              const proposal = JSON.parse(line.slice(2)) as Proposal
              setMessages((prev) => prev.map((m) => (m.id === assistantMessageId ? { ...m, proposals: [...(m.proposals || []), proposal] } : m)))
            } catch {
              // Skip invalid JSON
            }
          } else if (line.startsWith("0:")) {
            try {
              const content = JSON.parse(line.slice(2))
              if (typeof content === "string") {
                fullContent += content
                setMessages((prev) =>
                  prev.map((m) => (m.id === assistantMessageId ? { ...m, content: fullContent } : m)),
                )
              }
            } catch {
              // Skip invalid JSON
            }
          }
        }
      }

      if (!fullContent.trim()) {
        setChatError({ key: "ceo.err-no-response" })
        setMessages((prev) => prev.filter((m) => m.id !== assistantMessageId))
      }
    } catch (err) {
      console.error("Chat error:", err)
      setServiceUnavailable(true)
      setChatError({ key: "ceo.err-connect" })
      setMessages((prev) => prev.filter((m) => m.id !== assistantMessageId))
    } finally {
      setIsLoading(false)
    }
  }

  // The chip label and the question sent are both in the user's current language (the AI endpoint takes free text).
  const handleSuggestedQuestion = (questionKey: TranslationKey) => {
    sendMessage(t(questionKey))
  }

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault()
    sendMessage(inputValue, attach.files)
  }

  const handleRetry = () => {
    setChatError(null)
    setAiNotConfigured(false)
    setServiceUnavailable(false)
  }

  if (!mounted) {
    return (
      <div className="flex items-center justify-center h-64">
        <Loader2 className="w-8 h-8 animate-spin text-muted-foreground" />
      </div>
    )
  }

  return (
    <>
      <PageHeader group={t("group.overview")} title={t("module.ceo-chat")} className="mb-6" />
    <div className="flex flex-col h-[calc(100vh-12rem)] max-h-[800px] bg-gradient-to-b from-background to-muted/20 rounded-2xl border shadow-sm overflow-hidden">
      {/* Header */}
      <div className="flex-shrink-0 px-6 py-4 border-b bg-background/80 backdrop-blur-sm">
        <div className="flex items-center gap-3">
          <AssistantIcon size={40} />
          <div>
            <p className="font-semibold">{c.assistantName}</p>
            <p className="text-xs text-muted-foreground">{t("ceo.powered-by-gemini")}</p>
          </div>
        </div>
      </div>

      {/* Alerts */}
      {(aiNotConfigured || serviceUnavailable || chatError) && (
        <div className="flex-shrink-0 p-4 border-b bg-background/50">
          {aiNotConfigured && (
            <Alert className="border-amber-200 bg-amber-50 dark:bg-amber-950/20 dark:border-amber-800">
              <Settings className="h-4 w-4 text-amber-700" />
              <AlertTitle className="text-amber-800 dark:text-amber-400 text-sm">{t("ceo.api-key-required")}</AlertTitle>
              <AlertDescription className="text-amber-700 dark:text-amber-300 text-xs">
                {t("ceo.add-gemini-key")}
                <Button variant="ghost" size="sm" className="ms-2 h-6 text-xs" onClick={handleRetry}>
                  <RefreshCw className="h-3 w-3 me-1" /> {t("common.retry")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {serviceUnavailable && !aiNotConfigured && (
            <Alert className="border-blue-200 bg-blue-50 dark:bg-blue-950/20 dark:border-blue-800">
              <Clock className="h-4 w-4 text-blue-600" />
              <AlertTitle className="text-blue-800 dark:text-blue-400 text-sm">{t("ceo.service-unavailable")}</AlertTitle>
              <AlertDescription className="text-blue-700 dark:text-blue-300 text-xs">
                {chatErrorText}
                <Button variant="ghost" size="sm" className="ms-2 h-6 text-xs" onClick={handleRetry}>
                  <RefreshCw className="h-3 w-3 me-1" /> {t("common.retry")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
          {chatError && !aiNotConfigured && !serviceUnavailable && (
            <Alert variant="destructive" className="py-2">
              <AlertCircle className="h-4 w-4" />
              <AlertDescription className="text-xs flex items-center justify-between">
                <span>{chatErrorText}</span>
                <Button variant="ghost" size="sm" className="h-6 text-xs" onClick={handleRetry}>
                  <RefreshCw className="h-3 w-3 me-1" /> {t("common.retry")}
                </Button>
              </AlertDescription>
            </Alert>
          )}
        </div>
      )}

      {/* Messages Area */}
      <div className="flex-1 overflow-y-auto min-h-0 px-4 py-4">
        {messages.length === 0 ? (
          <div className="flex flex-col items-center justify-center h-full text-center px-4">
            <AssistantIcon size={64} className="mb-4" />
            <h3 className="font-medium text-lg mb-2">{t("ceo.how-can-i-help")}</h3>
            <p className="text-sm text-muted-foreground mb-6 max-w-sm">
              {t("ceo.powered-by-google-gemini")}
            </p>
            <div className="flex flex-wrap justify-center gap-2">
              {suggestedQuestions.map((q, idx) => (
                <button
                  key={idx}
                  onClick={() => handleSuggestedQuestion(q.questionKey)}
                  disabled={isLoading || aiNotConfigured}
                  className={`inline-flex items-center gap-1.5 max-md:min-h-11 px-3 py-1.5 rounded-full text-xs font-medium transition-all hover:scale-105 disabled:opacity-50 disabled:hover:scale-100 ${q.color}`}
                >
                  <q.icon className="w-3.5 h-3.5" />
                  {t(q.labelKey)}
                </button>
              ))}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {messages.map((message) => (
              <div
                key={message.id}
                className={`flex gap-3 ${message.role === "user" ? "[flex-direction:row-reverse]" : ""}`}
              >
                {/* Avatar */}
                <div
                  className={`flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center ${
                    message.role === "user" ? "bg-primary" : ""
                  }`}
                >
                  {message.role === "user" ? (
                    <UserIcon className="w-4 h-4 text-primary-foreground" />
                  ) : (
                    <AssistantIcon size={32} />
                  )}
                </div>

                {/* Message Bubble */}
                <div
                  className={`max-w-[75%] rounded-2xl px-4 py-2.5 ${
                    message.role === "user"
                      ? "bg-primary text-primary-foreground rounded-se-sm"
                      : "bg-muted rounded-ss-sm"
                  }`}
                >
                  {message.attachments?.length ? <SentFiles files={message.attachments} /> : null}
                  {message.content ? (
                    <>
                      {message.role === "assistant" ? (
                        <>
                          <ChatText text={stripCardLines(message.content)} />
                          {!(isLoading && message.id === messages[messages.length - 1]?.id) && isReportLike(stripCardLines(message.content)) && <PdfButton text={stripCardLines(message.content)} />}
                        </>
                      ) : (
                        <p className="text-sm whitespace-pre-wrap break-words leading-relaxed">{message.content}</p>
                      )}
                      {message.proposals?.map((proposal, i) => (
                        <ProposalCard
                          key={i}
                          proposal={proposal}
                          onOutcome={(o) =>
                            setMessages((prev) => {
                              const next = prev.map((m) => {
                                if (m.id !== message.id) return m
                                const outcomes = [...(m.outcomes || [])]
                                outcomes[i] = o
                                return { ...m, outcomes }
                              })
                              // a sales order just made has items to buy: the chat asks about the PO at once (owner, 2027-01-02)
                              if (!o.needsPo) return next
                              const ask: Message = { id: `${message.id}-po-${i}`, role: "assistant", content: askForPo(o.needsPo, language === "ar" ? "ar" : "en") }
                              return next.some((m) => m.id === ask.id) ? next : [...next, ask]
                            })
                          }
                        />
                      ))}
                    </>
                  ) : (
                    message.role === "assistant" &&
                    isLoading && (
                      <div className="flex items-center gap-1.5 py-1">
                        <span
                          className="w-2 h-2 bg-current rounded-full animate-bounce"
                          style={{ animationDelay: "0ms" }}
                        />
                        <span
                          className="w-2 h-2 bg-current rounded-full animate-bounce"
                          style={{ animationDelay: "150ms" }}
                        />
                        <span
                          className="w-2 h-2 bg-current rounded-full animate-bounce"
                          style={{ animationDelay: "300ms" }}
                        />
                      </div>
                    )
                  )}
                </div>
              </div>
            ))}
            <div ref={messagesEndRef} />
          </div>
        )}
      </div>

      {/* Input Area */}
      <div className="flex-shrink-0 p-4 border-t bg-background/80 backdrop-blur-sm">
        <PendingFiles files={attach.files} uploading={attach.uploading} error={attach.error} onRemove={attach.remove} labels={c} />
        <form onSubmit={handleFormSubmit} className="flex gap-2">
          <AttachButton labels={c} onPick={attach.add} disabled={isLoading || aiNotConfigured || attach.full} />
          <Input
            value={inputValue}
            onChange={(e) => setInputValue(e.target.value)}
            placeholder={aiNotConfigured ? t("ceo.add-api-key-to-chat") : t("ceo.ask-about-business")}
            disabled={isLoading || aiNotConfigured}
            className="flex-1 rounded-xl bg-muted/50 border-0 focus-visible:ring-1 focus-visible:ring-primary/50"
            autoComplete="off"
          />
          <Button
            type="submit"
            disabled={isLoading || (!inputValue.trim() && !attach.files.length) || aiNotConfigured || attach.uploading}
            size="icon"
            aria-label={t("action.send")}
            className="rounded-xl w-10 h-10 bg-gradient-to-r from-blue-500 to-indigo-600 hover:from-blue-600 hover:to-indigo-700 shadow-lg shadow-blue-500/20"
          >
            {isLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
          </Button>
        </form>
      </div>
    </div>
    </>
  )
}
