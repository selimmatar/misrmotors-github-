"use client"
// The accountant's home screen (owner-approved mockup, Option B "assistant first"): a greeting and three money pills,
// the ask box with the assistant, then "Ready for you": what needs the accountant today, one decision at a time.
// The cards come from GET /api/accountant-home/cards (no AI); each button builds a proposal and the person's click
// sends it to /api/ai/accountant-chat/confirm. Arabic is the default; the choice is kept in localStorage.
import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Check, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import type { HomeCards } from "@/lib/accountant-home/cards"
import { AssistantIcon } from "@/components/ai-assistant/assistant-icon"
import { AskBar, ChatSheet } from "./chat-sheet"
import { BillsCard, PermitsCard, RecordsCard } from "./cards"
import { cairoDay, closedRequests, COPY, doneText, dprSeenKey, fill, fmtMoney, goneEntries, groupSingles, groupTitle, num, progressOf, readDone, readLang, readLater, writeDone, writeLang, writeLater, type DoneEntry, type HomeDpRequest, type Lang } from "./copy"
import { DpRequestsCard } from "./dp-requests-card"
import { useAccountantChat } from "./use-accountant-chat"

type Props = { userName?: string; onNavigate: (moduleId: string) => void; onOpenMenu?: () => void }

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
  // everything handled today (kept in localStorage too), so the progress bar and "Done today" survive a reload of the cards
  const [done, setDone] = useState<DoneEntry[]>([])
  const [shownPermits, setShownPermits] = useState<number[]>([])
  const [cards, setCards] = useState<HomeCards | null>(null)
  // the CEO's open delivery permit requests (a list of its own: [] when none, or before the database update)
  const [dpRequests, setDpRequests] = useState<HomeDpRequest[]>([])
  const [failed, setFailed] = useState(false)
  const c = COPY[lang]
  const chat = useAccountantChat(c.chatFailed)
  const [chatOpen, setChatOpen] = useState(false)
  const closeChat = useCallback(() => setChatOpen(false), [])
  const prevCards = useRef<HomeCards | null>(null)

  useEffect(() => {
    setLang(readLang(store()))
    setLater(readLater(store(), day))
    setDone(readDone(store(), day))
  }, [day])

  const record = useCallback(
    (entries: DoneEntry[]) =>
      setDone((d) => {
        const fresh = entries.filter((e) => !d.some((x) => x.id === e.id))
        if (!fresh.length) return d
        const next = [...d, ...fresh]
        writeDone(store(), day, next)
        return next
      }),
    [day],
  )

  const load = useCallback(async () => {
    try {
      const res = await fetch("/api/accountant-home/cards", { cache: "no-store" })
      if (!res.ok) throw new Error(String(res.status))
      const next = (await res.json()) as HomeCards
      // a late customer or an order that is gone after a reload was handled: keep it in "Done today"
      const gone = goneEntries(prevCards.current?.singles || [], next.singles)
      if (gone.length) record(gone)
      prevCards.current = next
      setCards(next)
      setFailed(false)
    } catch {
      setFailed(true)
    }
    // the CEO's requests: one shown earlier today and gone now was handled (its permit saved, or closed)
    try {
      const res = await fetch("/api/dp-requests", { cache: "no-store" })
      const open: HomeDpRequest[] = res.ok ? ((await res.json())?.requests || []) : []
      const ls = store()
      const key = dprSeenKey(day)
      let seen: { id: number; so: string }[] = []
      try {
        const v = JSON.parse(ls?.getItem(key) || "[]")
        if (Array.isArray(v)) seen = v.filter((x) => x && typeof x.id === "number")
      } catch {
        /* start a fresh list */
      }
      if (res.ok) {
        const closed = closedRequests(seen, open)
        if (closed.length) record(closed)
        const now = open.map((r) => ({ id: r.requestId, so: r.soNumber }))
        try {
          ls?.setItem(key, JSON.stringify(now))
        } catch {
          /* nothing to do */
        }
      }
      setDpRequests(open)
    } catch {
      setDpRequests([])
    }
  }, [record, day])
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
  const setLaterKeys = (next: string[]) => {
    setLater(next)
    writeLater(store(), day, next)
  }
  const park = (id: string) => setLaterKeys([...new Set([...later, id])])
  const bringBack = (id: string) => setLaterKeys(later.filter((x) => x !== id))
  // a card's button asks the assistant: the chat opens with the question
  const ask = (text: string) => {
    setChatOpen(true)
    chat.send(text)
  }

  const view = useMemo(() => {
    if (!cards) return null
    const handled = new Set(done.map((d) => d.id))
    // permits approved in this visit stay on the card (as "Approved") until all are done; permits handled earlier are gone
    const permits = cards.permits.filter((p) => !handled.has(`permit-${p.permitId}`) || shownPermits.includes(p.permitId))
    const permitsOpen = cards.permits.some((p) => !handled.has(`permit-${p.permitId}`))
    const openUnits: string[] = []
    const laterUnits: string[] = []
    const place = (unit: string) => void (later.includes(unit) ? laterUnits : openUnits).push(unit)
    if (dpRequests.length) place("dp-requests")
    if (permitsOpen) place("permits")
    if (cards.bills.length) place("bills")
    const groups = groupSingles(cards.singles)
    for (const g of groups) place(g.id)
    const progress = progressOf(done.map((d) => d.unit), openUnits, laterUnits)
    const openGroups = groups.filter((g) => !later.includes(g.id))
    return { permits, permitsOpen: permitsOpen && !later.includes("permits"), billsOpen: cards.bills.length > 0 && !later.includes("bills"), dpRequestsOpen: dpRequests.length > 0 && !later.includes("dp-requests"), openGroups, progress }
  }, [cards, done, later, shownPermits, dpRequests])

  const money = (n: number) => fmtMoney(n, lang, 0)
  const hour = Number(new Intl.DateTimeFormat("en-GB", { timeZone: "Africa/Cairo", hour: "2-digit", hour12: false }).format(new Date()))
  const greet = `${hour < 12 ? c.greetMorning : c.greetEvening}${userName ? (lang === "ar" ? ` يا ${userName}` : `, ${userName}`) : ""}.`
  const progress = view?.progress
  const laterRows: { id: string; title: string }[] = []
  if (cards) {
    if (later.includes("dp-requests") && dpRequests.length) laterRows.push({ id: "dp-requests", title: dpRequests.length === 1 ? c.dprTitleOne : fill(c.dprTitle, { n: num(dpRequests.length, lang) }) })
    if (later.includes("permits") && cards.permits.some((p) => !done.some((d) => d.id === `permit-${p.permitId}`))) laterRows.push({ id: "permits", title: cards.permits.length === 1 ? c.permitsTitleOne : fill(c.permitsTitle, { n: num(cards.permits.length, lang) }) })
    if (later.includes("bills") && cards.bills.length) laterRows.push({ id: "bills", title: fill(c.billsTag, { n: num(cards.bills.length, lang) }) })
    for (const g of groupSingles(cards.singles).filter((x) => later.includes(x.id))) laterRows.push({ id: g.id, title: groupTitle(g, lang) })
  }
  const thingsWord = (n: number) => (n === 1 ? c.thingOne : fill(c.thingMany, { n: num(n, lang) }))

  return (
    <div dir={lang === "ar" ? "rtl" : "ltr"} lang={lang} className="mx-auto max-w-3xl space-y-5">
      <header className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">
        <div className="flex items-center justify-between gap-3">
          <AssistantIcon size={40} />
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
          <p className="text-sm text-muted-foreground">{progress && progress.left ? fill(c.headlineSome, { n: thingsWord(progress.left) }) : c.headlineNone}</p>
        )}
        {cards && (
          <div className="flex flex-wrap gap-2 text-sm">
            <span className="rounded-full bg-muted px-3 py-1">{c.pillLate} <strong dir="ltr">{money(cards.money.customersOverdue)}</strong></span>
            <span className="rounded-full bg-muted px-3 py-1">{c.pillBills} <strong dir="ltr">{money(cards.money.supplierBillsThisWeek)}</strong></span>
            <span className="rounded-full bg-muted px-3 py-1">{c.pillCollected} <strong dir="ltr">{money(cards.money.collectedToday)}</strong></span>
          </div>
        )}
      </header>

      <section aria-label={c.ready} className="space-y-3">
        <div className="flex items-center justify-between gap-3">
          <h2 className="text-lg font-semibold">{c.ready}</h2>
          {progress && progress.total > 0 && <span className="text-sm text-muted-foreground">{fill(c.progress, { done: num(progress.done, lang), total: num(progress.total, lang) })}</span>}
        </div>
        {progress && progress.total > 0 && (
          <div className="h-2 overflow-hidden rounded-full bg-muted" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}>
            <div className="h-full bg-primary transition-all" style={{ width: `${Math.round((progress.done / progress.total) * 100)}%` }} />
          </div>
        )}
        {!cards && !failed && <p className="flex items-center gap-2 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> {c.loading}</p>}
        {failed && (
          <div role="alert" className="flex flex-wrap items-center justify-between gap-2 rounded-xl bg-destructive/10 px-3 py-2 text-sm text-destructive">
            {c.loadFailed}
            <Button size="sm" variant="outline" onClick={load}>{c.retry}</Button>
          </div>
        )}
        {progress && progress.left === 0 && (
          <div className="rounded-2xl border bg-card p-4 text-center">
            <strong className="block">{c.allDoneT}</strong>
            <span className="text-sm text-muted-foreground">{c.allDoneS}</span>
          </div>
        )}
        {view && view.dpRequestsOpen && (
          <DpRequestsCard
            requests={dpRequests}
            lang={lang}
            onNavigate={onNavigate}
            onClosed={(r) => {
              record([{ id: `dpr-${r.requestId}`, unit: "dp-requests", kind: "dp-request", name: r.soNumber }])
              load()
            }}
            onLater={() => park("dp-requests")}
          />
        )}
        {view && cards && view.permitsOpen && (
          <PermitsCard
            permits={view.permits}
            lang={lang}
            onApproved={(p) => {
              setShownPermits((l) => [...l, p.permitId])
              record([{ id: `permit-${p.permitId}`, unit: "permits", kind: "permit", name: p.number }])
            }}
            onLater={() => park("permits")}
            onOpenPage={() => onNavigate("delivery-permits")}
          />
        )}
        {view && cards && view.billsOpen && (
          <BillsCard
            key={cards.bills.map((b) => b.invoiceId).join(",")}
            bills={cards.bills}
            lang={lang}
            onPaid={(n, total) => {
              // its own id each time, so the card (with the bills still open) stays and the list is re-read
              record([{ id: `paid-${Date.now()}`, unit: "bills", kind: "paid", n, total }])
              load()
            }}
            onLater={() => park("bills")}
            onOpenPage={() => onNavigate("accounts-payable")}
          />
        )}
        {view?.openGroups.map((g) => (
          <RecordsCard key={g.id} group={g} lang={lang} onAsk={ask} onLater={() => park(g.id)} onOpenPage={() => onNavigate("accounts-receivable")} />
        ))}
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

      {done.length > 0 && (
        <section aria-label={c.doneH} className="space-y-2">
          <h2 className="text-lg font-semibold">{c.doneH}</h2>
          {done.map((d) => (
            <p key={d.id} className="flex items-center gap-2 rounded-xl bg-emerald-500/10 px-3 py-2 text-sm text-emerald-800 dark:text-emerald-300"><Check className="h-4 w-4 shrink-0" /> {doneText(d, lang)}</p>
          ))}
        </section>
      )}

      {onOpenMenu && (
        <footer className="flex justify-center pb-4">
          <Button variant="ghost" onClick={onOpenMenu}>{c.menu}</Button>
        </footer>
      )}

      <AskBar lang={lang} onOpen={() => setChatOpen(true)} />
      {chatOpen && <ChatSheet lang={lang} chat={chat} onClose={closeChat} />}
    </div>
  )
}
