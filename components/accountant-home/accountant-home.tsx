"use client"
// The accountant's home screen (owner-approved mockup, Option B "assistant first"): a greeting and three money pills,
// the ask box with the assistant, then "Ready for you": what needs the accountant today, one decision at a time.
// The cards come from GET /api/accountant-home/cards (no AI); each button builds a proposal and the person's click
// sends it to /api/ai/accountant-chat/confirm. Arabic is the default; the choice is kept in localStorage.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Check, Loader2, Sparkles } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { HomeCards } from "@/lib/accountant-home/cards"
import { AskBox } from "./ask-box"
import { BillsCard, PermitsCard, SingleCard } from "./cards"
import { billsWord, cairoDay, COPY, fill, readLang, readLater, visibleSingles, writeLang, writeLater, type Lang } from "./copy"
import { useAccountantChat } from "./use-accountant-chat"

type Props = { userName?: string; onNavigate: (moduleId: string) => void; onOpenMenu?: () => void }
type Done = { id: string; text: string }

const store = () => {
  try {
    return typeof window === "undefined" ? null : window.localStorage
  } catch {
    return null
  }
}

export function AccountantHome({ userName, onNavigate, onOpenMenu }: Props) {
  const [lang, setLang] = useState<Lang>("ar")
  const [day] = useState(() => cairoDay())
  const [later, setLater] = useState<string[]>([])
  const [done, setDone] = useState<Done[]>([])
  const [approved, setApproved] = useState<number[]>([])
  const [showAll, setShowAll] = useState(false)
  const [cards, setCards] = useState<HomeCards | null>(null)
  const [failed, setFailed] = useState(false)
  const c = COPY[lang]
  const chat = useAccountantChat(c.chatFailed)
  const askTop = useRef<HTMLDivElement>(null)

  useEffect(() => {
    setLang(readLang(store()))
    setLater(readLater(store(), day))
  }, [day])

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/accountant-home/cards", { cache: "no-store" })
      if (!res.ok) throw new Error(String(res.status))
      setCards((await res.json()) as HomeCards)
      setFailed(false)
    } catch {
      setFailed(true)
    }
  }, [])
  useEffect(() => {
    load()
  }, [load])

  // something the assistant proposed was saved: re-read the cards, so a handled one drops off the list
  const confirmedInChat = chat.messages.reduce((n, m) => n + (m.outcomes || []).filter((o) => o?.state === "confirmed").length, 0)
  const seen = useRef(0)
  useEffect(() => {
    if (confirmedInChat > seen.current) load()
    seen.current = confirmedInChat
  }, [confirmedInChat, load])

  const changeLang = (next: Lang) => {
    setLang(next)
    writeLang(store(), next)
  }
  const park = (id: string) => {
    const next = [...new Set([...later, id])]
    setLater(next)
    writeLater(store(), day, next)
  }
  const bringBack = (id: string) => {
    const next = later.filter((x) => x !== id)
    setLater(next)
    writeLater(store(), day, next)
  }
  const finish = (id: string, text: string) => setDone((d) => (d.some((x) => x.id === id) ? d : [...d, { id, text }]))
  const ask = (text: string) => {
    chat.send(text)
    askTop.current?.scrollIntoView({ behavior: "smooth", block: "start" })
  }

  const view = useMemo(() => {
    if (!cards) return null
        const singles = cards.singles.filter((s) => !done.some((d) => d.id === s.key))
    const open = {
      permits: cards.permits.length > 0 && !done.some((d) => d.id === "permits") && !later.includes("permits"),
      bills: cards.bills.length > 0 && !later.includes("bills"),
      singles: singles.filter((s) => !later.includes(s.key)),
    }
    const total = (cards.permits.length ? 1 : 0) + (cards.bills.length ? 1 : 0) + cards.singles.length
    const left = (open.permits ? 1 : 0) + (open.bills ? 1 : 0) + open.singles.length
    return { open, total, left, laterSingles: singles.filter((s) => later.includes(s.key)) }
  }, [cards, approved, done, later])

  const money = (n: number) => `${Number(n).toLocaleString(lang === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: 0 })} ${c.currency}`
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }).format(new Date()))
  const greet = `${hour < 12 ? c.greetMorning : c.greetEvening}${userName ? (lang === "ar" ? ` يا ${userName}` : `, ${userName}`) : ""}.`
  const single = view ? visibleSingles(view.open.singles, showAll) : { shown: [], hidden: 0 }
  const laterRows: { id: string; title: string }[] = []
  if (cards && view) {
    if (later.includes("permits") && cards.permits.length && !done.some((d) => d.id === "permits")) laterRows.push({ id: "permits", title: cards.permits.length === 1 ? c.permitsTitleOne : fill(c.permitsTitle, { n: cards.permits.length }) })
    if (later.includes("bills") && cards.bills.length) laterRows.push({ id: "bills", title: fill(c.billsTag, { n: cards.bills.length }) })
    for (const s of view.laterSingles) laterRows.push({ id: s.key, title: s.kind === "overdue_customer" ? fill(c.overdueTitle, { c: s.data.customer }) : fill(c.invoiceTitle, { so: s.data.soNumber }) })
  }
  const thingsWord = (n: number) => (n === 1 ? c.thingOne : fill(c.thingMany, { n }))

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} lang={lang} className="mx-auto max-w-3xl space-y-5">
      <header className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-primary text-primary-foreground"><Sparkles className="h-5 w-5" aria-hidden="true" /></span>
          <div role="group" aria-label={c.langLabel} className="flex overflow-hidden rounded-lg border text-sm">
            {(["ar", "en"] as const).map((l) => (
              <button key={l} type="button" onClick={() => changeLang(l)} aria-pressed={lang === l} className={`min-h-9 px-3 ${lang === l ? "bg-primary text-primary-foreground" : "bg-card hover:bg-muted"}`}>
                {l === "ar" ? "عربي" : "English"}
              </button>
            ))}
          </div>
        </div>
        <h1 className="text-2xl font-bold">{greet}</h1>
        {view && (
          <p className="text-sm text-muted-foreground">{view.left ? fill(c.headlineSome, { n: thingsWord(view.left) }) : c.headlineNone}</p>
        )}
        {cards && (
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-muted px-3 py-1">{c.pillLate} <strong dir="ltr">{money(cards.money.customersOverdue)}</strong></span>
            <span className="rounded-full bg-muted px-3 py-1">{c.pillBills} <strong dir="ltr">{money(cards.money.supplierBillsThisWeek)}</strong></span>
            <span className="rounded-full bg-muted px-3 py-1">{c.pillCollected} <strong dir="ltr">{money(cards.money.collectedToday)}</strong></span>
          </div>
        )}
      </header>

      <div ref={askTop} className="scroll-mt-4"><AskBox lang={lang} chat={chat} /></div>

      <section aria-label={c.ready} className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{c.ready}</h2>
          {view && view.total > 0 && <span className="text-sm text-muted-foreground">{fill(c.progress, { done: view.total - view.left - laterRows.length, total: view.total })}</span>}
        </div>
        {view && view.total > 0 && (
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={view.total} aria-valuenow={view.total - view.left - laterRows.length}>
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round(((view.total - view.left - laterRows.length) / view.total) * 100)}%` }} />
          </div>
        )}
        {!cards && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {c.loading}</p>}
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {c.loadFailed}
            <Button size="sm" variant="outline" onClick={load}>{c.retry}</Button>
          </div>
        )}
        {view && view.left === 0 && (
          <div className="rounded-2xl border bg-card p-4 text-center">
            <strong className="block">{c.allDoneT}</strong>
            <span className="text-sm text-muted-foreground">{c.allDoneS}</span>
          </div>
        )}
        {view && cards && view.open.permits && (
          <PermitsCard
            permits={cards.permits}
            lang={lang}
            onApproved={(p) => {
              const next = [...approved, p.permitId]
              setApproved(next)
              if (cards.permits.every((x) => next.includes(x.permitId))) finish("permits", c.permitsDone)
            }}
            onLater={() => park("permits")}
            onOpenPage={() => onNavigate("delivery-permits")}
          />
        )}
        {view && cards && view.open.bills && (
          <BillsCard
            key={cards.bills.map((b) => b.invoiceId).join(",")}
            bills={cards.bills}
            lang={lang}
            onPaid={(n, total) => {
              // its own id, so the card (with the bills still open) stays and the list is re-read
              finish(`bills-${Date.now()}`, fill(c.paidAll, { w: billsWord(n, lang), amount: money(total) }))
              load()
            }}
            onLater={() => park("bills")}
            onOpenPage={() => onNavigate("accounts-payable")}
          />
        )}
        {single.shown.map((s) => (
          <SingleCard key={s.key} single={s} lang={lang} onAsk={ask} onLater={() => park(s.key)} onOpenPage={() => onNavigate("accounts-receivable")} />
        ))}
        {single.hidden > 0 && <Button variant="outline" className="w-full" onClick={() => setShowAll(true)}>{fill(c.showMoreCards, { n: single.hidden })}</Button>}
      </section>

      {laterRows.length > 0 && (
        <section aria-label={c.laterH} className="space-y-2">
          <h2 className="text-lg font-semibold">{c.laterH}</h2>
          {laterRows.map((r) => (
            <div key={r.id} className="flex items-center justify-between gap-3 rounded-xl border bg-card px-3 py-2 text-sm">
              <span className="min-w-0 truncate">{r.title}</span>
              <Button size="sm" variant="ghost" onClick={() => bringBack(r.id)}>{c.back}</Button>
            </div>
          ))}
        </section>
      )}

      {(done.length > 0 || approved.length > 0) && (
        <section aria-label={c.doneH} className="space-y-2">
          <h2 className="text-lg font-semibold">{c.doneH}</h2>
          {done.map((d) => (
            <p key={d.id} className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300"><Check className="h-4 w-4 shrink-0" /> {d.text}</p>
          ))}
          {!done.some((d) => d.id === "permits") && cards && approved.length > 0 && (
            <p className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300"><Check className="h-4 w-4 shrink-0" /> {cards.permits.filter((p) => approved.includes(p.permitId)).map((p) => fill(c.permitDone, { n: p.number })).join(" ")}</p>
          )}
        </section>
      )}

      {onOpenMenu && (
        <footer className="flex justify-center pb-4">
          <Button variant="ghost" onClick={onOpenMenu}>{c.menu}</Button>
        </footer>
      )}
    </div>
  )
}
