"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import type { QuotePanel } from "@/lib/job-orders/quote-panel"
import { ownMarginFor } from "@/lib/job-orders/margin"
import { canPriceJob } from "@/lib/job-orders/quote-rules"
import { api, errorText, useInFlight } from "@/components/job-orders/shared"

// Job orders A2a: the manager prices the parts the last visit needs, makes the customer's quotation (a normal sales
// quotation), sends it and records the customer's answer. The server re-checks every price; this screen only previews.
const MARGINS = [25, 15]
const EDITABLE = ["draft", "other_price"]
const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100
const priceOf = (cost: number, margin: number) => round2(cost * (1 + margin / 100))

type Row = {
  partId: number
  name: string
  quantity: number
  kind: "stock" | "buy"
  productId: number | null
  productName: string
  available: number | null
  stockCost: number
  buyCost: string
  installed: boolean
  /** installed parts only: leave it off the quote (given free) */
  off: boolean
  /** installed parts only: this part's own margin; empty = the quote's margin */
  ownMargin: string
}
type Found = { id: number; name: string; available: number; unitCost: number }

const rowsFrom = (d: QuotePanel): Row[] =>
  d.neededParts.map((p) => {
    const line = d.quote && EDITABLE.includes(d.quote.status) ? d.lines.find((l) => l.part_id === p.partId) : undefined
    const productId = line ? line.product_id : p.productId
    const s = productId != null ? d.stock[productId] : undefined
    const kind: Row["kind"] = line ? (line.kind === "stock" ? "stock" : "buy") : s ? "stock" : "buy"
    return {
      partId: p.partId,
      name: p.name,
      quantity: p.quantity,
      kind,
      productId: kind === "stock" ? productId : null,
      productName: kind === "stock" ? (line?.name ?? p.name) : "",
      available: kind === "stock" && s ? s.available : null,
      stockCost: kind === "stock" && s ? s.unitCost : 0,
      buyCost: line && line.kind === "buy" ? String(line.unit_cost) : "",
      installed: p.installed,
      off: p.installed && !!d.quote && EDITABLE.includes(d.quote.status) && !line,
      ownMargin: line && p.installed && line.kind === "stock" ? ownMarginFor(Number(line.unit_cost), Number(line.unit_price), Number(d.quote!.margin_pct)) : "",
    }
  })

export function PartsQuotePanel({ jobId, jobStatus, onChanged }: { jobId: number; jobStatus: string; onChanged: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const guard = useInFlight()
  const [data, setData] = useState<QuotePanel | null>(null)
  const [failed, setFailed] = useState(false)
  const [rows, setRows] = useState<Row[]>([])
  const [margin, setMargin] = useState<number | null>(null)
  const [otherMargin, setOtherMargin] = useState(false)
  const [labour, setLabour] = useState("")
  const [note, setNote] = useState("")
  const [saving, setSaving] = useState(false)
  const [searchRow, setSearchRow] = useState<number | null>(null)
  const [searchText, setSearchText] = useState("")
  const [found, setFound] = useState<Found[] | null>(null)

  const load = useCallback(async () => {
    const r = await api(`/api/job-orders/${jobId}/quote`)
    if (!r.ok) return setFailed(true)
    const d = r.data as QuotePanel
    setFailed(false)
    setData(d)
    setRows(rowsFrom(d))
    const editing = d.quote && EDITABLE.includes(d.quote.status)
    setMargin(editing ? Number(d.quote!.margin_pct) : null)
    setOtherMargin(editing ? !MARGINS.includes(Number(d.quote!.margin_pct)) : false)
    setLabour(editing && Number(d.quote!.labour) > 0 ? String(d.quote!.labour) : "")
    setNote("")
  }, [jobId])
  useEffect(() => {
    load()
  }, [load])

  if (failed) return null
  if (!data) return <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />
  if (data.neededParts.length === 0 && !data.quote) return null

  const quote = data.quote
  const ended = jobStatus === "closed" || jobStatus === "cancelled"
  const canPrice = canPriceJob(jobStatus, quote?.status ?? null, data.neededParts.length)
  const fail = (r: { data: any }) => toast({ title: t("message.error"), description: errorText(r.data, language, t("jobs.save-failed")), variant: "destructive" })
  const after = (title: string) => {
    toast({ title })
    load()
    onChanged()
  }

  const setRow = (i: number, patch: Partial<Row>) => setRows((rs) => rs.map((r, j) => (j === i ? { ...r, ...patch } : r)))
  const costOf = (r: Row) => (r.kind === "stock" ? r.stockCost : Number(r.buyCost) || 0)
  const labourNum = Number(labour) || 0
  const marginOf = (r: Row) => (r.installed && r.ownMargin.trim() !== "" ? Number(r.ownMargin) : margin)
  const onQuote = rows.filter((r) => !r.off)
  const total = margin === null ? null : round2(onQuote.reduce((sum, r) => sum + r.quantity * priceOf(costOf(r), marginOf(r) ?? margin), 0) + labourNum)

  const search = async (i: number) => {
    setSearchRow(i)
    setFound(null)
    const r = await api(`/api/job-orders/lookups?kind=products&q=${encodeURIComponent(searchText)}`)
    setFound(r.ok ? r.data?.products || [] : [])
  }
  const pick = (i: number, p: Found) => {
    setRow(i, { kind: "stock", productId: p.id, productName: p.name, available: p.available, stockCost: p.unitCost })
    setSearchRow(null)
    setFound(null)
    setSearchText("")
  }

  const save = () => guard(saveNow)
  const saveNow = async () => {
    if (margin === null) return toast({ title: t("jobs.quote.choose-margin"), variant: "destructive" })
    if (onQuote.length === 0) return toast({ title: t("jobs.quote.no-parts-on-quote"), variant: "destructive" })
    if (onQuote.some((r) => r.installed && r.ownMargin.trim() !== "" && !(Number(r.ownMargin) >= 0 && Number(r.ownMargin) <= 500))) return toast({ title: t("jobs.quote.choose-margin"), variant: "destructive" })
    if (rows.some((r) => !r.off && r.kind === "stock" && r.productId === null)) return toast({ title: t("jobs.quote.pick-product"), variant: "destructive" })
    if (rows.some((r) => !r.off && r.kind === "buy" && !(Number(r.buyCost) > 0))) return toast({ title: t("jobs.quote.need-price"), variant: "destructive" })
    const body = {
      marginPct: margin,
      labour: labourNum,
      parts: onQuote.map((r) => ({
        partId: r.partId,
        ...(r.installed && r.ownMargin.trim() !== "" ? { marginPct: Number(r.ownMargin) } : {}),
        kind: r.kind,
        productId: r.kind === "stock" ? r.productId : null,
        name: r.kind === "stock" ? r.productName || r.name : r.name,
        quantity: r.quantity,
        unitCost: costOf(r),
      })),
    }
    setSaving(true)
    const r = await api(`/api/job-orders/${jobId}/quote`, { method: quote && EDITABLE.includes(quote.status) ? "PATCH" : "POST", body })
    setSaving(false)
    if (!r.ok) return fail(r)
    after(t("jobs.quote.saved"))
  }
  const send = () => guard(sendNow)
  const sendNow = async () => {
    setSaving(true)
    const r = await api(`/api/job-orders/${jobId}/quote/send`, { method: "POST" })
    setSaving(false)
    if (!r.ok) return fail(r)
    after(t("jobs.quote.sent"))
  }
  const answer = (a: "approved" | "refused" | "other_price") => guard(() => answerNow(a))
  const answerNow = async (a: "approved" | "refused" | "other_price") => {
    setSaving(true)
    const r = await api(`/api/job-orders/${jobId}/quote/answer`, { method: "POST", body: { answer: a, note: note.trim() || undefined } })
    setSaving(false)
    if (!r.ok) return fail(r)
    after(t("jobs.quote.answered"))
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("jobs.quote.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        {quote && (
          <div className="flex flex-wrap items-center gap-3">
            {quote.quotation_number && <span className="font-semibold" dir="ltr">{quote.quotation_number}</span>}
            <span className="text-muted-foreground">{t(`jobs.quote.status.${quote.status}`)}</span>
            <a className="text-primary underline" href={`/api/quotations/generate?id=${quote.quotation_id}`} target="_blank" rel="noreferrer">
              {t("jobs.quote.open")}
            </a>
            {quote.answer_note && <span>{quote.answer_note}</span>}
          </div>
        )}

        {canPrice && (
          <>
            <ul className="flex flex-col gap-3">
              {rows.map((r, i) => (
                <li key={r.partId} className="flex flex-col gap-2 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold">{r.name}</span>
                    <span className="text-muted-foreground">
                      {t("jobs.quote.qty")}: {r.quantity}
                    </span>
                    {r.installed && <span className="rounded bg-muted px-2 py-0.5 text-xs">{t("jobs.quote.installed")}</span>}
                  </div>
                  {r.installed && (
                    <div className="flex flex-wrap items-end gap-3">
                      <label className="flex items-center gap-2">
                        <input type="checkbox" checked={!r.off} onChange={(e) => setRow(i, { off: !e.target.checked })} />
                        {t("jobs.quote.on-quote")}
                      </label>
                      {!r.off && (
                        <div className="flex flex-col gap-1">
                          <Label htmlFor={`own-${r.partId}`}>{t("jobs.quote.own-margin")}</Label>
                          <Input id={`own-${r.partId}`} className="w-24" type="number" inputMode="decimal" min="0" max="500" dir="ltr" placeholder={margin === null ? "" : String(margin)} value={r.ownMargin} onChange={(e) => setRow(i, { ownMargin: e.target.value })} />
                        </div>
                      )}
                    </div>
                  )}
                  {r.off && <p className="text-muted-foreground">{t("jobs.quote.free-part")}</p>}
                  <div className="flex flex-wrap gap-2" role="group" aria-label={r.name}>
                    <Button type="button" size="sm" variant={r.kind === "stock" ? "default" : "outline"} aria-pressed={r.kind === "stock"} onClick={() => setRow(i, { kind: "stock" })}>
                      {t("jobs.quote.from-stock")}
                    </Button>
                    <Button type="button" size="sm" variant={r.kind === "buy" ? "default" : "outline"} aria-pressed={r.kind === "buy"} onClick={() => setRow(i, { kind: "buy" })}>
                      {t("jobs.quote.buy")}
                    </Button>
                  </div>
                  {r.kind === "stock" && (
                    <div className="flex flex-col gap-2">
                      {r.productId !== null && searchRow !== i && (
                        <div className="flex flex-wrap items-center gap-3">
                          <span>{r.productName}</span>
                          <span className="text-muted-foreground">
                            {t("jobs.quote.available")}: {r.available ?? 0}
                          </span>
                          <span className="text-muted-foreground">
                            {t("jobs.quote.stock-cost")}: {r.stockCost}
                          </span>
                          <Button type="button" size="sm" variant="ghost" onClick={() => setSearchRow(i)}>
                            {t("jobs.quote.change")}
                          </Button>
                        </div>
                      )}
                      {(r.productId === null || searchRow === i) && (
                        <div className="flex flex-col gap-2">
                          <div className="flex gap-2">
                            <Input
                              aria-label={t("jobs.quote.search")}
                              placeholder={t("jobs.quote.search")}
                              value={searchRow === i ? searchText : ""}
                              onFocus={() => setSearchRow(i)}
                              onChange={(e) => setSearchText(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && search(i)}
                            />
                            <Button type="button" variant="outline" onClick={() => search(i)}>
                              {t("jobs.quote.search-btn")}
                            </Button>
                          </div>
                          {searchRow === i && found && found.length === 0 && <p className="text-muted-foreground">{t("jobs.quote.no-results")}</p>}
                          {searchRow === i && found && found.length > 0 && (
                            <ul className="flex flex-col gap-1">
                              {found.map((p) => (
                                <li key={p.id}>
                                  <button type="button" onClick={() => pick(i, p)} className="flex w-full flex-wrap gap-3 rounded-md border p-2 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">
                                    <span>{p.name}</span>
                                    <span className="text-muted-foreground">
                                      {t("jobs.quote.available")}: {p.available}
                                    </span>
                                    <span className="text-muted-foreground">
                                      {t("jobs.quote.stock-cost")}: {p.unitCost}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                  {r.kind === "buy" && (
                    <div className="flex max-w-xs flex-col gap-1">
                      <Label htmlFor={`buy-${r.partId}`}>{t("jobs.quote.buy-cost")}</Label>
                      <Input id={`buy-${r.partId}`} type="number" inputMode="decimal" min="0" step="0.01" dir="ltr" value={r.buyCost} onChange={(e) => setRow(i, { buyCost: e.target.value })} />
                    </div>
                  )}
                  {margin !== null && !r.off && (
                    <span className="text-muted-foreground">
                      {t("jobs.quote.price")}: {priceOf(costOf(r), marginOf(r) ?? margin)}
                    </span>
                  )}
                </li>
              ))}
            </ul>

            <div className="flex flex-col gap-2">
              <span className="font-semibold">{t("jobs.quote.margin")}</span>
              <div className="flex flex-wrap items-center gap-2" role="group" aria-label={t("jobs.quote.margin")}>
                {MARGINS.map((m) => (
                  <Button
                    key={m}
                    type="button"
                    size="sm"
                    variant={!otherMargin && margin === m ? "default" : "outline"}
                    aria-pressed={!otherMargin && margin === m}
                    onClick={() => {
                      setOtherMargin(false)
                      setMargin(m)
                    }}
                  >
                    <span dir="ltr">{m}%</span>
                  </Button>
                ))}
                <Button
                  type="button"
                  size="sm"
                  variant={otherMargin ? "default" : "outline"}
                  aria-pressed={otherMargin}
                  onClick={() => {
                    setOtherMargin(true)
                    setMargin(null)
                  }}
                >
                  {t("jobs.quote.margin-other")}
                </Button>
                {otherMargin && (
                  <Input
                    aria-label={t("jobs.quote.margin-other")}
                    className="w-24"
                    type="number"
                    inputMode="decimal"
                    min="0"
                    max="500"
                    dir="ltr"
                    value={margin ?? ""}
                    onChange={(e) => setMargin(e.target.value === "" ? null : Number(e.target.value))}
                  />
                )}
              </div>
            </div>

            <div className="flex max-w-xs flex-col gap-1">
              <Label htmlFor={`labour-${jobId}`}>{t("jobs.quote.labour")}</Label>
              <Input id={`labour-${jobId}`} type="number" inputMode="decimal" min="0" step="0.01" dir="ltr" value={labour} onChange={(e) => setLabour(e.target.value)} />
            </div>

            <p className="font-semibold">
              {t("jobs.quote.total")}: {total ?? "-"}
            </p>
            <Button type="button" className="self-start" disabled={saving} onClick={save}>
              {quote && EDITABLE.includes(quote.status) ? t("jobs.quote.save") : t("jobs.quote.create")}
            </Button>
          </>
        )}

        {!ended && quote && EDITABLE.includes(quote.status) && (
          <Button type="button" variant="outline" className="self-start" disabled={saving} onClick={send}>
            {t("jobs.quote.send")}
          </Button>
        )}

        {!ended && quote?.status === "sent" && (
          <div className="flex flex-col gap-2">
            <Label htmlFor={`note-${jobId}`}>{t("jobs.quote.note")}</Label>
            <Textarea id={`note-${jobId}`} maxLength={500} value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2">
              <Button type="button" disabled={saving} onClick={() => answer("approved")}>
                {t("jobs.quote.answer-approved")}
              </Button>
              <Button type="button" variant="destructive" disabled={saving} onClick={() => answer("refused")}>
                {t("jobs.quote.answer-refused")}
              </Button>
              <Button type="button" variant="outline" disabled={saving} onClick={() => answer("other_price")}>
                {t("jobs.quote.answer-other")}
              </Button>
            </div>
          </div>
        )}

        {quote?.status === "approved" && (
          <div className="grid gap-4 sm:grid-cols-2">
            <section className="flex flex-col gap-1">
              <h3 className="font-semibold">{t("jobs.quote.reserved")}</h3>
              <ul>
                {data.reserved.map((x) => (
                  <li key={x.name}>
                    {x.name} x{x.quantity}
                  </li>
                ))}
              </ul>
            </section>
            <section className="flex flex-col gap-1">
              <h3 className="font-semibold">{t("jobs.quote.to-buy")}</h3>
              <ul>
                {data.toBuy.map((x, i) => (
                  <li key={`${x.name}-${i}`}>
                    {x.name} x{x.quantity}
                  </li>
                ))}
              </ul>
            </section>
          </div>
        )}
      </CardContent>
    </Card>
  )
}
