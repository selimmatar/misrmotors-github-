"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { AlertTriangle, Camera, Check, Copy, Fingerprint, Link2, Loader2, MapPin, Printer, RefreshCw, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs"
import { useI18n } from "@/lib/i18n-context"
import { api, useInFlight } from "@/components/job-orders/shared"
import type { PunchView } from "@/lib/attendance/board"
import type { DayResult, PeriodSummary } from "@/lib/attendance/rules"
import { clock24, dayChoices, dayFromDmy, dmyFromDay, lateLabel, monthLines, periodLine, problemsFirst, todayCounts, todayLine, tripWords, type EmployeePayload, type MonthLine, type TodayLine, type Loaded, type PeriodPayload, type SetupPayload, type TodayPayload } from "./view"
import { Salaries } from "./salaries"
import { Performance } from "./performance"
import { DayCalendar, daysFromTo, monthDays, monthTitle, shiftMonth } from "./day-calendar"

// The CEO's attendance (spec 2026-12-22 §5.4): today, the salary period, one employee's month, and the setup.
// CEO and admin only: the routes refuse everyone else.

type Lang = "en" | "ar"
const STATUS: Record<string, [string, string, string]> = {
  on_time: ["On time", "في الموعد", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
  late: ["Late / left early", "تأخير / انصراف مبكر", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  absent: ["Absent", "غائب", "bg-red-100 text-red-800 dark:bg-red-950 dark:text-red-200"],
  leave: ["Leave", "إجازة", "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"],
  sick: ["Sick", "مرضي", "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"],
  excused: ["Excused", "مأذون", "bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-200"],
  missing_out: ["No leave scan", "لم يسجّل انصراف", "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200"],
  missing_in: ["No arrival scan", "لم يسجّل حضور", "bg-orange-100 text-orange-900 dark:bg-orange-950 dark:text-orange-200"],
  off: ["Day off", "راحة", "bg-muted text-muted-foreground"],
  holiday: ["Holiday", "عطلة رسمية", "bg-muted text-muted-foreground"],
  future: ["—", "—", "text-muted-foreground"],
  waiting: ["Not in yet", "لم يحضر بعد", "bg-muted text-foreground"],
  open: ["At work", "في العمل", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
  not_counted: ["Not counted", "لا يُحتسب", "text-muted-foreground"],
}
const OUTCOME: Record<string, [string, string]> = {
  make_up: ["Made up (stayed till 17:00)", "تعويض (بقي حتى 5)"],
  warning: ["Warning", "إنذار"],
  absence: ["One day deducted", "خصم يوم"],
  missing_free: ["Missing scan — to fix", "بصمة ناقصة — للتصحيح"],
}
const SOURCE: Record<string, [string, string]> = {
  device: ["device", "جهاز البصمة"],
  link: ["link", "الرابط"],
  manual: ["added by hand", "يدوي"],
  job: ["job card", "أمر شغل"],
}
const NOTE: Record<string, [string, string]> = {
  annual: ["Annual leave", "إجازة سنوية"],
  casual: ["Casual leave", "إجازة عارضة"],
  sick: ["Sick (medical report)", "مرضي (بتقرير طبي)"],
  permission: ["Permission (late / leave early)", "إذن (تأخير / انصراف)"],
  mission: ["Work outside", "مأمورية / عمل خارجي"],
  excused: ["Excused", "عذر مقبول"],
  extra: ["Approved extra time (minutes)", "ساعات إضافية معتمدة (بالدقائق)"],
}
const ERR: Record<string, [string, string]> = {
  pin_taken: ["This device number is already given to someone else.", "رقم البصمة هذا مستخدم لموظف آخر."],
  pin: ["Device number: digits only.", "رقم البصمة أرقام فقط."],
  reason: ["Write the reason.", "اكتب السبب."],
  time: ["Check the day and the time.", "راجع اليوم والوقت."],
  future: ["That time has not come yet.", "هذا الوقت لم يأتِ بعد."],
  minutes: ["Write the minutes.", "اكتب عدد الدقائق."],
  forbidden: ["For the CEO only.", "للمدير التنفيذي فقط."],
  ceo_only: ["For the CEO only (approving, reopening, salary advances, trip time).", "للمدير التنفيذي فقط (الاعتماد وإعادة الفتح والسلف ووقت الطريق)."],
  office: ["Paste the office pin from Google Maps, or write it as lat,lng.", "الصق موقع المكتب من خرائط جوجل، أو اكتبه بالأرقام هكذا: lat,lng."],
  formula: ["Trip minutes: 0 to 120, and 0 to 30 per km. Outside Cairo: 10 to 1000 km.", "دقائق الطريق: من ٠ إلى ١٢٠، ومن ٠ إلى ٣٠ لكل كم. خارج القاهرة: من ١٠ إلى ١٠٠٠ كم."],
  decision: ["Choose approve or refuse.", "اختر اعتماد أو رفض."],
  no_salary: ["No salary for this worker in HR › Compensation.", "لا يوجد راتب لهذا الموظف في الموارد البشرية › الأجور."],
  not_ended: ["The period is not over yet.", "الفترة لم تنتهِ بعد."],
  approved: ["This month is approved. Reopen it first.", "هذا الشهر معتمد. أعد فتحه أولاً."],
  not_approved: ["This month is not approved.", "هذا الشهر غير معتمد."],
  amount: ["Check the amount.", "راجع المبلغ."],
  value: ["Check the bonus: an amount up to 1,000,000 EGP or a share up to 300%.", "راجع المكافأة: مبلغ حتى ١٬٠٠٠٬٠٠٠ جنيه أو نسبة حتى ٣٠٠٪."],
  kind: ["Choose a fixed amount or a share of the salary.", "اختر مبلغاً ثابتاً أو نسبة من الراتب."],
  skip: ["Check the list of people.", "راجع قائمة الأشخاص."],
  amounts: ["Check the amounts typed next to the names.", "راجع المبالغ المكتوبة بجوار الأسماء."],
  days: ["Days: a whole or half number.", "الأيام: عدد صحيح أو نصف."],
  year: ["Check the year.", "راجع السنة."],
  casual_year: ["Casual leave: 7 days a year are used up.", "الإجازة العارضة: انتهت الأيام السبعة لهذه السنة."],
  casual_run: ["Casual leave: at most 2 days in a row.", "الإجازة العارضة: يومان متتاليان بحد أقصى."],
  installment: ["The monthly installment must be more than 0 and not more than the advance.", "القسط الشهري أكبر من صفر ولا يزيد عن السلفة."],
  day: ["Check the date (day/month/year).", "راجع التاريخ (يوم/شهر/سنة)."],
  not_open: ["This advance is already stopped.", "هذه السلفة موقوفة بالفعل."],
}

const money = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(2))
/** The set with `day` added, or taken off when it was in. */
const toggled = (set: Set<string>, day: string) => {
  const next = new Set(set)
  if (next.has(day)) next.delete(day)
  else next.add(day)
  return next
}
const hours = (min: number) => (min ? `${Math.floor(min / 60)}:${String(min % 60).padStart(2, "0")}` : "—")
const thisMonth = () => {
  // this calendar month (a month closed early still opens here until the next one starts: the one being paid)
  const now = new Date(new Date().toLocaleString("en-US", { timeZone: "Africa/Cairo" }))
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, "0")}`
}

/** Today's date in Cairo, YYYY-MM-DD. */
const cairoDay = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })

function Chip({ status, lang, label }: { status: string; lang: Lang; label?: [string, string] | null }) {
  const s = STATUS[status] ?? [status, status, ""]
  const words = label ?? [s[0], s[1]]
  return <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${s[2]}`}>{lang === "ar" ? words[1] : words[0]}</span>
}

function PunchBits({ p, lang, onCancel }: { p: PunchView; lang: Lang; onCancel?: (p: PunchView) => void }) {
  const src = SOURCE[p.source] ?? [p.source, p.source]
  return (
    <span className="inline-flex flex-wrap items-center gap-1 text-sm">
      <span dir="ltr" className="font-bold tabular-nums">{p.time}</span>
      <span className="text-muted-foreground">({lang === "ar" ? src[1] : src[0]})</span>
      {p.lat !== null && p.lng !== null && (
        <a className="inline-flex items-center text-primary underline" href={`https://maps.google.com/?q=${p.lat},${p.lng}`} target="_blank" rel="noreferrer">
          <MapPin className="size-3.5" aria-hidden="true" />
          {lang === "ar" ? "الموقع" : "map"}
        </a>
      )}
      {p.hasPhoto && (
        <a className="inline-flex items-center text-primary underline" href={`/api/hr/attendance/photo/${p.id}`} target="_blank" rel="noreferrer">
          <Camera className="size-3.5" aria-hidden="true" />
          {lang === "ar" ? "الصورة" : "photo"}
        </a>
      )}
      {p.reason && <span className="text-muted-foreground">— {p.reason}</span>}
      {onCancel && p.id > 0 && (
        <button type="button" onClick={() => onCancel(p)} className="text-destructive" aria-label={lang === "ar" ? "إلغاء البصمة" : "Cancel scan"}>
          <X className="size-3.5" aria-hidden="true" />
        </button>
      )}
    </span>
  )
}

type Say = (en: string, ar: string) => string
type Send = (b: Record<string, unknown>) => Promise<any>

/** A field day's trip (spec 2026-12-23 trip time): where each press was, the day as pressed and with the trip,
 *  and the CEO's approve / refuse (undo once decided). Nothing when the day has no trip to show. */
function TripBox({ employeeId, day, canDecide, send, L }: { employeeId: number; day: DayResult & { day: string }; canDecide: boolean; send: Send; L: Say }) {
  const w = tripWords(day)
  const t = day.trip
  if (!w || !t) return null
  const decide = (decision: "approved" | "refused" | "undo") => send({ action: "trip_decide", employee_id: employeeId, day: day.day, decision })
  const say = (x: [string, string]) => L(x[0], x[1])
  return (
    <div className="mt-1 space-y-1 rounded-md border border-dashed p-2 text-sm">
      {w.arrive && <div>{say(w.arrive)}</div>}
      {w.leave && <div>{say(w.leave)}</div>}
      {w.away && <div className="font-bold">{say(w.away)}</div>}
      {t.suspect && (
        <div className="flex items-center gap-1 font-bold text-red-700 dark:text-red-300">
          <AlertTriangle className="size-4" aria-hidden="true" />
          {L("Left far from every place they pressed “arrived” — check the maps.", "سجّل الانصراف بعيدًا عن كل أماكن الحضور — راجع الخرائط.")}
        </div>
      )}
      {t.changes ? (
        <div className="grid gap-0.5">
          <div>{L("As pressed", "كما سُجّل")}: <b>{say(w.asIs)}</b></div>
          <div>{L("With the trip", "مع وقت الطريق")}: <b>{say(w.withTrip)}</b></div>
        </div>
      ) : (
        <div className="text-muted-foreground">{L("The trip changes nothing this day.", "وقت الطريق لا يغيّر شيئًا في هذا اليوم.")}</div>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {t.decision === "approved" && <span className="font-bold text-emerald-700 dark:text-emerald-300">{L("Trip time approved", "وقت الطريق معتمد")}</span>}
        {t.decision === "refused" && <span className="font-bold text-muted-foreground">{L("Trip time refused (counted as pressed)", "وقت الطريق مرفوض (يُحسب كما سُجّل)")}</span>}
        {t.needsOk && <span className="font-bold text-amber-700 dark:text-amber-300">{L("Waiting for your OK", "بانتظار موافقتك")}</span>}
        {canDecide && t.needsOk && (
          <>
            <Button size="sm" onClick={() => void decide("approved")}>{L("Approve", "اعتماد")}</Button>
            <Button size="sm" variant="outline" onClick={() => void decide("refused")}>{L("Refuse", "رفض")}</Button>
          </>
        )}
        {canDecide && t.decision && (
          <Button size="sm" variant="ghost" onClick={() => void decide("undo")}>{L("Undo", "تراجع")}</Button>
        )}
      </div>
    </div>
  )
}

/** The "This month" card: every field day whose trip time waits for the CEO, oldest first. */
function TripsWaiting({ data, open, send, L, lang }: { data: PeriodPayload; open: (id: number) => void; send: Send; L: Say; lang: Lang }) {
  if (data.trips.length === 0) return null
  const dayName = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
  return (
    <Card className="border-amber-300 dark:border-amber-800">
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{L(`Trips waiting for your OK (${data.trips.length})`, `وقت طريق بانتظار موافقتك (${data.trips.length})`)}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {L(
            "Trial month: a field worker's trip time counts only once you approve the day. Until then the day counts as pressed, and the worker's salary waits outside «Approve all».",
            "شهر تجربة: وقت طريق العامل الميداني لا يُحتسب إلا بعد اعتمادك لليوم. حتى ذلك يُحسب اليوم كما سُجّل، ويبقى راتبه خارج «اعتماد الكل».",
          )}
        </p>
        {!data.canDecide && <p className="font-bold">{L("Only the CEO can approve or refuse.", "الاعتماد أو الرفض للمدير التنفيذي فقط.")}</p>}
        {data.trips.map((x) => (
          <div key={`${x.employeeId}-${x.day.day}`} className="rounded-lg border p-3">
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" className="font-bold text-primary underline" onClick={() => open(x.employeeId)}>{x.name}</button>
              <span className="text-muted-foreground">{dayName(x.day.day)}</span>
            </div>
            <div className="mt-1 flex flex-col gap-1">
              {x.punches.map((p) => (
                <PunchBits key={`${p.id}-${p.direction}-${p.time}`} p={p} lang={lang} />
              ))}
            </div>
            <TripBox employeeId={x.employeeId} day={x.day} canDecide={data.canDecide} send={send} L={L} />
          </div>
        ))}
      </CardContent>
    </Card>
  )
}

/** `ceo`: the signed-in role is CEO; only then is the Performance tab shown (the API refuses everyone else too). */
export function AttendancePanel({ ceo = false }: { ceo?: boolean }) {
  const { language } = useI18n()
  const lang: Lang = language === "ar" ? "ar" : "en"
  const L: Say = (en, ar) => (lang === "ar" ? ar : en)
  const [tab, setTab] = useState<"today" | "period" | "salaries" | "performance" | "setup">("today")
  const [month, setMonth] = useState(thisMonth())
  const [employeeId, setEmployeeId] = useState<number | null>(null)
  const [loaded, setLoaded] = useState<Loaded | null>(null)
  const [notReady, setNotReady] = useState(false)
  const [failed, setFailed] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const [newLink, setNewLink] = useState<{ name: string; url: string } | null>(null)
  const latest = useRef(0)
  const guard = useInFlight()
  const view: Loaded["view"] = employeeId ? "employee" : tab

  const load = useCallback(async () => {
    const ticket = ++latest.current
    setLoading(true)
    const q = new URLSearchParams({ view, month })
    if (employeeId) q.set("employee_id", String(employeeId))
    const r = await api(`/api/hr/attendance?${q}`)
    if (ticket !== latest.current) return // the CEO already moved on: an old answer never fills the new screen
    setLoading(false)
    if (r.ok && r.data?.ready === false) return setNotReady(true)
    setNotReady(false)
    setFailed(r.ok ? null : String(r.data?.error ?? "failed"))
    setLoaded(r.ok ? ({ view, data: r.data } as Loaded) : null)
  }, [view, month, employeeId])
  useEffect(() => {
    void load()
  }, [load])

  const send: Send = async (body) =>
    guard(async () => {
      setMessage(null)
      const r = await api("/api/hr/attendance", { method: "POST", body })
      if (!r.ok) {
        const e = ERR[r.data?.error]
        setMessage(e ? L(e[0], e[1]) : L("Not saved. Try again.", "لم يتم الحفظ. جرّب مرة أخرى."))
        return null
      }
      await load()
      return r.data
    })

  if (notReady) {
    return (
      <Card>
        <CardContent className="pt-6 text-base">
          {L(
            "Attendance is ready but not switched on: its tables are not in the database yet. They are added once the owner approves.",
            "الحضور جاهز لكنه غير مفعّل: جداوله لم تُضف لقاعدة البيانات بعد. تُضاف بعد موافقة المالك.",
          )}
        </CardContent>
      </Card>
    )
  }

  const refresh = (
    <Button variant="outline" size="sm" onClick={() => void load()} disabled={loading}>
      {loading ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />}
      {L("Refresh", "تحديث")}
    </Button>
  )
  const monthBar = (period: { from: string; to: string } | null) => (
    <div className="flex flex-wrap items-center gap-2">
      <Input type="month" value={month} onChange={(e) => setMonth(e.target.value)} className="w-44" aria-label={L("Salary month", "شهر المرتب")} />
      {refresh}
      {period && (
        <span className="text-sm text-muted-foreground">
          {L("Period", "الفترة")}: <span dir="ltr">{period.from} → {period.to}</span>
        </span>
      )}
    </div>
  )
  // a tab draws only data that was loaded for it; until then: loading, or why it could not load
  const waiting = loading ? (
    <Loader2 className="size-5 animate-spin text-muted-foreground" aria-label={L("Loading", "جارٍ التحميل")} />
  ) : failed ? (
    <p className="text-sm font-bold text-red-700 dark:text-red-300">
      {ERR[failed] ? L(ERR[failed][0], ERR[failed][1]) : L("Could not load. Press Refresh.", "تعذّر التحميل. اضغط تحديث.")}
    </p>
  ) : null
  const open = (id: number) => {
    setLoaded(null)
    setEmployeeId(id)
  }

  return (
    <div className="space-y-4">
      {message && <p className="rounded-md bg-red-50 p-3 text-sm font-bold text-red-800 dark:bg-red-950 dark:text-red-200">{message}</p>}
      {employeeId ? (
        <div className="space-y-4">
          <Button variant="outline" size="sm" onClick={() => setEmployeeId(null)}>
            {L("← Back", "→ رجوع")}
          </Button>
          {loaded?.view === "employee" ? (
            <EmployeeMonth data={loaded.data} bar={monthBar(loaded.data)} send={send} L={L} lang={lang} />
          ) : (
            <>
              {monthBar(null)}
              {waiting}
            </>
          )}
        </div>
      ) : (
        <Tabs value={tab} onValueChange={(v) => setTab(v as typeof tab)}>
          <TabsList className="h-auto flex-wrap justify-start">
            <TabsTrigger value="today">{L("Today", "اليوم")}</TabsTrigger>
            <TabsTrigger value="period">{L("This month", "الشهر")}</TabsTrigger>
            <TabsTrigger value="salaries">{L("Salaries", "الرواتب")}</TabsTrigger>
            {ceo && <TabsTrigger value="performance">{L("Performance", "الأداء")}</TabsTrigger>}
            <TabsTrigger value="setup">{L("Setup", "الإعداد")}</TabsTrigger>
          </TabsList>
          <TabsContent value="today" className="space-y-3">
            <div className="flex flex-wrap items-center gap-2">
              {refresh}
              {loaded?.view === "today" && <span className="text-sm text-muted-foreground" dir="ltr">{loaded.data.day}</span>}
            </div>
            {loaded?.view === "today" ? <TodayTable data={loaded.data} open={open} L={L} lang={lang} /> : waiting}
          </TabsContent>
          <TabsContent value="period" className="space-y-3">
            {monthBar(loaded?.view === "period" ? loaded.data : null)}
            {loaded?.view === "period" ? (
              <>
                <TripsWaiting data={loaded.data} open={open} send={send} L={L} lang={lang} />
                <PeriodTable data={loaded.data} open={open} L={L} />
              </>
            ) : (
              waiting
            )}
          </TabsContent>
          <TabsContent value="salaries" className="space-y-3">
            {loaded?.view === "salaries" ? <Salaries data={loaded.data} bar={monthBar("from" in loaded.data ? loaded.data : null)} send={send} L={L} /> : (
              <>
                {monthBar(null)}
                {waiting}
              </>
            )}
          </TabsContent>
          {ceo && (
            <TabsContent value="performance" className="space-y-3">
              {loaded?.view === "performance" ? (
                <Performance data={loaded.data} bar={monthBar(loaded.data)} L={L} lang={lang} />
              ) : (
                <>
                  {monthBar(null)}
                  {waiting}
                </>
              )}
            </TabsContent>
          )}
          <TabsContent value="setup" className="space-y-4">
            {loaded?.view === "setup" ? <Setup data={loaded.data} send={send} L={L} lang={lang} newLink={newLink} setNewLink={setNewLink} /> : waiting}
          </TabsContent>
        </Tabs>
      )}
    </div>
  )
}

function TodayTable({ data, open, L, lang }: { data: TodayPayload; open: (id: number) => void; L: Say; lang: Lang }) {
  const lines = problemsFirst(data.rows.map(todayLine))
  const c = todayCounts(lines)
  const status = (r: TodayLine) => (
    <>
      <Chip status={r.status} lang={lang} label={r.label} />
      {r.lateNow !== null && <div className="text-xs font-bold text-amber-700 dark:text-amber-300">{L(`${r.lateNow} min late`, `متأخر ${r.lateNow} دقيقة`)}</div>}
    </>
  )
  const group = (r: TodayLine) => (
    <>
      {r.workGroup === "field" ? L("field", "ميداني") : L("office", "مكتب")}
      {r.siteKm !== null && <span>{L(` · at a site ${r.siteKm} km away`, ` · في موقع على بُعد ${r.siteKm} كم`)}</span>}
      {r.suspect && <span className="font-bold text-red-700 dark:text-red-300">{L(" · left far from where they arrived", " · انصرف بعيدًا عن مكان الحضور")}</span>}
    </>
  )
  return (
    <div className="space-y-3">
      <p className="flex flex-wrap gap-x-4 gap-y-1 rounded-lg border bg-muted/30 p-3 text-sm">
        <span>{L("At work", "حضر")}: <b>{c.cameIn}</b></span>
        <span className={c.late ? "text-amber-700 dark:text-amber-300" : ""}>{L("Late", "متأخر")}: <b>{c.late}</b></span>
        <span>{L("Not in yet", "لم يحضر بعد")}: <b>{c.notIn}</b></span>
        {c.absent > 0 && <span className="text-red-700 dark:text-red-300">{L("Absent", "غائب")}: <b>{c.absent}</b></span>}
        <span>{L("On leave", "إجازة")}: <b>{c.onLeave}</b></span>
      </p>
      <div className="space-y-2 md:hidden">
        {lines.map((r) => (
          <div key={r.employeeId} role="button" tabIndex={0} className="rounded-lg border p-3" onClick={() => open(r.employeeId)} onKeyDown={(e) => e.key === "Enter" && open(r.employeeId)}>
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="font-bold">{r.name}</div>
                <div className="text-xs text-muted-foreground">{group(r)}</div>
              </div>
              <div className="text-end">{status(r)}</div>
            </div>
            <div className="mt-2 grid gap-1 text-sm" onClick={(e) => e.stopPropagation()}>
              <div>{L("Arrived", "الحضور")}: {r.inPunch ? <PunchBits p={r.inPunch} lang={lang} /> : "—"}</div>
              <div>{L("Left", "الانصراف")}: {r.outPunch ? <PunchBits p={r.outPunch} lang={lang} /> : "—"}</div>
            </div>
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="p-2 text-start">{L("Employee", "الموظف")}</th>
              <th className="p-2 text-start">{L("Status", "الحالة")}</th>
              <th className="p-2 text-start">{L("Arrived", "الحضور")}</th>
              <th className="p-2 text-start">{L("Left", "الانصراف")}</th>
            </tr>
          </thead>
          <tbody>
            {lines.map((r) => (
              <tr key={r.employeeId} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => open(r.employeeId)}>
                <td className="p-2">
                  <div className="font-bold">{r.name}</div>
                  <div className="text-xs text-muted-foreground">{group(r)}</div>
                </td>
                <td className="p-2">{status(r)}</td>
                <td className="p-2" onClick={(e) => e.stopPropagation()}>{r.inPunch ? <PunchBits p={r.inPunch} lang={lang} /> : "—"}</td>
                <td className="p-2" onClick={(e) => e.stopPropagation()}>{r.outPunch ? <PunchBits p={r.outPunch} lang={lang} /> : "—"}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function PeriodTable({ data, open, L }: { data: PeriodPayload; open: (id: number) => void; L: Say }) {
  const heads = [
    L("Employee", "الموظف"),
    L("Present", "حضور"),
    L("Late", "تأخير"),
    L("Absent", "غياب"),
    L("Leave / sick", "إجازة / مرضي"),
    L("Missing", "ناقص"),
    L("Make-ups", "تعويض"),
    L("Warnings", "إنذارات"),
    L("Deduct (days)", "خصم (أيام)"),
    L("Extra", "إضافي"),
    L("Perfect", "انضباط كامل"),
  ]
  const lines = data.rows.map(periodLine)
  return (
    <>
      <div className="space-y-2 md:hidden">
        {lines.map((s) => (
          <div key={s.employeeId} role="button" tabIndex={0} className="rounded-lg border p-3" onClick={() => open(s.employeeId)} onKeyDown={(e) => e.key === "Enter" && open(s.employeeId)}>
            <div className="flex items-center justify-between gap-2">
              <span className="font-bold">{s.name}</span>
              {s.perfect && <Check className="size-4 text-emerald-700 dark:text-emerald-300" aria-label={L("Perfect", "انضباط كامل")} />}
            </div>
            <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-sm">
              {[
                [heads[1], s.present],
                [heads[2], s.late],
                [heads[3], s.absent],
                [heads[4], s.leaveSick],
                [heads[5], s.missing],
                [heads[6], `${s.makeUps}/5`],
                [heads[7], `${s.warnings}/3`],
                [heads[8], money(s.deductDays)],
                [heads[9], hours(s.extraMinutes)],
              ].map(([k, v]) => (
                <div key={String(k)}>
                  <dt className="text-xs text-muted-foreground">{k}</dt>
                  <dd className="tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>
            {s.overCap && <p className="mt-1 text-xs font-bold text-red-700 dark:text-red-300">{L("over the 5-day cap", "فوق حد الـ٥ أيام")}</p>}
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {heads.map((h) => (
                <th key={h} className="p-2 text-start whitespace-nowrap">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {lines.map((s) => (
              <tr key={s.employeeId} className="cursor-pointer border-t hover:bg-muted/40" onClick={() => open(s.employeeId)}>
                <td className="p-2 font-bold">{s.name}</td>
                <td className="p-2 tabular-nums">{s.present}</td>
                <td className="p-2 tabular-nums">{s.late}</td>
                <td className="p-2 tabular-nums">{s.absent}</td>
                <td className="p-2 tabular-nums">{s.leaveSick}</td>
                <td className="p-2 tabular-nums">{s.missing}</td>
                <td className="p-2 tabular-nums">{s.makeUps}/5</td>
                <td className="p-2 tabular-nums">{s.warnings}/3</td>
                <td className="p-2 tabular-nums">
                  {money(s.deductDays)}
                  {s.overCap && <span className="ms-1 text-xs font-bold text-red-700 dark:text-red-300">{L("over the 5-day cap", "فوق حد الـ٥ أيام")}</span>}
                </td>
                <td className="p-2 tabular-nums">{hours(s.extraMinutes)}</td>
                <td className="p-2">{s.perfect ? <Check className="size-4 text-emerald-700 dark:text-emerald-300" aria-label={L("yes", "نعم")} /> : ""}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {L(
          "Draft only: nothing is deducted until the CEO approves the month. Deduct = late/early/missing days after 3 warnings and 5 make-ups (cap 5 days) + absence days.",
          "مسودة فقط: لا يُخصم شيء قبل موافقة المدير التنفيذي على الشهر. الخصم = أيام التأخير/الانصراف المبكر/البصمة الناقصة بعد ٣ إنذارات و٥ تعويضات (بحد أقصى ٥ أيام) + أيام الغياب.",
        )}
      </p>
    </>
  )
}

function EmployeeMonth({ data, bar, send, L, lang }: { data: EmployeePayload; bar: React.ReactNode; send: Send; L: Say; lang: Lang }) {
  const cancelPunch = async (p: PunchView) => {
    const reason = window.prompt(L("Why cancel this scan?", "سبب إلغاء هذه البصمة؟"))
    if (reason?.trim()) await send({ action: "cancel_punch", punch_id: p.id, reason })
  }
  const days = monthLines(data)
  const dayName = (day: string) =>
    new Date(`${day}T12:00:00Z`).toLocaleDateString(lang === "ar" ? "ar-EG" : "en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" })
  const statusOf = (d: MonthLine) => <Chip status={d.status} lang={lang} label={d.status === "late" ? lateLabel(d) : null} />
  const scansOf = (d: MonthLine) => (
    <div className="flex flex-col gap-1">
      {d.scans.map((p) => (
        <PunchBits key={`${p.id}-${p.direction}`} p={p} lang={lang} onCancel={cancelPunch} />
      ))}
      {d.notes.map((n) => (
        <span key={n.id} className="inline-flex items-center gap-1 text-sm text-sky-700 dark:text-sky-300">
          {L(NOTE[n.kind]?.[0] ?? n.kind, NOTE[n.kind]?.[1] ?? n.kind)}
          {n.minutes ? ` (${n.minutes})` : ""}
          {n.note ? ` — ${n.note}` : ""}
          <button type="button" className="text-destructive" onClick={() => send({ action: "cancel_note", note_id: n.id })} aria-label={L("Cancel note", "إلغاء")}>
            <X className="size-3.5" aria-hidden="true" />
          </button>
        </span>
      ))}
    </div>
  )
  const countsOf = (d: MonthLine) => {
    const o = OUTCOME[d.outcome]
    const text = d.outcome === "deduct" ? L(`Deduct ${money(d.deductDays)} day`, `خصم ${money(d.deductDays)} يوم`) : o ? L(o[0], o[1]) : ""
    const trip = <TripBox employeeId={data.employee.employeeId} day={d} canDecide={data.canDecide} send={send} L={L} />
    if (!text && d.extraMinutes <= 0 && !tripWords(d)) return null
    return (
      <div className="text-sm">
        {text}
        {d.extraMinutes > 0 && <div className="text-emerald-700 dark:text-emerald-300">{L(`Extra ${hours(d.extraMinutes)}`, `إضافي ${hours(d.extraMinutes)}`)}</div>}
        {trip}
      </div>
    )
  }
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-lg font-bold">{data.employee.name}</h3>
        <span className="text-sm text-muted-foreground">{data.employee.workGroup === "field" ? L("field", "ميداني") : L("office", "مكتب")}</span>
        <Button size="sm" variant="outline" asChild>
          <a href={`/api/hr/attendance/rules-sheet?employee_id=${data.employee.employeeId}`} target="_blank" rel="noreferrer">
            <Printer className="size-4" aria-hidden="true" /> {L("Rules sheet to sign", "لائحة الجزاءات للتوقيع")}
          </a>
        </Button>
      </div>
      {bar}
      <SummaryCards s={data.summary} L={L} />
      <LeaveBox key={`${data.employee.employeeId}-${data.leave.year}`} data={data} send={send} L={L} />
      <FixForm key={`${data.employee.employeeId}-${data.from}`} employeeId={data.employee.employeeId} from={data.from} to={data.to} notes={data.notes} send={send} L={L} lang={lang} />
      <div className="space-y-2 md:hidden">
        {days.map((d) => (
          <div key={d.day} className="rounded-lg border p-3">
            <div className="flex items-start justify-between gap-2">
              <span className="font-bold">{dayName(d.day)}</span>
              <div className="text-end">{statusOf(d)}</div>
            </div>
            {(d.scans.length > 0 || d.notes.length > 0) && <div className="mt-2">{scansOf(d)}</div>}
            {countsOf(d)}
          </div>
        ))}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              <th className="p-2 text-start">{L("Day", "اليوم")}</th>
              <th className="p-2 text-start">{L("Status", "الحالة")}</th>
              <th className="p-2 text-start">{L("Scans", "البصمات")}</th>
              <th className="p-2 text-start">{L("Counts as", "يُحسب")}</th>
            </tr>
          </thead>
          <tbody>
            {days.map((d) => (
              <tr key={d.day} className="border-t align-top">
                <td className="p-2 whitespace-nowrap">{dayName(d.day)}</td>
                <td className="p-2">{statusOf(d)}</td>
                <td className="p-2">{scansOf(d)}</td>
                <td className="p-2 text-sm">{countsOf(d)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function LeaveBox({ data, send, L }: { data: EmployeePayload; send: Send; L: Say }) {
  const b = data.leave
  const [opening, setOpening] = useState(String(b.opening || ""))
  const [note, setNote] = useState(b.openingNote ?? "")
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{L(`Leave ${b.year}`, `الإجازات ${b.year}`)}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        {b.entitled === null ? (
          <p className="font-bold text-amber-800 dark:text-amber-200">{L("No hire date in HR: the yearly leave cannot be worked out.", "لا يوجد تاريخ تعيين في الموارد البشرية: لا يمكن حساب الإجازة السنوية.")}</p>
        ) : (
          <p>
            {L(
              `By law: ${b.entitled} days. Carried in: ${b.opening}. Annual taken: ${b.annualUsed}. Casual taken: ${b.casualUsed}/7. Left: ${b.left}.`,
              `حسب القانون: ${b.entitled} يوم. رصيد سابق: ${b.opening}. سنوية مأخوذة: ${b.annualUsed}. عارضة مأخوذة: ${b.casualUsed}/٧. المتبقي: ${b.left}.`,
            )}
          </p>
        )}
        <div className="flex flex-wrap items-end gap-2">
          <Input inputMode="decimal" value={opening} onChange={(e) => setOpening(e.target.value)} className="w-24" aria-label={L("Days carried in", "الرصيد السابق")} placeholder={L("carried in", "رصيد سابق")} />
          <Input value={note} onChange={(e) => setNote(e.target.value)} className="min-w-48 flex-1" aria-label={L("Note", "ملاحظة")} placeholder={L("Note (e.g. from the old records)", "ملاحظة (مثلاً من السجلات القديمة)")} />
          <Button size="sm" variant="outline" onClick={() => send({ action: "set_leave_opening", employee_id: data.employee.employeeId, year: b.year, days: Number(opening) || 0, note })}>
            {L("Save", "حفظ")}
          </Button>
        </div>
      </CardContent>
    </Card>
  )
}

function SummaryCards({ s, L }: { s: PeriodSummary; L: Say }) {
  const items: [string, string][] = [
    [L("Present", "حضور"), String(s.present)],
    [L("Late days", "أيام تأخير"), String(s.late)],
    [L("Absent", "غياب"), String(s.absent)],
    [L("Make-ups used", "تعويضات"), `${s.makeUps}/5`],
    [L("Warnings", "إنذارات"), `${s.warnings}/3`],
    [L("Deduct (days)", "خصم (أيام)"), money(s.disciplinaryCapped + s.absenceDays)],
    [L("Extra time", "وقت إضافي"), hours(s.extraMinutes)],
  ]
  return (
    <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-7">
      {items.map(([k, v]) => (
        <div key={k} className="rounded-lg border p-2">
          <div className="text-xs text-muted-foreground">{k}</div>
          <div className="text-lg font-bold tabular-nums">{v}</div>
        </div>
      ))}
    </div>
  )
}

function FixForm({
  employeeId,
  from,
  to,
  notes,
  send,
  L,
  lang,
}: {
  employeeId: number
  from: string
  to: string
  notes: EmployeePayload["notes"]
  send: Send
  L: Say
  lang: Lang
}) {
  const [kind, setKind] = useState("in")
  const [day, setDay] = useState("")
  // leave and the other notes: days picked on the calendar, saved together (owner 2026-12-29)
  const [picked, setPicked] = useState<Set<string>>(new Set())
  const [time, setTime] = useState("09:00")
  const days = dayChoices(from, to, cairoDay())
  const clock = clock24(time)
  const [minutes, setMinutes] = useState("")
  const [text, setText] = useState("")
  const isScan = kind === "in" || kind === "out"
  const submit = async () => {
    const body = isScan
      ? { action: "add_punch", employee_id: employeeId, day, time: clock, direction: kind, reason: text }
      : { action: "add_note", employee_id: employeeId, days: [...picked], kind, minutes: minutes || null, note: text }
    if (await send(body)) {
      setText("")
      setMinutes("")
      setPicked(new Set())
    }
  }
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{L("Fix a day", "تصحيح يوم")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-wrap items-end gap-2">
        <select value={kind} onChange={(e) => setKind(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label={L("What", "النوع")}>
          <option value="in">{L("Add arrival", "إضافة حضور")}</option>
          <option value="out">{L("Add leaving", "إضافة انصراف")}</option>
          {Object.entries(NOTE).map(([k, v]) => (
            <option key={k} value={k}>
              {lang === "ar" ? v[1] : v[0]}
            </option>
          ))}
        </select>
        {isScan && (
          <select value={day} onChange={(e) => setDay(e.target.value)} className="h-9 rounded-md border bg-background px-2 text-sm" aria-label={L("Day", "اليوم")}>
            <option value="">{L("Choose the day", "اختر اليوم")}</option>
            {days.map((d) => (
              <option key={d.day} value={d.day}>
                {lang === "ar" ? d.ar : d.en}
              </option>
            ))}
          </select>
        )}
        {isScan && (
          <Input
            dir="ltr"
            inputMode="decimal"
            value={time}
            onChange={(e) => setTime(e.target.value)}
            className={`w-24 tabular-nums ${clock ? "" : "border-destructive"}`}
            placeholder="16:30"
            aria-label={L("Time, 24-hour (e.g. 16:30)", "الوقت بنظام ٢٤ ساعة (مثلاً 16:30)")}
            title={L("24-hour time, e.g. 09:05 or 16:30", "بنظام ٢٤ ساعة، مثلاً 09:05 أو 16:30")}
          />
        )}
        {kind === "extra" && <Input inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} className="w-28" placeholder={L("minutes", "دقائق")} />}
        <Input value={text} onChange={(e) => setText(e.target.value)} className="min-w-48 flex-1" placeholder={isScan ? L("Reason (required)", "السبب (إجباري)") : L("Note", "ملاحظة")} />
        <Button size="sm" onClick={() => void submit()} disabled={isScan ? !day || !clock : !picked.size}>
          {!isScan && picked.size > 1 ? L(`Save ${picked.size} days`, `حفظ ${picked.size} أيام`) : L("Save", "حفظ")}
        </Button>
        {!isScan && (
          <div className="basis-full space-y-1">
            <p className="text-sm text-muted-foreground">{L("Click the days on the calendar (click again to take one off).", "اضغط على الأيام في التقويم (اضغط مرة أخرى للإلغاء).")}</p>
            <DayCalendar
              days={daysFromTo(from, to)}
              picked={picked}
              onToggle={(d) => setPicked(toggled(picked, d))}
              taken={new Map(notes.filter((n) => n.kind === kind).map((n) => [n.day, lang === "ar" ? NOTE[kind]?.[1] ?? kind : NOTE[kind]?.[0] ?? kind]))}
              lang={lang}
            />
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function Setup({
  data,
  send,
  L,
  lang,
  newLink,
  setNewLink,
}: {
  data: SetupPayload
  send: Send
  L: Say
  lang: Lang
  newLink: { name: string; url: string } | null
  setNewLink: (v: { name: string; url: string } | null) => void
}) {
  const [pins, setPins] = useState<Record<number, string>>({})
  const [calMonth, setCalMonth] = useState(cairoDay().slice(0, 7))
  const [holidayDays, setHolidayDays] = useState<Set<string>>(new Set())
  const [holidayName, setHolidayName] = useState("")
  const [countFrom, setCountFrom] = useState(dmyFromDay(data.countFrom ?? ""))
  const countDay = dayFromDmy(countFrom)
  const [bonus, setBonus] = useState(String(data.perfectBonus || ""))
  // the boxes show what is saved, also after a reload (approving the device sets the count-from day)
  useEffect(() => setCountFrom(dmyFromDay(data.countFrom ?? "")), [data.countFrom])
  useEffect(() => setBonus(String(data.perfectBonus || "")), [data.perfectBonus])
  const pin = data.trip.office ? `${data.trip.office.lat},${data.trip.office.lng}` : ""
  const [office, setOffice] = useState(pin)
  const [base, setBase] = useState(String(data.trip.baseMinutes))
  const [perKm, setPerKm] = useState(String(data.trip.perKm))
  const [outsideKm, setOutsideKm] = useState(String(data.trip.outsideKm))
  useEffect(() => setOffice(pin), [pin])
  useEffect(() => setBase(String(data.trip.baseMinutes)), [data.trip.baseMinutes])
  useEffect(() => setPerKm(String(data.trip.perKm)), [data.trip.perKm])
  useEffect(() => setOutsideKm(String(data.trip.outsideKm)), [data.trip.outsideKm])
  const tripSame =
    office.trim() === pin && Number(base) === data.trip.baseMinutes && Number(perKm) === data.trip.perKm && Number(outsideKm) === data.trip.outsideKm
  const year = new Date().getFullYear()
  const when = (iso: string | null) => (iso ? new Date(iso).toLocaleString(lang === "ar" ? "ar-EG" : "en-GB", { timeZone: "Africa/Cairo" }) : L("never", "لم يتصل"))
  return (
    <>
      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <Fingerprint className="size-5" aria-hidden="true" /> {L("Fingerprint device", "جهاز البصمة")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {L(
              "On the device: Comm. → Cloud Server Setting → Server address misrmotors.app, port 443, HTTPS on. It appears here; approve it.",
              "على الجهاز: Comm. ← Cloud Server Setting ← عنوان السيرفر misrmotors.app والمنفذ 443 وتشغيل HTTPS. سيظهر هنا، ثم اضغط موافقة.",
            )}
          </p>
          {data.devices.length === 0 && <p>{L("No device has called yet.", "لم يتصل أي جهاز بعد.")}</p>}
          {data.devices.map((d) => (
            <div key={d.id} className="flex flex-wrap items-center gap-2 rounded-md border p-2">
              <span className="font-bold" dir="ltr">{d.serial_no}</span>
              <span className="text-muted-foreground">{d.name}</span>
              <span className={d.status === "active" ? "text-emerald-700" : d.status === "pending" ? "text-amber-700" : "text-muted-foreground"}>
                {d.status === "active" ? L("working", "يعمل") : d.status === "pending" ? L("waiting for approval", "بانتظار الموافقة") : L("off", "متوقف")}
              </span>
              <span className="text-muted-foreground">{L("last call", "آخر اتصال")}: {when(d.last_seen_at)}</span>
              {d.status !== "active" ? (
                <Button size="sm" onClick={() => send({ action: "approve_device", device_id: d.id, name: d.name || L("Office", "المكتب") })}>
                  {L("Approve", "موافقة")}
                </Button>
              ) : (
                <Button size="sm" variant="outline" onClick={() => send({ action: "device_status", device_id: d.id, status: "off" })}>
                  {L("Turn off", "إيقاف")}
                </Button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span>{L("Attendance counts from", "يُحتسب الحضور ابتداءً من")}</span>
            <Input dir="ltr" value={countFrom} onChange={(e) => setCountFrom(e.target.value)} className="w-32 tabular-nums" placeholder="dd/mm/yyyy" aria-label={L("Counts from (day/month/year)", "يُحتسب من (يوم/شهر/سنة)")} />
            <Button size="sm" variant="outline" disabled={!countDay || countDay === data.countFrom} onClick={() => send({ action: "set_count_from", day: countDay })}>
              {L("Save", "حفظ")}
            </Button>
            <span className="text-muted-foreground">
              {data.countFrom
                ? L("Days before it are never absences.", "الأيام قبله لا تُحسب غيابًا.")
                : L("Starts by itself the day you approve the device.", "يبدأ تلقائيًا يوم الموافقة على الجهاز.")}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-2 border-t pt-3">
            <span>{L("Perfect attendance bonus (EGP a month)", "مكافأة الانتظام (جنيه شهريًا)")}</span>
            <Input inputMode="decimal" value={bonus} onChange={(e) => setBonus(e.target.value)} className="w-28" aria-label={L("Bonus amount", "مبلغ المكافأة")} />
            <Button size="sm" variant="outline" disabled={Number(bonus || 0) === data.perfectBonus} onClick={() => send({ action: "set_perfect_bonus", amount: Number(bonus) || 0 })}>
              {L("Save", "حفظ")}
            </Button>
            <span className="text-muted-foreground">{L("0 = no bonus.", "٠ = بدون مكافأة.")}</span>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="flex items-center gap-2 text-base">
            <MapPin className="size-5" aria-hidden="true" /> {L("Field workers' trip time", "وقت طريق العاملين بالخارج")}
          </CardTitle>
        </CardHeader>
        <CardContent className="space-y-3 text-sm">
          <p className="text-muted-foreground">
            {L(
              "Trip time = minutes + minutes per km, in a straight line from the office pin. In the morning it moves the arrival earlier; in the evening the trip back after 16:00 is overtime (15-minute steps, from 30 minutes). Outside Cairo the day is a full day instead (no lateness, no trip overtime). It counts only on days you approve.",
              "وقت الطريق = دقائق ثابتة + دقائق لكل كم، بخط مستقيم من موقع المكتب. صباحًا يُقدّم وقت الحضور، ومساءً يُحتسب طريق العودة بعد ٤ عصرًا وقتًا إضافيًا (بخطوات ١٥ دقيقة، ابتداءً من ٣٠ دقيقة). أما خارج القاهرة فيُحسب اليوم يوم حضور كامل (بلا تأخير وبلا وقت طريق إضافي). لا يُحتسب إلا في الأيام التي تعتمدها.",
            )}
          </p>
          <div className="flex flex-wrap items-center gap-2">
            <span>{L("Office pin", "موقع المكتب")}</span>
            <Input dir="ltr" value={office} onChange={(e) => setOffice(e.target.value)} className="w-72" disabled={!data.canEditTrip} placeholder="https://maps.app.goo.gl/… / 30.05,31.19" aria-label={L("Office pin: a Google Maps link or lat,lng", "موقع المكتب: رابط خرائط جوجل أو lat,lng")} />
            {data.trip.office && (
              <a className="inline-flex items-center text-primary underline" href={`https://maps.google.com/?q=${pin}`} target="_blank" rel="noreferrer">
                <MapPin className="size-3.5" aria-hidden="true" />
                {L("see on the map", "عرض على الخريطة")}
              </a>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Input inputMode="numeric" value={base} onChange={(e) => setBase(e.target.value)} className="w-20" disabled={!data.canEditTrip} aria-label={L("Fixed minutes", "الدقائق الثابتة")} />
            <span>{L("min +", "دقيقة +")}</span>
            <Input inputMode="decimal" value={perKm} onChange={(e) => setPerKm(e.target.value)} className="w-20" disabled={!data.canEditTrip} aria-label={L("Minutes per km", "دقائق لكل كم")} />
            <span>{L("min per km", "دقيقة لكل كم")}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span>{L("Outside Cairo: more than", "خارج القاهرة: أكثر من")}</span>
            <Input inputMode="numeric" value={outsideKm} onChange={(e) => setOutsideKm(e.target.value)} className="w-20" disabled={!data.canEditTrip} aria-label={L("Outside Cairo from (km from the office)", "خارج القاهرة ابتداءً من (كم من المكتب)")} />
            <span>{L("km from the office = a full day, no lateness", "كم من المكتب = يوم حضور كامل بلا تأخير")}</span>
            <Button
              size="sm"
              variant="outline"
              disabled={!data.canEditTrip || tripSame || !office.trim()}
              onClick={() => send({ action: "set_trip", office: office.trim(), base_minutes: Number(base), per_km: Number(perKm), outside_km: Number(outsideKm) })}
            >
              {L("Save", "حفظ")}
            </Button>
          </div>
          <p className="text-muted-foreground">
            {L(
              `Example: a site 10 km away = ${Math.round(data.trip.baseMinutes + data.trip.perKm * 10)} min. At the office (within 300 m) the trip is 0. New numbers re-count the trip days of every month not yet approved.`,
              `مثال: موقع على بُعد ١٠ كم = ${Math.round(data.trip.baseMinutes + data.trip.perKm * 10)} دقيقة. في المكتب (حتى ٣٠٠ متر) لا يوجد وقت طريق. الأرقام الجديدة تُعيد حساب أيام الطريق في كل شهر لم يُعتمد بعد.`,
            )}
            {!data.canEditTrip && L(" Only the CEO can change these.", " التعديل للمدير التنفيذي فقط.")}
          </p>
        </CardContent>
      </Card>

      {data.unmatched.length > 0 && (
        <Card>
          <CardHeader className="pb-2">
            <CardTitle className="text-base">{L("Device numbers not matched to an employee", "أرقام على الجهاز غير مربوطة بموظف")}</CardTitle>
          </CardHeader>
          <CardContent className="space-y-1 text-sm">
            {data.unmatched.map((u) => (
              <div key={u.devicePin} className="flex flex-wrap items-center gap-2">
                <span className="font-bold" dir="ltr">#{u.devicePin}</span>
                <span>{u.deviceName || "—"}</span>
                <span className="text-muted-foreground">{L(`${u.count} scans`, `${u.count} بصمة`)}</span>
                <select
                  defaultValue=""
                  onChange={(e) => e.target.value && send({ action: "save_profile", employee_id: Number(e.target.value), device_pin: u.devicePin, work_group: data.employees.find((x) => x.employeeId === Number(e.target.value))?.workGroup })}
                  className="h-8 rounded-md border bg-background px-2"
                  aria-label={L("Belongs to", "يخص")}
                >
                  <option value="">{L("Belongs to…", "يخص…")}</option>
                  {data.employees.filter((e) => !e.devicePin).map((e) => (
                    <option key={e.employeeId} value={e.employeeId}>
                      {e.name}
                    </option>
                  ))}
                </select>
              </div>
            ))}
          </CardContent>
        </Card>
      )}

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{L("Employees: device number, office/field, check-in link", "الموظفون: رقم البصمة، مكتب/ميداني، رابط الحضور")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {newLink && (
            <div className="space-y-2 rounded-md border border-emerald-300 bg-emerald-50 p-3 dark:bg-emerald-950">
              <p className="font-bold">
                {L(`New check-in link for ${newLink.name} (shown once — send it now):`, `رابط الحضور الجديد لـ ${newLink.name} (يظهر مرة واحدة — أرسله الآن):`)}
              </p>
              <p dir="ltr" className="break-all font-mono text-xs">{newLink.url}</p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => void navigator.clipboard?.writeText(newLink.url)}>
                  <Copy className="size-4" /> {L("Copy", "نسخ")}
                </Button>
                <Button size="sm" variant="outline" asChild>
                  <a href={`https://wa.me/?text=${encodeURIComponent(`رابط تسجيل الحضور والانصراف الخاص بك: ${newLink.url}`)}`} target="_blank" rel="noreferrer">
                    WhatsApp
                  </a>
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setNewLink(null)}>
                  {L("Done", "تم")}
                </Button>
              </div>
            </div>
          )}
          {data.employees.map((e) => (
            <div key={e.employeeId} className="flex flex-wrap items-center gap-2 border-t pt-2">
              <span className="min-w-36 font-bold">{e.name}</span>
              <Input
                inputMode="numeric"
                className="h-8 w-24"
                value={pins[e.employeeId] ?? e.devicePin ?? ""}
                onChange={(ev) => setPins({ ...pins, [e.employeeId]: ev.target.value })}
                placeholder={L("device no.", "رقم البصمة")}
                aria-label={L("Device number", "رقم البصمة")}
              />
              <select
                value={e.workGroup}
                onChange={(ev) => send({ action: "save_profile", employee_id: e.employeeId, device_pin: pins[e.employeeId] ?? e.devicePin, work_group: ev.target.value })}
                className="h-8 rounded-md border bg-background px-2"
                aria-label={L("Office or field", "مكتب أو ميداني")}
              >
                <option value="office">{L("office", "مكتب")}</option>
                <option value="field">{L("field", "ميداني")}</option>
              </select>
              <Button size="sm" variant="outline" onClick={() => send({ action: "save_profile", employee_id: e.employeeId, device_pin: pins[e.employeeId] ?? e.devicePin, work_group: e.workGroup })}>
                {L("Save", "حفظ")}
              </Button>
              <Button
                size="sm"
                variant="outline"
                onClick={async () => {
                  const r = await send({ action: "make_link", employee_id: e.employeeId })
                  if (r?.url) setNewLink({ name: e.name, url: r.url })
                }}
              >
                <Link2 className="size-4" /> {e.linkActive ? L("New link", "رابط جديد") : L("Make link", "عمل رابط")}
              </Button>
              {e.linkActive && (
                <Button size="sm" variant="ghost" onClick={() => send({ action: "stop_link", employee_id: e.employeeId })}>
                  {L("Stop link", "إيقاف الرابط")}
                </Button>
              )}
            </div>
          ))}
        </CardContent>
      </Card>

      <Card>
        <CardHeader className="pb-2">
          <CardTitle className="text-base">{L("Official holidays", "العطلات الرسمية")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          <div className="flex flex-wrap items-center gap-2">
            {[year, year + 1].map((y) => (
              <Button key={y} size="sm" variant="outline" onClick={() => send({ action: "add_suggested_holidays", year: y })}>
                {L(`Add the fixed holidays of ${y}`, `إضافة العطلات الثابتة لسنة ${y}`)}
              </Button>
            ))}
            <span className="text-muted-foreground">
              {L(
                "Eid and the Prophet's birthday follow the moon: add them when the government announces them.",
                "الأعياد والمولد النبوي حسب رؤية الهلال: أضفها عند إعلان الحكومة.",
              )}
            </span>
          </div>
          {data.holidays.map((h) => (
            <div key={h.day} className="flex items-center gap-2">
              <span dir="ltr" className="tabular-nums">{dmyFromDay(h.day)}</span>
              <span>{h.name}</span>
              <button type="button" className="text-destructive" onClick={() => send({ action: "remove_holiday", day: h.day })} aria-label={L("Remove", "حذف")}>
                <X className="size-4" aria-hidden="true" />
              </button>
            </div>
          ))}
          <div className="space-y-2">
            <p className="text-muted-foreground">{L("Click the days off on the calendar, write the name, then Add.", "اضغط على أيام العطلة في التقويم واكتب الاسم ثم إضافة.")}</p>
            <div className="flex items-center gap-2">
              <Button size="sm" variant="outline" onClick={() => setCalMonth(shiftMonth(calMonth, -1))}>
                {L("Previous", "السابق")}
              </Button>
              <span className="min-w-32 text-center font-medium">{monthTitle(calMonth, lang)}</span>
              <Button size="sm" variant="outline" onClick={() => setCalMonth(shiftMonth(calMonth, 1))}>
                {L("Next", "التالي")}
              </Button>
            </div>
            <DayCalendar
              days={monthDays(calMonth)}
              picked={holidayDays}
              onToggle={(d) => setHolidayDays(toggled(holidayDays, d))}
              taken={new Map(data.holidays.map((h) => [h.day, h.name]))}
              lang={lang}
            />
            <div className="flex flex-wrap items-center gap-2">
              <Input value={holidayName} onChange={(e) => setHolidayName(e.target.value)} className="w-56" placeholder={L("Holiday name", "اسم العطلة")} />
              <Button
                size="sm"
                disabled={!holidayDays.size || !holidayName.trim()}
                onClick={async () => {
                  if (await send({ action: "add_holiday", days: [...holidayDays], name: holidayName })) {
                    setHolidayDays(new Set())
                    setHolidayName("")
                  }
                }}
              >
                {holidayDays.size > 1 ? L(`Add ${holidayDays.size} days`, `إضافة ${holidayDays.size} أيام`) : L("Add", "إضافة")}
              </Button>
              {holidayDays.size > 0 && (
                <button type="button" className="text-sm underline" onClick={() => setHolidayDays(new Set())}>
                  {L("Clear", "مسح الاختيار")}
                </button>
              )}
            </div>
          </div>
        </CardContent>
      </Card>
    </>
  )
}
