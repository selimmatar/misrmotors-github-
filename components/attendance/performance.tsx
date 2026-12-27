"use client"
// HR › Attendance › Performance (owner, 2026-12-27; spec docs/superpowers/specs/2026-12-27-hr-performance-design.md):
// the CEO only. Each worker's monthly score with its graphs and money, laid out as the approved mockup, and the
// printed papers (one A4 page per worker). Charts keep time running left to right in both languages.
import { useState, type ReactNode } from "react"
import { Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card"
import { GRADE_AR, GRADE_EN, PERF, gradeOf, type MonthScore } from "@/lib/attendance/performance"
import type { PersonPerformance } from "@/lib/attendance/performance-board"
import { attendancePct, calendarCells, dayLook, monthShort, monthTotals, ranking, ringDash, sparkPath, teamAverage, type PerformancePayload } from "./performance-view"

type Say = (en: string, ar: string) => string
type Lang = "en" | "ar"

const BLUE = "#257de0"
const ORANGE = "#f47230"
const AQUA = "#00b894"
const RING = 2 * Math.PI * 52
const WEEK_EN = ["Sat", "Sun", "Mon", "Tue", "Wed", "Thu", "Fri"]
const WEEK_AR = ["السبت", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"]

const hours = (m: number) => Math.round((m / 60) * 10) / 10
const egp = (v: number, L: Say) => `${v < 0 ? "−" : ""}${Math.abs(v).toLocaleString("en-US", { maximumFractionDigits: 2 })} ${L("EGP", "ج.م")}`
const clock = (m: number) => `${Math.floor(m / 60)}:${String(m % 60).padStart(2, "0")}`
const avg = (xs: number[]) => (xs.length ? Math.round(xs.reduce((a, b) => a + b, 0) / xs.length) : null)

function Spark({ values, color = BLUE, h = 28 }: { values: (number | null)[]; color?: string; h?: number }) {
  const d = sparkPath(values, 100, h - 4)
  // each month is a round dot too (a round cap on a zero-length line stays round when the chart stretches), so a
  // single month with data still shows
  const dots = d.match(/[ML][\d.]+ [\d.]+/g) ?? []
  return (
    <svg viewBox={`-3 -3 106 ${h + 2}`} preserveAspectRatio="none" className="block w-full overflow-visible" style={{ height: h }} aria-hidden="true">
      {d && <path d={d} fill="none" stroke={color} strokeWidth={2} vectorEffect="non-scaling-stroke" />}
      {dots.map((p, k) => (
        <path key={k} d={`M${p.slice(1)} l0.001 0`} stroke={color} strokeWidth={6} strokeLinecap="round" vectorEffect="non-scaling-stroke" />
      ))}
    </svg>
  )
}

function Section({ title, note, children }: { title: string; note?: string; children: ReactNode }) {
  return (
    <Card>
      <CardHeader className="pb-2">
        <CardTitle className="text-base">{title}</CardTitle>
        {note && <p className="text-sm text-muted-foreground">{note}</p>}
      </CardHeader>
      <CardContent>{children}</CardContent>
    </Card>
  )
}

/** A line chart of six months on one scale, with a dot and a tooltip per month. */
function MonthsLine({ months, series, lang, min, max, unit }: { months: string[]; series: { name: string; color: string; values: (number | null)[]; dashed?: boolean }[]; lang: Lang; min: number; max: number; unit: string }) {
  const W = 600
  const H = 150
  const x = (i: number) => (i * W) / (months.length - 1 || 1)
  const y = (v: number) => H - ((v - min) / (max - min || 1)) * H
  return (
    <div dir="ltr">
      <svg viewBox={`-8 -8 ${W + 16} ${H + 16}`} className="block h-44 w-full" role="img">
        {[0, 0.5, 1].map((f) => (
          <line key={f} x1={0} x2={W} y1={H * f} y2={H * f} stroke="#e3e8ef" strokeWidth={1} />
        ))}
        {series.map((s) => (
          <g key={s.name}>
            <path d={sparkPath(s.values, W, H, min, max)} fill="none" stroke={s.color} strokeWidth={2} strokeDasharray={s.dashed ? "6 4" : undefined} />
            {s.values.map((v, i) =>
              v === null ? null : (
                <circle key={i} cx={x(i)} cy={y(v)} r={5} fill={s.color} stroke="#fff" strokeWidth={2}>
                  <title>{`${s.name} · ${monthShort(months[i], lang)}: ${v}${unit}`}</title>
                </circle>
              ),
            )}
          </g>
        ))}
      </svg>
      <div className="mt-1 flex justify-between text-xs text-muted-foreground">
        {months.map((m) => (
          <span key={m}>{monthShort(m, lang)}</span>
        ))}
      </div>
      {series.length > 1 && (
        <div className="mt-2 flex flex-wrap gap-4 text-xs">
          {series.map((s) => (
            <span key={s.name} className="flex items-center gap-1.5">
              <span className="inline-block h-0.5 w-5" style={{ background: s.color }} />
              {s.name}
            </span>
          ))}
        </div>
      )}
    </div>
  )
}

export function Performance({ data, bar, L, lang }: { data: PerformancePayload; bar: ReactNode; L: Say; lang: Lang }) {
  const [sel, setSel] = useState<number | null>(null)
  const i = data.months.length - 1
  const people = data.people
  const one = sel === null ? null : people.find((p) => p.employeeId === sel) ?? null
  const grade = (s: number | null) => (s === null ? "" : lang === "ar" ? GRADE_AR[gradeOf(s)] : GRADE_EN[gradeOf(s)])
  const scoreOf = (p: PersonPerformance, k = i) => p.history[k]?.score ?? null

  // the hero: one worker, or the team's average
  const heroScore = one ? scoreOf(one)?.score ?? null : teamAverage(people, i)
  const scored = people.map((p) => scoreOf(p)).filter((s): s is MonthScore => !!s)
  const heroParts = one
    ? scoreOf(one)?.parts ?? null
    : scored.length
      ? { attendance: avg(scored.map((s) => s.parts.attendance))!, onTime: avg(scored.map((s) => s.parts.onTime))!, overtime: avg(scored.map((s) => s.parts.overtime))! }
      : null
  const trend = data.months.map((_, k) => (one ? scoreOf(one, k)?.score ?? null : teamAverage(people, k)))
  const prev = trend[i - 1] ?? null
  const anyData = people.some((p) => p.history.some((h) => h.score))
  const partial = one ? scoreOf(one)?.partial : people.some((p) => scoreOf(p)?.partial)

  // the four tiles, each with its six months
  const perMonth = data.months.map((_, k) => {
    if (one) {
      const s = scoreOf(one, k)
      return s ? { att: attendancePct(s), late: s.lateMinutes + s.earlyMinutes, ot: hours(s.extraMinutes), abs: s.absent } : null
    }
    const t = monthTotals(people, k)
    return t.people ? { att: t.attendancePct, late: t.lateMinutes, ot: hours(t.extraMinutes), abs: t.absent } : null
  })
  const tile = (key: "att" | "late" | "ot" | "abs") => perMonth.map((m) => (m ? m[key] : null))
  const kpis = [
    { label: L("Attendance", "الحضور"), v: perMonth[i]?.att, unit: "%", values: tile("att"), color: BLUE },
    { label: L("Late + left early (min)", "تأخير وانصراف مبكر (دقيقة)"), v: perMonth[i]?.late, unit: "", values: tile("late"), color: ORANGE },
    { label: L("Overtime (hours)", "العمل الإضافي (ساعة)"), v: perMonth[i]?.ot, unit: "", values: tile("ot"), color: AQUA },
    { label: L("Absences (days)", "الغياب (يوم)"), v: perMonth[i]?.abs, unit: "", values: tile("abs"), color: ORANGE },
  ]

  // lateness over six months: the worker against the team's average per person
  const teamLate = data.months.map((_, k) => {
    const t = monthTotals(people, k)
    return t.people ? Math.round(t.lateMinutes / t.people) : null
  })
  const oneLate = one ? data.months.map((_, k) => (scoreOf(one, k) ? scoreOf(one, k)!.lateMinutes + scoreOf(one, k)!.earlyMinutes : null)) : null
  const lateMax = Math.max(10, ...teamLate.filter((v): v is number => v !== null), ...(oneLate ?? []).filter((v): v is number => v !== null))

  // overtime per month (hours) and who did it this month
  const otMonths = data.months.map((_, k) => (one ? (scoreOf(one, k) ? hours(scoreOf(one, k)!.extraMinutes) : null) : monthTotals(people, k).people ? hours(monthTotals(people, k).extraMinutes) : null))
  const otMax = Math.max(1, ...otMonths.filter((v): v is number => v !== null))
  const otPeople = [...people].filter((p) => (scoreOf(p)?.extraMinutes ?? 0) > 0).sort((a, b) => scoreOf(b)!.extraMinutes - scoreOf(a)!.extraMinutes)
  const otPay = (p: PersonPerformance) => p.money?.rows.find((r) => r.key === "overtime")?.amount ?? 0

  // money: one worker's month, or everyone's added up
  const paid = one ? (one.money ? [one] : []) : people.filter((p) => p.money)
  const sum = (f: (p: PersonPerformance) => number) => Math.round(paid.reduce((a, p) => a + f(p), 0) * 100) / 100
  const draft = paid.some((p) => !p.money!.approved)

  const printUrl = `/api/hr/attendance/paper?month=${encodeURIComponent(data.month)}${one ? `&employee_id=${one.employeeId}` : ""}`
  const firstName = one ? one.name.split(" ")[0] : ""

  // the day grid: everyone × days, or one worker's calendar
  const days = one ? one.days : people[0]?.days ?? []
  const look = (status: string, extra: number) => dayLook(status, extra)
  const tip = (p: PersonPerformance, d: PersonPerformance["days"][number]) => {
    const l = look(d.status, d.extraMinutes)
    const bits = [`${p.name} · ${d.day}`, L(l.en, l.ar)]
    if (d.inAt !== null) bits.push(`${L("in", "حضور")} ${clock(d.inAt)}`)
    if (d.lateMinutes) bits.push(`${L("late", "تأخير")} ${d.lateMinutes} ${L("min", "د")}`)
    if (d.earlyMinutes) bits.push(`${L("left early", "انصراف مبكر")} ${d.earlyMinutes} ${L("min", "د")}`)
    if (d.extraMinutes) bits.push(`${L("overtime", "إضافي")} ${hours(d.extraMinutes)} ${L("h", "س")}`)
    return bits.join(" · ")
  }

  return (
    <div className="space-y-4">
      {bar}
      <p className="flex items-center gap-2 rounded-md bg-slate-100 p-2 text-sm dark:bg-slate-900">
        🔒 {L("Only you (CEO) see this tab. Workers never see these graphs.", "هذه الصفحة تظهر لك فقط (المدير التنفيذي). الموظفون لا يرون هذه الرسوم.")}
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" variant={sel === null ? "default" : "outline"} onClick={() => setSel(null)}>
          {L("All staff", "كل الموظفين")}
        </Button>
        {people.map((p) => (
          <Button key={p.employeeId} size="sm" variant={sel === p.employeeId ? "default" : "outline"} onClick={() => setSel(p.employeeId)}>
            {p.name}
          </Button>
        ))}
        <Button size="sm" className="ms-auto" onClick={() => window.open(printUrl, "_blank")} disabled={!people.length}>
          <Printer className="size-4" />
          {one ? L(`Print ${firstName}'s paper`, `طباعة ورقة ${firstName}`) : L(`Print papers for all staff (${people.length} pages)`, `طباعة أوراق كل الموظفين (${people.length} صفحة)`)}
        </Button>
      </div>
      {!anyData && (
        <p className="rounded-md bg-amber-50 p-3 text-sm font-bold text-amber-900 dark:bg-amber-950 dark:text-amber-100">
          {L(
            `No attendance for these months yet. Counting started on ${data.countFrom ?? "—"}; the graphs fill up month by month.`,
            `لا يوجد حضور لهذه الشهور بعد. بدأ الحساب يوم ${data.countFrom ?? "—"}، والرسوم تمتلئ شهرًا بعد شهر.`,
          )}
        </p>
      )}
      {partial && (
        <p className="text-sm text-muted-foreground">
          {L("Partial month: only the finished working days since counting started are scored.", "شهر غير مكتمل: تُحسب فقط أيام العمل المنتهية منذ بدء الحساب.")}
        </p>
      )}

      <div className="grid gap-4 lg:grid-cols-3">
        <Section title={one ? L(`${one.name} · score`, `${one.name} · الدرجة`) : L("Team score (average)", "درجة الفريق (المتوسط)")} note={L("Out of 100: attendance 50, on time 30, overtime 20.", "من 100: الحضور 50، المواعيد 30، العمل الإضافي 20.")}>
          <div className="flex items-center gap-4">
            <div className="relative size-32 flex-none">
              <svg viewBox="0 0 128 128" className="size-32 -rotate-90" aria-hidden="true">
                <circle cx={64} cy={64} r={52} fill="none" stroke="#e3e8ef" strokeWidth={14} />
                <circle cx={64} cy={64} r={52} fill="none" stroke={BLUE} strokeWidth={14} strokeLinecap="round" strokeDasharray={ringDash(heroScore, Number(RING.toFixed(1)))} />
              </svg>
              <div className="absolute inset-0 flex flex-col items-center justify-center">
                <span className="text-3xl font-bold">{heroScore ?? "—"}</span>
                <span className="max-w-20 text-center text-[11px] leading-tight text-muted-foreground">{grade(heroScore)}</span>
              </div>
            </div>
            <div className="flex-1 space-y-2 text-sm">
              {heroParts &&
                (
                  [
                    [L("Attendance", "الحضور"), heroParts.attendance, PERF.attendance],
                    [L("On time", "المواعيد"), heroParts.onTime, PERF.onTime],
                    [L("Overtime", "العمل الإضافي"), heroParts.overtime, PERF.overtime],
                  ] as const
                ).map(([label, v, max]) => (
                  <div key={label}>
                    <div className="flex justify-between">
                      <span>{label}</span>
                      <b dir="ltr">{v} / {max}</b>
                    </div>
                    <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                      <div className="h-2 rounded" style={{ width: `${(v / max) * 100}%`, background: BLUE }} />
                    </div>
                  </div>
                ))}
              {heroScore !== null && prev !== null && (
                <p className="text-xs text-muted-foreground">
                  {L("Last month", "الشهر السابق")}: {prev} ({heroScore - prev >= 0 ? "+" : "−"}
                  {Math.abs(heroScore - prev)})
                </p>
              )}
            </div>
          </div>
          <div className="mt-3">
            <Spark values={trend} h={40} />
            <div className="flex justify-between text-xs text-muted-foreground" dir="ltr">
              {data.months.map((m, k) => (
                <span key={m} className="flex flex-col items-center">
                  <b className="text-foreground">{trend[k] ?? "—"}</b>
                  {monthShort(m, lang)}
                </span>
              ))}
            </div>
          </div>
        </Section>

        <Section title={L("Team ranking", "ترتيب الفريق")} note={L("This month's score. Tap a name to see that person.", "درجة هذا الشهر. اضغط على الاسم لعرضه.")}>
          <div className="space-y-2">
            {ranking(people, i).map((p, r) => {
              const s = scoreOf(p)?.score ?? null
              return (
                <button key={p.employeeId} type="button" className="block w-full text-start" onClick={() => setSel(p.employeeId)}>
                  <div className="flex justify-between text-sm">
                    <span className={sel === p.employeeId ? "font-bold" : ""}>
                      {s === null ? "–" : r + 1}. {p.name}
                    </span>
                    <b>{s ?? "—"}</b>
                  </div>
                  <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                    <div className="h-2 rounded" style={{ width: `${s ?? 0}%`, background: sel === p.employeeId ? ORANGE : BLUE }} />
                  </div>
                </button>
              )
            })}
          </div>
        </Section>

        <div className="grid grid-cols-2 gap-3">
          {kpis.map((k) => (
            <Card key={k.label}>
              <CardContent className="space-y-1 p-3">
                <p className="text-xs text-muted-foreground">{k.label}</p>
                <p className="text-2xl font-bold">
                  {k.v ?? "—"}
                  {k.v !== null && k.v !== undefined ? k.unit : ""}
                </p>
                <Spark values={k.values} color={k.color} />
              </CardContent>
            </Card>
          ))}
        </div>
      </div>

      <Section title={L("Attendance by day", "الحضور يومًا بيوم")} note={L("Each square is a day. Hover for the times.", "كل مربع يوم. مرّر المؤشر لرؤية المواعيد.")}>
        {one ? (
          <div className="grid max-w-3xl grid-cols-7 gap-1 text-xs">
            {(lang === "ar" ? WEEK_AR : WEEK_EN).map((w) => (
              <span key={w} className="text-center font-semibold text-muted-foreground">
                {w}
              </span>
            ))}
            {calendarCells(one.days).map((d, k) =>
              d ? (
                <div key={d.day} title={tip(one, d)} className="min-h-12 rounded border border-slate-200 p-1 text-slate-900 dark:border-slate-700" style={{ background: look(d.status, d.extraMinutes).bg }}>
                  <div className="flex justify-between font-bold">
                    <span>{Number(d.day.slice(8, 10))}</span>
                    {d.extraMinutes > 0 && <span>+{hours(d.extraMinutes)}{L("h", "س")}</span>}
                  </div>
                  <div className="truncate">
                    {d.status === "late"
                      ? d.lateMinutes > 0
                        ? `${L("Late", "تأخير")} ${d.lateMinutes}${L("m", "د")}`
                        : `${L("Left early", "انصراف مبكر")} ${d.earlyMinutes}${L("m", "د")}`
                      : L(look(d.status, 0).en, look(d.status, 0).ar)}
                  </div>
                </div>
              ) : (
                <div key={`b${k}`} />
              ),
            )}
          </div>
        ) : (
          <div className="overflow-x-auto" dir="ltr">
            <table className="border-separate border-spacing-0.5 text-xs">
              <thead>
                <tr>
                  <th />
                  {days.map((d) => (
                    <th key={d.day} className="w-6 font-normal text-muted-foreground">
                      {Number(d.day.slice(8, 10))}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {people.map((p) => (
                  <tr key={p.employeeId}>
                    <th className="whitespace-nowrap pe-2 text-start font-medium">
                      <button type="button" onClick={() => setSel(p.employeeId)}>
                        {p.name}
                      </button>
                    </th>
                    {p.days.map((d) => (
                      <td key={d.day} title={tip(p, d)} className="h-6 w-6 rounded border border-slate-200 dark:border-slate-700" style={{ background: look(d.status, d.extraMinutes).bg }} />
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <div className="mt-3 flex flex-wrap gap-3 text-xs">
          {(["on_time", "late", "absent", "leave", "off"] as const).map((st) => (
            <span key={st} className="flex items-center gap-1">
              <span className="inline-block size-3 rounded border border-slate-300" style={{ background: look(st, 0).bg }} />
              {L(look(st, 0).en, look(st, 0).ar)}
            </span>
          ))}
          <span className="flex items-center gap-1">
            <span className="inline-block size-3 rounded" style={{ background: look("on_time", 60).bg }} />
            {L("With overtime", "مع عمل إضافي")}
          </span>
        </div>
      </Section>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={L("Arrival times", "مواعيد الحضور")} note={L("Each dot is a day's arrival; above the 9:00 line is late.", "كل نقطة وقت حضور يوم؛ فوق خط 9:00 تأخير.")}>
          <div dir="ltr" className="flex gap-2">
            <div className="relative h-36 w-10 text-xs text-muted-foreground">
              {[
                [630, "10:30"],
                [570, "9:30"],
                [540, "9:00"],
                [510, "8:30"],
              ].map(([m, t]) => (
                <span key={t} className={`absolute ${t === "9:00" ? "font-bold text-foreground" : ""}`} style={{ top: `${(1 - (Number(m) - 510) / 120) * 100}%`, transform: "translateY(-50%)" }}>
                  {t}
                </span>
              ))}
            </div>
            <div className="relative h-36 flex-1 border-b border-slate-300">
              <div className="absolute inset-x-0 border-t-2 border-dashed border-slate-800 dark:border-slate-200" style={{ top: "75%" }} />
              {(one ? [one] : people).flatMap((p) =>
                p.days.map((d, k) =>
                  d.inAt === null || !["on_time", "late", "missing_out"].includes(d.status) ? null : (
                    <span
                      key={`${p.employeeId}-${d.day}`}
                      title={`${p.name} · ${d.day} · ${clock(d.inAt)}`}
                      className="absolute size-2.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-2 ring-white dark:ring-slate-950"
                      style={{ left: `${((k + 0.5) / (p.days.length || 1)) * 100}%`, top: `${(1 - (Math.min(630, Math.max(510, d.inAt)) - 510) / 120) * 100}%`, background: d.lateMinutes > 0 ? ORANGE : BLUE, opacity: one ? 1 : 0.7 }}
                    />
                  ),
                ),
              )}
            </div>
          </div>
        </Section>

        <Section title={L("Late + left early, 6 months (minutes)", "التأخير والانصراف المبكر خلال 6 أشهر (دقيقة)")} note={one ? L("This person against the team's average per person.", "هذا الموظف مقارنة بمتوسط الفريق للفرد.") : L("The team's average per person.", "متوسط الفريق للفرد.")}>
          <MonthsLine
            months={data.months}
            lang={lang}
            min={0}
            max={lateMax}
            unit={L(" min", " د")}
            series={[
              ...(one && oneLate ? [{ name: one.name, color: ORANGE, values: oneLate }] : []),
              { name: L("Team avg", "متوسط الفريق"), color: one ? "#8a93a0" : ORANGE, values: teamLate, dashed: !!one },
            ]}
          />
        </Section>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Section title={L("Overtime per month (hours)", "العمل الإضافي شهريًا (ساعة)")}>
          <div dir="ltr" className="flex h-40 items-end gap-3">
            {otMonths.map((v, k) => (
              <div key={data.months[k]} className="flex flex-1 flex-col items-center justify-end gap-1" title={`${monthShort(data.months[k], lang)}: ${v ?? "—"}`}>
                <span className="text-xs font-bold">{v ?? "—"}</span>
                <div className="w-full max-w-12 rounded-t" style={{ height: `${((v ?? 0) / otMax) * 110}px`, background: AQUA, minHeight: v ? 4 : 0 }} />
                <span className="text-xs text-muted-foreground">{monthShort(data.months[k], lang)}</span>
              </div>
            ))}
          </div>
        </Section>
        <Section title={L("Who did the overtime this month", "من قام بالعمل الإضافي هذا الشهر")}>
          {otPeople.length ? (
            <div className="space-y-2 text-sm">
              {(one ? otPeople.filter((p) => p.employeeId === one.employeeId) : otPeople).map((p) => (
                <div key={p.employeeId}>
                  <div className="flex justify-between">
                    <span>{p.name}</span>
                    <span>
                      <b>{hours(scoreOf(p)!.extraMinutes)}</b> {L("h", "س")} · {egp(otPay(p), L)}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded bg-slate-200 dark:bg-slate-800">
                    <div className="h-2 rounded" style={{ width: `${(scoreOf(p)!.extraMinutes / scoreOf(otPeople[0])!.extraMinutes) * 100}%`, background: AQUA }} />
                  </div>
                </div>
              ))}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">{L("No overtime this month.", "لا يوجد عمل إضافي هذا الشهر.")}</p>
          )}
        </Section>
      </div>

      <Section title={L("Money this month", "المبالغ هذا الشهر")} note={draft ? L("Draft: this month's salaries are not approved yet.", "مبدئي: لم تُعتمد رواتب هذا الشهر بعد.") : undefined}>
        {paid.length ? (
          <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
            {[
              [L("Net pay", "صافي المبلغ"), sum((p) => p.money!.net)],
              [L("Overtime pay", "مقابل العمل الإضافي"), sum(otPay)],
              [L("Absence and lateness", "خصم الغياب والتأخير"), sum((p) => p.money!.rows.find((r) => r.key === "attendance")?.amount ?? 0)],
              [L("Advances still owed", "المتبقي من السلف"), sum((p) => p.advanceLeft)],
            ].map(([label, v]) => (
              <div key={String(label)} className="rounded-lg border p-3">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="text-xl font-bold" dir="ltr">
                  {egp(Number(v), L)}
                </p>
              </div>
            ))}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">{L("No salary in HR for this month.", "لا يوجد راتب مسجل في الموارد البشرية لهذا الشهر.")}</p>
        )}
      </Section>

      <Section title={one ? L(`${one.name} · month by month`, `${one.name} · شهرًا بشهر`) : L("Team · month by month", "الفريق · شهرًا بشهر")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-start text-muted-foreground">
                <th className="py-1 text-start">{L("Month", "الشهر")}</th>
                <th className="text-start">{L("Score", "الدرجة")}</th>
                <th className="text-start">{L("Attendance", "الحضور")}</th>
                <th className="text-start">{L("Late + early (min)", "تأخير وانصراف (د)")}</th>
                <th className="text-start">{L("Overtime (h)", "إضافي (س)")}</th>
                <th className="text-start">{L("Absences", "الغياب")}</th>
              </tr>
            </thead>
            <tbody>
              {data.months.map((m, k) => (
                <tr key={m} className="border-b last:border-0">
                  <td className="py-1">{monthShort(m, lang)} {m.slice(0, 4)}</td>
                  <td>{trend[k] ?? "—"}</td>
                  <td>{perMonth[k]?.att ?? "—"}{perMonth[k]?.att !== null && perMonth[k]?.att !== undefined ? "%" : ""}</td>
                  <td>{perMonth[k]?.late ?? "—"}</td>
                  <td>{perMonth[k]?.ot ?? "—"}</td>
                  <td>{perMonth[k]?.abs ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>

      <Section title={L("Everyone this month", "كل الموظفين هذا الشهر")}>
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b text-muted-foreground">
                <th className="py-1 text-start">{L("Name", "الاسم")}</th>
                <th className="text-start">{L("Department", "القسم")}</th>
                <th className="text-start">{L("Score", "الدرجة")}</th>
                <th className="text-start">{L("Days attended", "أيام الحضور")}</th>
                <th className="text-start">{L("Absences", "الغياب")}</th>
                <th className="text-start">{L("Late + early (min)", "تأخير وانصراف (د)")}</th>
                <th className="text-start">{L("Overtime (h)", "إضافي (س)")}</th>
                <th className="text-start">{L("Net pay", "الصافي")}</th>
              </tr>
            </thead>
            <tbody>
              {ranking(people, i).map((p) => {
                const s = scoreOf(p)
                return (
                  <tr key={p.employeeId} className={`cursor-pointer border-b last:border-0 ${sel === p.employeeId ? "bg-slate-100 dark:bg-slate-900" : ""}`} onClick={() => setSel(p.employeeId)}>
                    <td className="py-1 font-medium">{p.name}</td>
                    <td>{p.department ?? "—"}</td>
                    <td>{s ? `${s.score} · ${grade(s.score)}` : "—"}</td>
                    <td>{s ? `${s.attended} / ${s.counted - s.excused}` : "—"}</td>
                    <td>{s?.absent ?? "—"}</td>
                    <td>{s ? s.lateMinutes + s.earlyMinutes : "—"}</td>
                    <td>{s ? hours(s.extraMinutes) : "—"}</td>
                    <td dir="ltr" className="text-start">{p.money ? egp(p.money.net, L) : "—"}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  )
}

