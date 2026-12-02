"use client"

import { useCallback, useEffect, useState } from "react"
import { Loader2, Plus, Trash2 } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"
import type { PurchaseRow, PurchasesPanel as PanelData } from "@/lib/job-orders/purchases"
import { api, errorText, useInFlight } from "@/components/job-orders/shared"

// Job orders A2b (manager): the job's purchase records PUR-<year>-0001. The manager records what a worker bought, with
// the shop receipt, confirms each record («تأكيد»), or corrects it («تصحيح»: a new record replaces it, the old one is
// kept). Workers never see this panel (it carries prices).
type PaidBy = "advance" | "transfer" | "company" | "worker"
type LineKind = "part" | "transport"
type LineDraft = { kind: LineKind; name: string; quantity: string; unitPrice: string; partId: number | null; productId: number | null }
type Draft = {
  correcting: PurchaseRow | null
  workerId: string
  paidBy: PaidBy
  advanceId: string
  shop: string
  boughtOn: string
  bookletNumber: string
  note: string
  lines: LineDraft[]
}

const STATE_KEY: Record<string, string> = {
  to_check: "purchases.state.to_check",
  confirmed: "purchases.state.confirmed",
  corrected: "purchases.state.corrected",
}
const STATE_TONE: Record<string, string> = {
  to_check: "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100",
  confirmed: "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100",
  corrected: "bg-muted text-muted-foreground line-through",
}
const PAID_KEY: Record<PaidBy, string> = { advance: "purchases.paid.advance", transfer: "purchases.paid.transfer", company: "purchases.paid.company", worker: "purchases.paid.worker" }
// HEIC does not show in <img> outside Safari: those fall back to a link.
const IMAGE = /\.(jpe?g|png|gif|webp)$/i
const receiptUrl = (p: PurchaseRow) => `/api/job-orders/purchases/${p.id}/receipt?v=${encodeURIComponent(p.receipt_path ?? "")}`

const today = () => new Date().toISOString().slice(0, 10)
const emptyLine = (kind: LineKind = "part"): LineDraft => ({ kind, name: "", quantity: "1", unitPrice: "", partId: null, productId: null })
const lineCents = (l: LineDraft) => Math.round(Number(l.quantity || 0) * Number(l.unitPrice || 0) * 100)
const amount = (n: number) => n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 })

export function PurchasesPanel({ jobId, jobStatus, onChanged }: { jobId: number; jobStatus: string; onChanged: () => void }) {
  const { t, language } = useI18n()
  const { toast } = useToast()
  const guard = useInFlight()
  const [data, setData] = useState<PanelData | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<Draft | null>(null)
  const [saving, setSaving] = useState(false)
  const [busy, setBusy] = useState<number | null>(null)
  // «back to stock» after a cancel: the line being given a product, and the product search
  const [stocking, setStocking] = useState<{ purchaseId: number; lineId: number } | null>(null)
  const [searchText, setSearchText] = useState("")
  const [found, setFound] = useState<{ id: number; name: string; available: number }[] | null>(null)
  const ended = jobStatus === "closed" || jobStatus === "cancelled"

  const load = useCallback(async () => {
    const r = await api(`/api/job-orders/${jobId}/purchases`)
    if (!r.ok) return setFailed(true)
    setFailed(false)
    setData(r.data as PanelData)
  }, [jobId])
  useEffect(() => {
    load()
  }, [load])

  const oops = (d: any) => toast({ title: t("message.error"), description: errorText(d, language, t("jobs.save-failed")), variant: "destructive" })
  const refresh = () => {
    load()
    onChanged()
  }

  const openNew = () =>
    setDraft({
      correcting: null,
      workerId: data?.workers.length === 1 ? String(data.workers[0].id) : "",
      paidBy: "advance",
      advanceId: "",
      shop: "",
      boughtOn: today(),
      bookletNumber: "",
      note: "",
      lines: [emptyLine()],
    })
  const openCorrect = (p: PurchaseRow) =>
    setDraft({
      correcting: p,
      workerId: String(p.worker_id),
      paidBy: p.paid_by,
      advanceId: p.advance_id === null ? "" : String(p.advance_id),
      shop: p.shop ?? "",
      boughtOn: String(p.bought_on).slice(0, 10),
      bookletNumber: p.booklet_number ?? "",
      note: p.note ?? "",
      lines: p.lines.map((l) => ({
        kind: l.kind,
        name: l.name,
        quantity: String(l.quantity),
        unitPrice: String(l.unit_price),
        partId: l.part_id === null ? null : Number(l.part_id),
        productId: l.product_id === null ? null : Number(l.product_id),
      })),
    })

  const setLine = (i: number, patch: Partial<LineDraft>) => setDraft((d) => (d ? { ...d, lines: d.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) } : d))

  const save = () => guard(saveNow)
  const saveNow = async () => {
    if (!draft) return
    const body = {
      advanceId: draft.paidBy === "advance" && draft.advanceId ? Number(draft.advanceId) : null,
      paidBy: draft.paidBy,
      shop: draft.shop,
      boughtOn: draft.boughtOn,
      bookletNumber: draft.bookletNumber,
      note: draft.note,
      lines: draft.lines.map((l) => ({ kind: l.kind, name: l.name, quantity: Number(l.quantity), unitPrice: Number(l.unitPrice), partId: l.partId, productId: l.productId })),
    }
    setSaving(true)
    const r = draft.correcting
      ? await api(`/api/job-orders/purchases/${draft.correcting.id}`, { method: "PATCH", body: { action: "correct", ...body } })
      : await api(`/api/job-orders/${jobId}/purchases`, { method: "POST", body: { ...body, workerId: Number(draft.workerId) } })
    setSaving(false)
    if (!r.ok) return oops(r.data)
    toast({ title: draft.correcting ? t("purchases.corrected-done") : t("purchases.made-done") })
    setDraft(null)
    refresh()
  }

  const confirm = (p: PurchaseRow) => guard(() => confirmNow(p))
  const confirmNow = async (p: PurchaseRow) => {
    setBusy(p.id)
    const r = await api(`/api/job-orders/purchases/${p.id}`, { method: "PATCH", body: { action: "confirm" } })
    setBusy(null)
    if (!r.ok) return oops(r.data)
    toast({ title: t("purchases.confirmed-done") })
    refresh()
  }

  const searchProducts = async () => {
    setFound(null)
    const r = await api(`/api/job-orders/lookups?kind=products&q=${encodeURIComponent(searchText)}`)
    setFound(r.ok ? r.data?.products || [] : [])
  }
  const closeStocking = () => {
    setStocking(null)
    setSearchText("")
    setFound(null)
  }
  const putInStock = (purchaseId: number, lineId: number, productId: number) => guard(() => putInStockNow(purchaseId, lineId, productId))
  const putInStockNow = async (purchaseId: number, lineId: number, productId: number) => {
    setBusy(lineId)
    const r = await api(`/api/job-orders/purchases/${purchaseId}`, { method: "PATCH", body: { action: "put_in_stock", lineId, productId } })
    setBusy(null)
    if (!r.ok) return oops(r.data)
    toast({ title: t("purchases.to-stock-done") })
    closeStocking()
    refresh()
  }

  const uploadReceipt = (p: PurchaseRow, file: File | undefined) => guard(() => uploadReceiptNow(p, file))
  const uploadReceiptNow = async (p: PurchaseRow, file: File | undefined) => {
    if (!file) return
    const form = new FormData()
    form.append("file", file)
    setBusy(p.id)
    let ok = false
    let body: any = null
    try {
      const res = await fetch(`/api/job-orders/purchases/${p.id}/receipt`, { method: "POST", body: form })
      ok = res.ok
      body = await res.json().catch(() => null)
    } catch {
      ok = false
    }
    setBusy(null)
    if (!ok) return oops(body)
    toast({ title: t("purchases.receipt-done") })
    load()
  }

  const total = draft ? draft.lines.reduce((s, l) => s + lineCents(l), 0) / 100 : 0
  const advancesFor = draft ? (data?.advances || []).filter((a) => String(a.worker_id) === draft.workerId) : []
  // what still stops «حفظ», said in words so the greyed-out button is never a mystery
  const missing: string[] = !draft
    ? []
    : [
        ...(draft.correcting === null && draft.workerId === "" ? ["purchases.missing.worker"] : []),
        ...(draft.paidBy === "advance" && draft.advanceId === "" ? ["purchases.missing.advance"] : []),
        ...(!draft.boughtOn ? ["purchases.missing.date"] : []),
        ...(draft.lines.length === 0 || !draft.lines.every((l) => l.name.trim() && Number(l.quantity) > 0 && l.unitPrice !== "" && Number(l.unitPrice) >= 0)
          ? ["purchases.missing.lines"]
          : []),
      ]
  const canSave = !!draft && !saving && missing.length === 0

  return (
    <Card>
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle>{t("purchases.title")}</CardTitle>
        {!ended && !draft && data && (
          <Button type="button" size="sm" onClick={openNew}>
            <Plus className="me-2 h-4 w-4" />
            {t("purchases.new")}
          </Button>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {failed && <p className="text-sm text-muted-foreground">{t("purchases.load-failed")}</p>}
        {!failed && !data && <Loader2 className="h-5 w-5 animate-spin" aria-label={t("jobs.loading")} />}

        {draft && data && (
          <div className="flex flex-col gap-3 rounded-md border p-3">
            <p className="font-semibold">
              {draft.correcting ? (
                <>
                  {t("purchases.correcting")} <span dir="ltr">{draft.correcting.pur_number}</span>
                </>
              ) : (
                t("purchases.new")
              )}
            </p>
            <div className="grid gap-3 md:grid-cols-2">
              <div className="flex flex-col gap-1">
                <Label>{t("purchases.worker")}</Label>
                {draft.correcting ? (
                  <p className="text-sm">{draft.correcting.workerName}</p>
                ) : (
                  <Select value={draft.workerId} onValueChange={(v) => setDraft({ ...draft, workerId: v, advanceId: "" })}>
                    <SelectTrigger aria-label={t("purchases.worker")}>
                      <SelectValue placeholder={t("purchases.pick-worker")} />
                    </SelectTrigger>
                    <SelectContent>
                      {data.workers.map((w) => (
                        <SelectItem key={w.id} value={String(w.id)}>
                          {w.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="flex flex-col gap-1">
                <Label>{t("purchases.paid-by")}</Label>
                <Select value={draft.paidBy} onValueChange={(v) => setDraft({ ...draft, paidBy: v as PaidBy })}>
                  <SelectTrigger aria-label={t("purchases.paid-by")}>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {(Object.keys(PAID_KEY) as PaidBy[]).map((k) => (
                      <SelectItem key={k} value={k}>
                        {t(PAID_KEY[k])}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {draft.paidBy === "advance" && (
                <div className="flex flex-col gap-1">
                  <Label>{t("purchases.advance")}</Label>
                  <Select value={draft.advanceId} onValueChange={(v) => setDraft({ ...draft, advanceId: v })}>
                    <SelectTrigger aria-label={t("purchases.advance")}>
                      <SelectValue placeholder={t("purchases.pick-advance")} />
                    </SelectTrigger>
                    <SelectContent>
                      {advancesFor.map((a) => (
                        <SelectItem key={a.id} value={String(a.id)}>
                          <span dir="ltr">{a.es_number}</span>
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {advancesFor.length === 0 && <p className="text-xs text-muted-foreground">{t("purchases.no-advance")}</p>}
                </div>
              )}
              <div className="flex flex-col gap-1">
                <Label htmlFor="pur-shop">{t("purchases.shop")}</Label>
                <Input id="pur-shop" value={draft.shop} maxLength={200} onChange={(e) => setDraft({ ...draft, shop: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="pur-date">{t("purchases.bought-on")}</Label>
                <Input id="pur-date" type="date" value={draft.boughtOn} onChange={(e) => setDraft({ ...draft, boughtOn: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1">
                <Label htmlFor="pur-booklet">{t("purchases.booklet-number")}</Label>
                <Input id="pur-booklet" dir="ltr" value={draft.bookletNumber} maxLength={50} placeholder="MH-P-0001" onChange={(e) => setDraft({ ...draft, bookletNumber: e.target.value })} />
              </div>
              <div className="flex flex-col gap-1 md:col-span-2">
                <Label htmlFor="pur-note">{t("purchases.note")}</Label>
                <Input id="pur-note" value={draft.note} maxLength={500} onChange={(e) => setDraft({ ...draft, note: e.target.value })} />
              </div>
            </div>

            <div className="flex flex-col gap-2">
              <Label>{t("purchases.lines")}</Label>
              {draft.lines.map((l, i) => (
                <div key={i} className="grid grid-cols-2 gap-2 rounded-md border p-2 sm:grid-cols-[8rem_1fr_5rem_7rem_auto] sm:items-center">
                  <Select value={l.kind} onValueChange={(v) => setLine(i, { kind: v as LineKind, ...(v === "transport" ? { partId: null, productId: null } : {}) })}>
                    <SelectTrigger aria-label={t("purchases.line-kind")}>
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="part">{t("purchases.kind.part")}</SelectItem>
                      <SelectItem value="transport">{t("purchases.kind.transport")}</SelectItem>
                    </SelectContent>
                  </Select>
                  <Input value={l.name} maxLength={200} placeholder={t("purchases.line-name")} aria-label={t("purchases.line-name")} onChange={(e) => setLine(i, { name: e.target.value })} />
                  <Input type="number" inputMode="decimal" min={0} step="any" value={l.quantity} placeholder={t("purchases.quantity")} aria-label={t("purchases.quantity")} onChange={(e) => setLine(i, { quantity: e.target.value })} />
                  <Input type="number" inputMode="decimal" min={0} step="0.01" value={l.unitPrice} placeholder={t("purchases.unit-price")} aria-label={t("purchases.unit-price")} onChange={(e) => setLine(i, { unitPrice: e.target.value })} />
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={t("purchases.drop-line")}
                    disabled={draft.lines.length === 1}
                    onClick={() => setDraft({ ...draft, lines: draft.lines.filter((_, j) => j !== i) })}
                  >
                    <Trash2 className="h-4 w-4" />
                  </Button>
                </div>
              ))}
              <div className="flex flex-wrap gap-2">
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, lines: [...draft.lines, emptyLine("part")] })}>
                  {t("purchases.add-part")}
                </Button>
                <Button type="button" variant="outline" size="sm" onClick={() => setDraft({ ...draft, lines: [...draft.lines, emptyLine("transport")] })}>
                  {t("purchases.add-transport")}
                </Button>
              </div>
            </div>
            <p className="text-sm font-semibold">
              {t("purchases.total")}: <span dir="ltr">{amount(total)}</span>
            </p>
            <div className="flex flex-wrap gap-2">
              <Button type="button" onClick={save} disabled={!canSave}>
                {saving && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                {draft.correcting ? t("purchases.save-correction") : t("purchases.save")}
              </Button>
              <Button type="button" variant="outline" onClick={() => setDraft(null)} disabled={saving}>
                {t("purchases.cancel")}
              </Button>
            </div>
            {missing.length > 0 && (
              <ul className="list-disc ps-5 text-xs text-muted-foreground" aria-live="polite">
                {missing.map((k) => (
                  <li key={k}>{t(k)}</li>
                ))}
              </ul>
            )}
          </div>
        )}

        {data && data.purchases.length === 0 && !draft && <p className="text-sm text-muted-foreground">{t("purchases.none")}</p>}
        {data && data.purchases.length > 0 && (
          <ul className="flex flex-col gap-3">
            {data.purchases.map((p) => (
              <li key={p.id} className="flex flex-col gap-2 rounded-md border p-3 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-semibold" dir="ltr">{p.pur_number}</span>
                  {p.booklet_number && <span dir="ltr" className="text-muted-foreground">{p.booklet_number}</span>}
                  <span className={`rounded px-2 py-0.5 text-xs ${STATE_TONE[p.state] ?? ""}`}>{t(STATE_KEY[p.state] ?? "purchases.state.to_check")}</span>
                  <span>{p.workerName}</span>
                  <span className="text-muted-foreground">{String(p.bought_on).slice(0, 10)}</span>
                </div>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  <span>
                    <span className="text-muted-foreground">{t("purchases.shop")}: </span>
                    {p.shop || "-"}
                  </span>
                  <span>
                    <span className="text-muted-foreground">{t("purchases.paid-by")}: </span>
                    {t(PAID_KEY[p.paid_by])}
                    {p.esNumber && (
                      <>
                        {" "}
                        <span dir="ltr">{p.esNumber}</span>
                      </>
                    )}
                    {p.paid_by === "worker" && p.state === "confirmed" && (
                      <span className={`ms-2 rounded px-2 py-0.5 text-xs ${p.repaid_at ? "bg-emerald-100 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100" : "bg-amber-100 text-amber-900 dark:bg-amber-900/40 dark:text-amber-100"}`}>
                        {p.repaid_at ? `${t("purchases.repaid")} ${String(p.repaid_at).slice(0, 10)}` : t("purchases.owed")}
                      </span>
                    )}
                  </span>
                  <span className="font-semibold">
                    {t("purchases.total")}: <span dir="ltr">{amount(p.total)}</span>
                  </span>
                </div>
                <ul className="text-xs text-muted-foreground">
                  {p.lines.map((l) => (
                    <li key={l.id} className="flex flex-col gap-1">
                      <span>
                        {t(l.kind === "transport" ? "purchases.kind.transport" : "purchases.kind.part")}: {l.name} × {Number(l.quantity)} — <span dir="ltr">{amount(Number(l.unit_price))}</span>
                        {l.put_in_stock_at && <span className="ms-2 rounded bg-emerald-100 px-2 py-0.5 text-emerald-900 dark:bg-emerald-900/40 dark:text-emerald-100">{t("purchases.in-stock")}</span>}
                        {ended && jobStatus === "cancelled" && p.state === "confirmed" && l.kind === "part" && !l.put_in_stock_at && stocking?.lineId !== l.id && (
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            className="ms-2"
                            disabled={busy === l.id}
                            onClick={() => (l.product_id !== null ? putInStock(p.id, l.id, Number(l.product_id)) : setStocking({ purchaseId: p.id, lineId: l.id }))}
                          >
                            {busy === l.id && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                            {t("purchases.to-stock")}
                          </Button>
                        )}
                      </span>
                      {stocking?.lineId === l.id && (
                        <div className="flex flex-col gap-2 rounded-md border p-2 text-foreground">
                          <p className="text-sm">{t("purchases.pick-product")}</p>
                          <div className="flex gap-2">
                            <Input
                              aria-label={t("purchases.search-product")}
                              placeholder={t("purchases.search-product")}
                              value={searchText}
                              onChange={(e) => setSearchText(e.target.value)}
                              onKeyDown={(e) => e.key === "Enter" && searchProducts()}
                            />
                            <Button type="button" variant="outline" onClick={searchProducts}>
                              {t("purchases.search")}
                            </Button>
                            <Button type="button" variant="ghost" onClick={closeStocking}>
                              {t("purchases.cancel")}
                            </Button>
                          </div>
                          {found && found.length === 0 && <p className="text-muted-foreground">{t("purchases.no-products")}</p>}
                          {found && found.length > 0 && (
                            <ul className="flex flex-col gap-1">
                              {found.map((f) => (
                                <li key={f.id}>
                                  <button
                                    type="button"
                                    disabled={busy === l.id}
                                    onClick={() => putInStock(p.id, l.id, f.id)}
                                    className="flex w-full flex-wrap gap-3 rounded-md border p-2 text-start hover:border-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
                                  >
                                    <span>{f.name}</span>
                                    <span className="text-muted-foreground">
                                      {t("purchases.available")}: {f.available}
                                    </span>
                                  </button>
                                </li>
                              ))}
                            </ul>
                          )}
                        </div>
                      )}
                    </li>
                  ))}
                </ul>
                {p.corrects_id !== null && <p className="text-xs text-muted-foreground">{t("purchases.replaces")}</p>}
                {p.note && <p className="text-xs">{p.note}</p>}
                <div className="flex flex-wrap items-center gap-2">
                  {p.receipt_path &&
                    (IMAGE.test(p.receipt_path) ? (
                      <a href={receiptUrl(p)} target="_blank" rel="noreferrer" title={t("purchases.receipt")}>
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img src={receiptUrl(p)} alt={t("purchases.receipt")} className="h-16 w-16 rounded border object-cover" />
                      </a>
                    ) : (
                      <a className="text-primary underline" href={receiptUrl(p)} target="_blank" rel="noreferrer">
                        {t("purchases.receipt")}
                      </a>
                    ))}
                  {p.state !== "corrected" && (
                    <label className="cursor-pointer text-xs text-primary underline">
                      {p.receipt_path ? t("purchases.replace-receipt") : t("purchases.add-receipt")}
                      <input
                        type="file"
                        accept="image/*,application/pdf"
                        className="sr-only"
                        disabled={busy === p.id}
                        onChange={(e) => {
                          uploadReceipt(p, e.target.files?.[0])
                          e.target.value = ""
                        }}
                      />
                    </label>
                  )}
                  {p.state === "to_check" && (
                    <Button type="button" size="sm" onClick={() => confirm(p)} disabled={busy === p.id}>
                      {busy === p.id && <Loader2 className="me-2 h-4 w-4 animate-spin" />}
                      {t("purchases.confirm")}
                    </Button>
                  )}
                  {p.state !== "corrected" && !ended && !draft && (
                    <Button type="button" size="sm" variant="outline" onClick={() => openCorrect(p)} disabled={busy === p.id}>
                      {t("purchases.correct")}
                    </Button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
