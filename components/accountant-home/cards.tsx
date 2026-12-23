"use client"
// The cards of "Ready for you" (mockup Option B): one each for signed permits, supplier bills, late customers and orders to invoice.
// Their buttons build the proposal here and send it to /api/ai/accountant-chat/confirm (nothing is saved before).
import { ReceiptPicker } from "@/components/ai-assistant/receipt-picker"
import { useRef, useState } from "react"
import { Check, ChevronDown, ChevronUp, Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { sentSignedFiles } from "@/lib/dp-signed-choice"
import { AP_METHODS, billsProposal, billsWord, COPY, defaultMethod, fill, fmtMoney, foldRecords, groupTitle, methodLabel, num, newBillKey, permitApproveProposal, pretick, type ApMethod, type HomeBill, type HomeGroup, type HomePermit, type HomeSingle, type Lang } from "./copy"
import { BillResults, confirmProposal, uploadReceipt, type BillResult } from "./proposals"

const TAG = "text-[11px] font-semibold tracking-wide"
export const Card = ({ children, label }: { children: React.ReactNode; label: string }) => (
  <article aria-label={label} className="space-y-3 rounded-2xl border bg-card p-4 shadow-sm">{children}</article>
)

// ---------------------------------------------------------------- permits
function PermitRow({ p, lang, onApproved }: { p: HomePermit; lang: Lang; onApproved: (p: HomePermit) => void }) {
  const c = COPY[lang]
  const [paper, setPaper] = useState<{ state: "closed" } | { state: "loading" } | { state: "ready"; files: { url: string; name: string }[] } | { state: "failed"; message: string }>({ state: "closed" })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [ok, setOk] = useState(false)
  const inFlight = useRef(false)

  const togglePaper = async () => {
    if (paper.state === "ready" || paper.state === "loading") return setPaper({ state: "closed" })
    setPaper({ state: "loading" })
    try {
      // the same list the permits screen reads; the sent signed photos only
      const res = await fetch(`/api/delivery-permits?id=${p.permitId}`)
      const body = await res.json().catch(() => null)
      const permit = Array.isArray(body) ? body[0] : null
      if (!res.ok || !permit) return setPaper({ state: "failed", message: c.paperFailed })
      const files = sentSignedFiles<any>(permit.files).filter((f: any) => f.fileType === "SIGNED_PERMIT" && f.fileUrl)
      const list = files.length ? files.map((f: any) => ({ url: f.fileUrl as string, name: f.fileName || p.number })) : permit.signedDocumentUrl ? [{ url: permit.signedDocumentUrl as string, name: p.number }] : []
      setPaper({ state: "ready", files: list })
    } catch {
      setPaper({ state: "failed", message: c.paperFailed })
    }
  }

  const approve = async () => {
    if (inFlight.current) return
    inFlight.current = true
    setSaving(true)
    setError(null)
    const out = await confirmProposal(permitApproveProposal(p, c.approve), null, c.genericError)
    inFlight.current = false
    setSaving(false)
    if (out.ok) {
      setOk(true)
      onApproved(p)
    } else setError(out.message || c.genericError)
  }

  return (
    <div className="space-y-2 rounded-xl border bg-muted/40 p-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <p className="font-semibold"><span dir="ltr">{p.number}</span> · {p.customer}</p>
          <p className="text-xs text-muted-foreground" dir="ltr">{p.soNumber}</p>
        </div>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="ghost" onClick={togglePaper} aria-expanded={paper.state !== "closed"}>{paper.state === "closed" || paper.state === "failed" ? c.seePaper : c.hidePaper}</Button>
          {ok ? (
            <span className="flex items-center gap-1 text-sm font-medium text-emerald-700 dark:text-emerald-400" role="status"><Check className="h-4 w-4" /> {c.approved}</span>
          ) : (
            <Button size="sm" onClick={approve} disabled={saving}>{saving ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : null}{saving ? c.approving : c.approve}</Button>
          )}
        </div>
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {paper.state === "loading" && <p className="text-sm text-muted-foreground">{c.paperLoading}</p>}
      {paper.state === "failed" && <p role="alert" className="text-sm text-destructive">{paper.message}</p>}
      {paper.state === "ready" &&
        (paper.files.length === 0 ? (
          <p className="text-sm text-muted-foreground">{c.paperNone}</p>
        ) : (
          <div className="space-y-2">
            {paper.files.map((f, i) =>
              /\.pdf(\?|$)/i.test(f.url) ? (
                <iframe key={i} src={f.url} title={`${f.name} ${i + 1}`} className="h-72 w-full rounded-lg border" />
              ) : (
                // eslint-disable-next-line @next/next/no-img-element
                <img key={i} src={f.url} alt={`${f.name} ${i + 1}`} className="max-h-96 w-full rounded-lg border object-contain" />
              ),
            )}
          </div>
        ))}
    </div>
  )
}

export function PermitsCard({ permits, lang, onApproved, onLater, onOpenPage }: { permits: HomePermit[]; lang: Lang; onApproved: (p: HomePermit) => void; onLater: () => void; onOpenPage: () => void }) {
  const c = COPY[lang]
  return (
    <Card label={c.permitsTag}>
      <div>
        <span className={`${TAG} text-primary`}>{c.permitsTag}</span>
        <h3 className="text-lg font-semibold">{permits.length === 1 ? c.permitsTitleOne : fill(c.permitsTitle, { n: num(permits.length, lang) })}</h3>
        <p className="text-sm text-muted-foreground">{c.permitsWhy}</p>
      </div>
      {permits.map((p) => <PermitRow key={p.permitId} p={p} lang={lang} onApproved={onApproved} />)}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={onLater}>{c.later}</Button>
        <Button variant="ghost" size="sm" onClick={onOpenPage}>{c.openPage}</Button>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- supplier bills
export function BillsCard({ bills, lang, onPaid, onLater, onOpenPage }: { bills: HomeBill[]; lang: Lang; onPaid: (paidCount: number, total: number) => void; onLater: () => void; onOpenPage: () => void }) {
  const c = COPY[lang]
  const [ticked, setTicked] = useState<Set<number>>(() => pretick(bills))
  const [more, setMore] = useState(false)
  const [chosen, setChosen] = useState<ApMethod | null>(null)
  const [file, setFile] = useState<File | null>(null)
  const [receiptUrl, setReceiptUrl] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [results, setResults] = useState<BillResult[] | null>(null)
  // a retry after a partial failure re-sends the SAME proposal (same keys), so a bill that was saved is not paid twice
  const keys = useRef(new Map<number, { left: number; key: string }>())
  const inFlight = useRef(false)

  const urgent = bills.filter((b) => b.urgent)
  const later = bills.filter((b) => !b.urgent)
  const folded = urgent.length ? urgent : bills.slice(0, 5)
  const shown = more ? bills : folded
  const hiddenCount = bills.length - shown.length
  const picked = bills.filter((b) => ticked.has(b.invoiceId))
  const method = chosen ?? defaultMethod(bills, ticked) // what the person picked, else the supplier's last method
  const sum = Math.round(picked.reduce((s, b) => s + b.left, 0) * 100) / 100
  const lateText = (due: string) => {
    const days = Math.round((Date.now() - Date.parse(`${due}T00:00:00Z`)) / 86400000)
    return days > 1 ? fill(c.lateDays, { n: num(days, lang) }) : days === 1 ? c.lateOne : days === 0 ? c.dueToday : fill(c.dueOn, { d: due })
  }

  const pay = async () => {
    if (inFlight.current || !picked.length) return
    if (!file && !receiptUrl) return setError(c.receiptNeeded)
    inFlight.current = true
    setSaving(true)
    setError(null)
    try {
      let url = receiptUrl
      if (!url && file) {
        const up = await uploadReceipt(file, c.receiptFailed)
        if ("error" in up) return setError(up.error)
        url = up.url
        setReceiptUrl(url)
      }
      // a bill whose data has not changed keeps its key, so Retry after a partial failure never pays it twice
      const keyFor = (b: HomeBill) => {
        const known = keys.current.get(b.invoiceId)
        if (known && known.left === b.left) return known.key
        const key = newBillKey()
        keys.current.set(b.invoiceId, { left: b.left, key })
        return key
      }
      const proposal = billsProposal(bills, ticked, method, `${billsWord(picked.length, lang)} · ${methodLabel(method, lang)}`, keyFor)
      const out = await confirmProposal(proposal, url, c.genericError)
      if (out.results) setResults(out.results)
      if (out.ok) {
        onPaid(picked.length, sum)
      } else {
        // some bills may be saved and some not: the list below says which; Retry sends the same keys, so nothing is paid twice
        setError(out.message || c.paidSome)
      }
    } finally {
      inFlight.current = false
      setSaving(false)
    }
  }

  return (
    <Card label={fill(c.billsTag, { n: num(bills.length, lang) })}>
      <div>
        <span className={`${TAG} text-amber-700 dark:text-amber-400`}>{fill(c.billsTag, { n: num(bills.length, lang) })}</span>
        <h3 className="text-lg font-semibold">{urgent.length ? fill(c.billsTitle, { n: num(bills.length, lang), u: num(urgent.length, lang) }) : fill(c.billsTitleNone, { n: num(bills.length, lang) })}</h3>
        <p className="text-sm text-muted-foreground">{c.billsWhy}</p>
      </div>
      <div className="divide-y rounded-xl border">
        {shown.map((b) => (
          <label key={b.invoiceId} className="flex min-h-11 cursor-pointer items-center gap-3 px-3 py-2">
            <input type="radio" name="home-bill" className="h-4 w-4" checked={ticked.has(b.invoiceId)} disabled={saving} onChange={() => setTicked(new Set([b.invoiceId]))} />
            <span className="min-w-0 flex-1">
              <span className="block truncate font-medium">{b.supplier} <span dir="ltr" className="text-xs text-muted-foreground">{b.number}</span></span>
              <span className={`block text-xs ${b.urgent ? "text-destructive" : "text-muted-foreground"}`}>{b.urgent ? lateText(b.due) : fill(c.dueOn, { d: b.due })}</span>
            </span>
            <span dir="ltr" className="whitespace-nowrap font-semibold tabular-nums">{fmtMoney(b.left, lang)}</span>
          </label>
        ))}
      </div>
      {(hiddenCount > 0 || (more && later.length > 0)) && (
        <Button variant="ghost" size="sm" onClick={() => {
          // folding the not-due bills away also unticks them, so only bills on screen are ever paid
          if (more) setTicked((s) => new Set([...s].filter((id) => folded.some((b) => b.invoiceId === id))))
          setMore((v) => !v)
        }}>
          {more ? <ChevronUp className="me-1 h-4 w-4" /> : <ChevronDown className="me-1 h-4 w-4" />}
          {more ? c.hideMore : fill(c.showMore, { n: num(hiddenCount, lang) })}
        </Button>
      )}
      <fieldset className="space-y-2" disabled={saving}>
        <legend className="mb-1 text-xs font-medium text-muted-foreground">{c.method}</legend>
        <div className="flex flex-wrap gap-2" role="radiogroup" aria-label={c.method}>
          {AP_METHODS.map((m) => (
            <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setChosen(m)} className={`min-h-9 rounded-full border px-3 py-1 text-sm ${method === m ? "border-primary bg-primary text-primary-foreground" : "bg-card hover:border-primary"}`}>
              {methodLabel(m, lang)}
            </button>
          ))}
        </div>
        <ReceiptPicker label={c.receipt} choose={c.chooseFile} none={c.noFile} fileName={file?.name} onPick={(f) => { setFile(f); setReceiptUrl(null) }} />
      </fieldset>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      {results && <BillResults results={results} lang={lang} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={pay} disabled={saving || !picked.length}>
          {saving ? <Loader2 className="me-1 h-4 w-4 animate-spin" /> : null}
          {saving ? c.paying : picked.length ? fill(c.pay, { w: billsWord(picked.length, lang), amount: fmtMoney(sum, lang) }) : c.payTick}
        </Button>
        <Button variant="ghost" size="sm" onClick={onLater} disabled={saving}>{c.later}</Button>
        <Button variant="ghost" size="sm" onClick={onOpenPage}>{c.openPage}</Button>
      </div>
    </Card>
  )
}

// ---------------------------------------------------------------- late customers / orders to invoice (one card each)
function RecordDetails({ single, lang, onAsk }: { single: HomeSingle; lang: Lang; onAsk: (text: string) => void }) {
  const c = COPY[lang]
  const d = single.data || {}
  const overdue = single.kind === "overdue_customer"
  const money = (n: number) => fmtMoney(n, lang)
  // the invoice data has permit ids, but the invoice is made from a card the assistant builds and the person confirms
  const ask = overdue ? fill(c.overdueAsk, { c: d.customer }) : fill(c.invoiceAsk, { so: d.soNumber })
  return (
    <div className="space-y-3 bg-muted/40 p-3 text-sm">
      <p className="text-muted-foreground">{overdue ? fill(c.overdueWhy, { amount: money(d.left), n: num(Number(d.invoices), lang), days: num(single.urgency, lang) }) : c.invoiceWhy}</p>
      <dl className="space-y-1">
        {overdue ? (
          <>
            <div className="flex justify-between gap-3"><dt>{c.owed}</dt><dd className="font-semibold">{money(d.left)}</dd></div>
            <div className="flex justify-between gap-3"><dt>{c.invoicesN}</dt><dd>{num(Number(d.invoices), lang)}</dd></div>
            <div className="flex justify-between gap-3"><dt>{c.oldestDue}</dt><dd dir="ltr">{d.oldestDue}</dd></div>
          </>
        ) : (
          <>
            <div className="flex justify-between gap-3"><dt>{c.customer}</dt><dd>{d.customer}</dd></div>
            <div className="flex justify-between gap-3"><dt>{c.permits}</dt><dd dir="ltr">{(d.permits || []).map((p: any) => p.number).join(", ")}</dd></div>
          </>
        )}
      </dl>
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => onAsk(ask)}>{overdue ? c.overdueButton : c.invoiceButton}</Button>
        {overdue && <Button variant="outline" onClick={() => onAsk(fill(c.overdueRemindAsk, { c: d.customer }))}>{c.overdueRemind}</Button>}
      </div>
    </div>
  )
}

export function RecordsCard({ group, lang, onAsk, onLater, onOpenPage }: { group: HomeGroup; lang: Lang; onAsk: (text: string) => void; onLater: () => void; onOpenPage: () => void }) {
  const c = COPY[lang]
  const [open, setOpen] = useState<string | null>(null)
  const [all, setAll] = useState(false)
  const overdue = group.kind === "overdue_customer"
  const tag = fill(overdue ? c.tagOverdue : c.tagInvoice, { n: num(group.items.length, lang) })
  const { shown, hidden } = foldRecords(group.items, all)
  return (
    <Card label={tag}>
      <div>
        <span className={`${TAG} ${overdue ? "text-destructive" : "text-primary"}`}>{tag}</span>
        <h3 className="text-lg font-semibold">{groupTitle(group, lang)}</h3>
        <p className="text-sm text-muted-foreground">{overdue ? c.lateGroupWhy : c.invoiceGroupWhy}</p>
      </div>
      <ul className="divide-y overflow-hidden rounded-xl border">
        {shown.map((s) => {
          const d = s.data || {}
          const selected = open === s.key
          return (
            <li key={s.key}>
              <button type="button" onClick={() => setOpen(selected ? null : s.key)} aria-expanded={selected} className={`flex min-h-11 w-full items-center gap-3 px-3 py-2 text-start hover:bg-muted/60 ${selected ? "bg-muted/60" : ""}`}>
                {selected ? <ChevronUp className="h-4 w-4 shrink-0" aria-hidden="true" /> : <ChevronDown className="h-4 w-4 shrink-0" aria-hidden="true" />}
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">{overdue ? d.customer : <><span dir="ltr">{d.soNumber}</span> · {d.customer}</>}</span>
                  {overdue ? (
                    <span className="block text-xs text-destructive">{fill(s.urgency === 1 ? c.daysLateOne : c.daysLate, { n: num(s.urgency, lang) })}</span>
                  ) : (
                    <span className="block truncate text-xs text-muted-foreground"><span dir="ltr">{(d.permits || []).map((p: any) => p.number).join(", ")}</span></span>
                  )}
                </span>
                {overdue && <span dir="ltr" className="whitespace-nowrap font-semibold tabular-nums">{fmtMoney(d.left, lang)}</span>}
              </button>
              {selected && <RecordDetails single={s} lang={lang} onAsk={onAsk} />}
            </li>
          )
        })}
      </ul>
      {(hidden > 0 || all) && (
        <Button variant="ghost" size="sm" onClick={() => {
          // folding closes the open row, so no details stay open out of sight
          if (all) setOpen(null)
          setAll((v) => !v)
        }}>
          {all ? <ChevronUp className="me-1 h-4 w-4" /> : <ChevronDown className="me-1 h-4 w-4" />}
          {all ? c.showFewerRows : fill(c.showAllRows, { n: num(group.items.length, lang) })}
        </Button>
      )}
      <div className="flex flex-wrap gap-2">
        <Button variant="ghost" size="sm" onClick={onLater}>{c.later}</Button>
        <Button variant="ghost" size="sm" onClick={onOpenPage}>{c.openPage}</Button>
      </div>
    </Card>
  )
}
