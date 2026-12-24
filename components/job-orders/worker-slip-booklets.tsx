"use client"

import { useEffect, useState } from "react"
import useSWR from "swr"
import { BookOpen, Loader2, Plus, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { useToast } from "@/hooks/use-toast"
import { useI18n } from "@/lib/i18n-context"

// Job-slip booklets per maintenance worker (owner, 2026-12-24). CEO / admin (the upload links page). The workers come
// from HR (active, Operations); each booklet is 50 slips numbered with the worker's letters (AH-0001 – AH-0050).
// The letters can be corrected until the first booklet is given; then they stay. Printing opens the existing slip print.

type Booklet = { no: number; from: number; to: number; firstNumber: string; lastNumber: string; createdAt?: string | null }
type Worker = {
  employeeId: number
  name: string
  initials: string
  saved: boolean
  clash: boolean
  booklets: Booklet[]
  used: number
  next: Booklet
}

const fetcher = async (url: string) => {
  const r = await fetch(url)
  const body = await r.json().catch(() => ({}))
  if (!r.ok) throw Object.assign(new Error(body?.error || "failed"), { body })
  return body as { workers: Worker[] }
}

const TEXT = {
  en: {
    title: "Job-slip booklets per worker",
    hint: "Each maintenance worker in HR (Operations) gets booklets of 50 slips. The slip number starts with the worker's letters, for example AH-0001. You can correct the letters until the first booklet is given; after that they stay.",
    none: "No active workers in the Operations department in HR.",
    letters: (name: string) => `Letters for ${name}`,
    clash: "These letters are taken. Change them.",
    lettersRule: "1 to 4 English letters.",
    given: (n: number, used: number) => `Booklets given: ${n} · slips recorded: ${used}`,
    print: (b: Booklet) => `Print booklet ${b.no} (${b.firstNumber} – ${b.lastNumber})`,
    give: (b: Booklet) => `New booklet ${b.no}: ${b.firstNumber} – ${b.lastNumber}`,
    made: (b: Booklet) => `Booklet ${b.firstNumber} – ${b.lastNumber} is ready. Tap Print.`,
    failed: "Something went wrong",
    loadFailed: "Could not load the worker booklets.",
  },
  ar: {
    title: "دفاتر أوراق الشغل لكل فني",
    hint: "كل فني صيانة في شؤون العاملين (قسم العمليات) يأخذ دفاتر من 50 ورقة. رقم الورقة يبدأ بحروف الفني، مثل AH-0001. يمكن تصحيح الحروف حتى يُعطى الدفتر الأول؛ بعدها لا تتغير.",
    none: "لا يوجد فنيون نشطون في قسم العمليات في شؤون العاملين.",
    letters: (name: string) => `حروف ${name}`,
    clash: "هذه الحروف مستخدمة. غيّرها.",
    lettersRule: "من 1 إلى 4 حروف إنجليزية.",
    given: (n: number, used: number) => `الدفاتر المُعطاة: ${n} · الأوراق المسجلة: ${used}`,
    print: (b: Booklet) => `طباعة الدفتر ${b.no} (${b.firstNumber} – ${b.lastNumber})`,
    give: (b: Booklet) => `دفتر جديد ${b.no}: ${b.firstNumber} – ${b.lastNumber}`,
    made: (b: Booklet) => `الدفتر ${b.firstNumber} – ${b.lastNumber} جاهز. اضغط طباعة.`,
    failed: "حدث خطأ",
    loadFailed: "تعذر تحميل دفاتر الفنيين.",
  },
}

const printUrl = (b: Booklet, initials: string) => `/api/job-orders/booklets/print?from=${b.from}&to=${b.to}&prefix=${initials}`
const pad = (n: number) => String(n).padStart(4, "0")

export function WorkerSlipBooklets() {
  const { language } = useI18n()
  const ar = language === "ar"
  const text = TEXT[ar ? "ar" : "en"]
  const { toast } = useToast()
  const { data, error, mutate } = useSWR("/api/job-orders/booklets/workers", fetcher)
  const [letters, setLetters] = useState<Record<number, string>>({})
  const [busy, setBusy] = useState<number | null>(null)

  useEffect(() => {
    if (!data) return
    setLetters((old) => {
      const next = { ...old }
      for (const w of data.workers) if (w.saved || next[w.employeeId] === undefined) next[w.employeeId] = w.initials
      return next
    })
  }, [data])

  if (error) {
    const body = (error as any)?.body
    return <p className="text-sm text-destructive">{(ar ? body?.errorAr : body?.error) || text.loadFailed}</p>
  }
  if (!data) return null

  const give = async (w: Worker) => {
    setBusy(w.employeeId)
    try {
      const r = await fetch("/api/job-orders/booklets/workers", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ employeeId: w.employeeId, initials: letters[w.employeeId] ?? w.initials }),
      })
      const body = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error((ar ? body?.errorAr : body?.error) || text.failed)
      await mutate()
      toast({ title: text.made(body.booklet) })
    } catch (e: any) {
      toast({ title: text.failed, description: e?.message, variant: "destructive" })
    } finally {
      setBusy(null)
    }
  }

  return (
    <section aria-labelledby="worker-booklets-title" className="flex flex-col gap-3 rounded-lg border border-border p-4">
      <div className="flex flex-col gap-1">
        <h2 id="worker-booklets-title" className="flex items-center gap-2 text-lg font-semibold">
          <BookOpen className="size-4" aria-hidden="true" />
          {text.title}
        </h2>
        <p className="text-sm text-muted-foreground text-pretty">{text.hint}</p>
      </div>

      {data.workers.length === 0 ? (
        <p className="text-sm text-muted-foreground">{text.none}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-lg border border-border">
          {data.workers.map((w) => {
            const typed = (letters[w.employeeId] ?? w.initials).toUpperCase()
            const valid = /^[A-Z]{1,4}$/.test(typed)
            const clashing = !w.saved && w.clash && typed === w.initials
            const shown = w.saved ? w.initials : typed
            const next: Booklet = valid ? { ...w.next, firstNumber: `${shown}-${pad(w.next.from)}`, lastNumber: `${shown}-${pad(w.next.to)}` } : w.next
            const latest = w.booklets[w.booklets.length - 1]
            return (
              <li key={w.employeeId} className="flex flex-col gap-2 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-medium">{w.name}</span>
                  {w.saved ? (
                    <span dir="ltr" className="rounded-md border border-border px-2 py-0.5 font-mono text-sm font-semibold">
                      {w.initials}
                    </span>
                  ) : (
                    <Input
                      value={typed}
                      maxLength={4}
                      dir="ltr"
                      autoCapitalize="characters"
                      autoComplete="off"
                      aria-label={text.letters(w.name)}
                      aria-invalid={!valid || clashing}
                      onChange={(e) => setLetters({ ...letters, [w.employeeId]: e.target.value.replace(/[^a-zA-Z]/g, "").toUpperCase() })}
                      className="min-h-11 w-24 font-mono text-base uppercase"
                    />
                  )}
                </div>
                {!w.saved && !valid && <p className="text-xs text-destructive">{text.lettersRule}</p>}
                {valid && clashing && <p className="text-xs text-destructive">{text.clash}</p>}
                <span className="text-xs text-muted-foreground">{text.given(w.booklets.length, w.used)}</span>
                <div className="flex flex-wrap gap-2">
                  {latest && (
                    <Button asChild variant="outline" size="sm" className="min-h-11">
                      <a href={printUrl(latest, w.initials)} target="_blank" rel="noreferrer">
                        <Printer className="size-4" aria-hidden="true" />
                        {text.print(latest)}
                      </a>
                    </Button>
                  )}
                  <Button variant="outline" size="sm" className="min-h-11" disabled={!valid || clashing || busy !== null} onClick={() => give(w)}>
                    {busy === w.employeeId ? <Loader2 className="size-4 animate-spin" aria-hidden="true" /> : <Plus className="size-4" aria-hidden="true" />}
                    <span dir="auto">{text.give(next)}</span>
                  </Button>
                </div>
                {w.booklets.length > 1 && (
                  <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs">
                    {w.booklets.slice(0, -1).map((b) => (
                      <a key={b.no} href={printUrl(b, w.initials)} target="_blank" rel="noreferrer" className="underline underline-offset-2">
                        {text.print(b)}
                      </a>
                    ))}
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}
