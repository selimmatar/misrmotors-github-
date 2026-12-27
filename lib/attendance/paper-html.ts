// The worker's monthly performance paper (owner, 2026-12-27: "I want to be able to print this for each worker to give
// him his paper"). One A4 page per worker, formal Arabic, right to left, the layout approved in the mockup. Only that
// worker's own numbers and money: no other name, no rank, no team average. Names are escaped.
import { escapeHtml } from "../html-escape"
import { COMPANY_NAME_AR } from "../job-orders/slip-print-html"
import { weekday } from "./time"
import { GRADE_AR, PERF, type MonthScore } from "./performance"
import type { PerfDay, PerformanceBoard, PersonPerformance } from "./performance-board"

const MONTHS_AR = ["يناير", "فبراير", "مارس", "أبريل", "مايو", "يونيو", "يوليو", "أغسطس", "سبتمبر", "أكتوبر", "نوفمبر", "ديسمبر"]
const WEEK_AR = ["السبت", "الأحد", "الاثنين", "الثلاثاء", "الأربعاء", "الخميس", "الجمعة"]
const RING = 251.3 // 2π × 40

/** "2026-12" → "ديسمبر 2026" (a salary month is named after the month it ends in). */
export const monthAr = (month: string) => `${MONTHS_AR[Number(month.slice(5, 7)) - 1] ?? ""} ${month.slice(0, 4)}`
const dmy = (day: string) => `${Number(day.slice(8, 10))}/${Number(day.slice(5, 7))}/${day.slice(0, 4)}`
const egp = (v: number) => {
  const s = Math.abs(v).toLocaleString("en-US", { minimumFractionDigits: Number.isInteger(v) ? 0 : 2, maximumFractionDigits: 2 })
  return `${v < 0 ? "− " : ""}${s} ج.م`
}
const hours = (minutes: number) => {
  const h = Math.round((minutes / 60) * 10) / 10
  return Number.isInteger(h) ? String(h) : h.toFixed(1)
}

/** A calendar cell's light print tint and its words (readable in black and white too). */
function cell(d: PerfDay): { cls: string; text: string } {
  switch (d.status) {
    case "off":
      return { cls: d.extraMinutes > 0 ? "c-ot" : "c-off", text: d.extraMinutes > 0 ? "عمل إضافي" : "عطلة" }
    case "holiday":
      return { cls: d.extraMinutes > 0 ? "c-ot" : "c-off", text: d.extraMinutes > 0 ? "عمل إضافي" : "عطلة رسمية" }
    case "leave":
      return { cls: "c-leave", text: "إجازة" }
    case "sick":
      return { cls: "c-leave", text: "إجازة مرضية" }
    case "excused":
      return { cls: "c-leave", text: "غياب بعذر" }
    case "absent":
      return { cls: "c-abs", text: "غياب" }
    case "late":
      // a "late" day can come from leaving early alone: say which
      return { cls: "c-late", text: d.lateMinutes > 0 ? `تأخير ${d.lateMinutes}د` : "انصراف مبكر" }
    case "on_time":
      return { cls: d.extraMinutes > 0 ? "c-ot" : "c-ok", text: "في الموعد" }
    case "missing_in":
    case "missing_out":
      return { cls: "c-miss", text: "بصمة ناقصة" }
    case "not_counted":
      return { cls: "c-none", text: "—" }
    default:
      return { cls: "c-none", text: "" } // future, waiting, open
  }
}

function calendar(days: PerfDay[]): string {
  if (!days.length) return ""
  const lead = (weekday(days[0].day) + 1) % 7 // Saturday first
  const cells = [
    ...Array.from({ length: lead }, () => `<div class="cd c-blank"></div>`),
    ...days.map((d, i) => {
      const c = cell(d)
      const n = i === 0 || d.day.endsWith("-01") ? `${Number(d.day.slice(8, 10))}/${Number(d.day.slice(5, 7))}` : String(Number(d.day.slice(8, 10)))
      // overtime hours, and the minutes of a day late only from leaving early, sit beside the day number, so the
      // words always fit the cell
      const ot =
        d.extraMinutes > 0 ? `<em>+${hours(d.extraMinutes)}س</em>` : d.status === "late" && d.lateMinutes === 0 && d.earlyMinutes > 0 ? `<em>${d.earlyMinutes}د</em>` : ""
      return `<div class="cd ${c.cls}"><div class="cn"><b>${n}</b>${ot}</div><span>${c.text}</span></div>`
    }),
  ]
  const six = cells.length > 35 ? " six" : ""
  return `<div class="box cal${six}"><div class="hd2"><h2>سجل الحضور اليومي</h2><div class="lg">
<span><i class="c-ok"></i>في الموعد</span><span><i class="c-ot"></i>مع عمل إضافي (+ساعات)</span><span><i class="c-late"></i>تأخير (بالدقائق)</span><span><i class="c-leave"></i>إجازة</span><span><i class="c-abs"></i>غياب</span></div></div>
<div class="grid7">${WEEK_AR.map((w) => `<span class="wd">${w}</span>`).join("")}${cells.join("")}</div></div>`
}

/** Arrival dots: 8:30 at the bottom, 10:30 at the top, the 9:00 line dashed; later than 9:00 is late. */
function arrivals(days: PerfDay[]): string {
  const n = days.length || 1
  const dots = days
    .map((d, i) => ({ d, i }))
    .filter(({ d }) => d.inAt !== null && ["on_time", "late", "missing_out"].includes(d.status))
    .map(({ d, i }) => {
      const top = (1 - (Math.min(630, Math.max(510, d.inAt!)) - 510) / 120) * 100
      return `<i class="dot${d.lateMinutes > 0 ? " late" : ""}" style="right:${(((i + 0.5) / n) * 100).toFixed(2)}%;top:${top.toFixed(1)}%"></i>`
    })
  return `<div class="box"><h2>مواعيد الحضور</h2><div class="arr"><div class="ax"><span style="top:-8px">10:30</span><span style="top:36px">9:30</span><span style="top:58px" class="b">9:00</span><span style="top:80px">8:30</span></div>
<div class="plot"><div class="g50"></div><div class="g75"></div>${dots.join("")}</div></div>
<p class="note">كل نقطة يوم حضور، وما فوق خط 9:00 تأخير.</p></div>`
}

/** The six-month score line, drawn right to left (the newest month on the left, as Arabic reads). */
function trend(history: PersonPerformance["history"]): string {
  const k = history.length - 1 || 1
  const known = history.flatMap((h) => (h.score ? [h.score.score] : []))
  // the bottom of the scale follows the lowest score, so a steady 80-something still shows its ups and downs
  const low = Math.max(0, Math.floor((Math.min(100, ...known) - 10) / 10) * 10)
  const x = (i: number) => (100 - (i * 100) / k).toFixed(1)
  const y = (v: number) => (40 - ((v - low) / (100 - low || 1)) * 40).toFixed(1)
  let path = ""
  let pen = false
  history.forEach((h, i) => {
    if (!h.score) return void (pen = false)
    path += `${pen ? "L" : "M"}${x(i)} ${y(h.score.score)} `
    pen = true
  })
  const dots = history.map((h, i) => (h.score ? `<circle cx="${x(i)}" cy="${y(h.score.score)}" r="1.6" fill="#257de0"></circle>` : "")).join("")
  // oldest first: in a right-to-left row the oldest month sits on the right, under the line's first point
  const labels = history.map((h) => `<span><b>${h.score ? h.score.score : "—"}</b>${MONTHS_AR[Number(h.month.slice(5, 7)) - 1]}</span>`).join("")
  return `<div class="box"><h2>درجة الأداء خلال 6 أشهر</h2>
<svg viewBox="0 -3 100 46" preserveAspectRatio="none" class="tr" aria-hidden="true"><path d="${path.trim()}" fill="none" stroke="#257de0" stroke-width="2" vector-effect="non-scaling-stroke"></path>${dots}</svg>
<div class="tl">${labels}</div></div>`
}

function scoreBox(s: MonthScore, prev: MonthScore | null, prevMonth: string): string {
  const delta = prev ? s.score - prev.score : null
  const deltaText = delta === null ? "" : `مقارنة بشهر ${MONTHS_AR[Number(prevMonth.slice(5, 7)) - 1]}: ${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${Math.abs(delta)}`
  const part = (label: string, v: number, max: number) =>
    `<div class="pt"><div class="pl"><span>${label}</span><b>${v} / ${max}</b></div><div class="bar"><div style="width:${Math.round((v / max) * 100)}%"></div></div></div>`
  const stats: [string, string | number][] = [
    ["أيام الحضور", s.attended],
    ["الإجازات", s.excused],
    ["أيام الغياب", s.absent],
    ["دقائق التأخير", s.lateMinutes],
    ["دقائق الانصراف المبكر", s.earlyMinutes],
    ["ساعات العمل الإضافي", hours(s.extraMinutes)],
  ]
  return `<div class="two">
<div class="box sc"><div class="ring"><svg width="96" height="96" viewBox="0 0 96 96" aria-hidden="true"><circle cx="48" cy="48" r="40" fill="none" stroke="#e3e8ef" stroke-width="11"></circle><circle cx="48" cy="48" r="40" fill="none" stroke="#257de0" stroke-width="11" stroke-linecap="round" stroke-dasharray="${((s.score / 100) * RING).toFixed(1)} ${RING}" transform="rotate(-90 48 48) scale(1 -1) translate(0 -96)"></circle></svg><div class="rv"><b>${s.score}</b><span>من 100</span></div></div>
<div class="pts"><div class="gr"><span>درجة الأداء:</span><b>${GRADE_AR[s.grade]}</b><span class="dl">${deltaText}</span></div>
${part("الحضور", s.parts.attendance, PERF.attendance)}${part("الالتزام بالمواعيد", s.parts.onTime, PERF.onTime)}${part("العمل الإضافي", s.parts.overtime, PERF.overtime)}</div></div>
<div class="stats">${stats.map(([l, v]) => `<div class="box st"><span>${l}</span><b>${v}</b></div>`).join("")}</div></div>`
}

function moneyBox(p: PersonPerformance, month: string): string {
  if (!p.money) return ""
  const rows = p.money.rows
    .map((r) => (r.key === "net" ? `<tr class="net"><th scope="row">${r.ar}</th><td>${egp(r.amount)}</td></tr>` : `<tr><th scope="row">${r.ar}</th><td>${egp(r.amount)}</td></tr>`))
    .join("")
  const owed = p.advanceLeft > 0 ? `<tr><th scope="row">المتبقي من السلفة</th><td>${egp(p.advanceLeft)}</td></tr>` : ""
  const draft = p.money.approved ? "" : `<p class="draft">مبدئي — لم تُعتمد رواتب الشهر بعد</p>`
  return `<div class="box money"><h2>المستحقات المالية · ${MONTHS_AR[Number(month.slice(5, 7)) - 1]}</h2>${draft}<table class="m${p.money.rows.length + (owed ? 1 : 0) > 7 ? " tight" : ""}"><tbody>${rows}${owed}</tbody></table></div>`
}

const RULES = `<div class="box rules"><h2>طريقة حساب الدرجة</h2>
<p><b>الحضور ${PERF.attendance}:</b> أيام الحضور من أيام العمل، والإجازة المعتمدة لا تُخصم.</p>
<p><b>المواعيد ${PERF.onTime}:</b> درجة عن كل ${PERF.minutesPerPoint} دقائق تأخير أو انصراف مبكر.</p>
<p><b>العمل الإضافي ${PERF.overtime}:</b> درجتان عن كل ساعة حتى 10 ساعات.</p>
<p class="mut">90 فأكثر ممتاز · 75 جيد جدًا · 60 جيد · أقل من 60 يحتاج إلى تحسين</p></div>`

function page(board: PerformanceBoard, p: PersonPerformance, logo: string): string {
  const last = p.history[p.history.length - 1]
  const prev = p.history[p.history.length - 2] ?? null
  const s = last?.score ?? null
  const workdays = s ? s.workdays : p.days.filter((d) => d.workday).length
  const partial = s?.partial ? `<p class="partial">شهر غير مكتمل: تم احتساب ${s.counted} من ${s.workdays} يوم عمل.</p>` : ""
  const body = s
    ? `${scoreBox(s, prev?.score ?? null, prev?.month ?? "")}${partial}${calendar(p.days)}<div class="two">${arrivals(p.days)}${trend(p.history)}</div>`
    : `<div class="box empty">لا توجد بيانات حضور لهذا الشهر بعد.</div>`
  const money = moneyBox(p, board.month)
  return `<section class="pg">
<div class="hd"><div class="br">${logo ? `<img src="${logo}" alt="">` : ""}<div><span class="co">${COMPANY_NAME_AR} · إدارة الموارد البشرية</span><h1>تقرير الأداء الشهري · ${monthAr(board.month)}</h1><span class="per">الفترة من ${dmy(board.from)} إلى ${dmy(board.to)}</span></div></div>
<div class="who"><b>${escapeHtml(p.name)}</b><span>${p.department ? `${escapeHtml(p.department)} · ` : ""}${workdays} يوم عمل</span></div></div>
${body}
<div class="${money ? "two" : "one"}">${money}${RULES}</div>
<div class="sig"><div><span>توقيع الموظف</span><i></i></div><div><span>اعتماد الإدارة</span><i></i></div><div><span>التاريخ</span><i></i></div></div>
</section>`
}

const STYLE = `
@page { size: A4; margin: 0; }
* { box-sizing: border-box; }
html, body { margin: 0; padding: 0; background: #e5e7eb; }
body { font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; color: #1b222c; }
.toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #f3f4f6; border-bottom: 1px solid #d1d5db; font-size: 16px; direction: rtl; }
.toolbar button { min-height: 48px; padding: 0 28px; font-size: 18px; font-weight: 700; border-radius: 8px; border: 0; background: #111; color: #fff; cursor: pointer; }
.pg { width: 794px; height: 1123px; margin: 12px auto; padding: 36px 44px; background: #fff; display: flex; flex-direction: column; gap: 8px; overflow: hidden; box-shadow: 0 1px 3px rgba(0,0,0,.2); break-after: page; page-break-after: always; direction: rtl; }
h1 { margin: 0; font-size: 22px; font-weight: 700; }
h2 { margin: 0; font-size: 15px; font-weight: 700; }
.box { border: 1px solid #c9d0da; border-radius: 10px; padding: 10px 12px; min-width: 0; display: flex; flex-direction: column; gap: 6px; }
.hd { display: flex; justify-content: space-between; align-items: flex-end; border-bottom: 2px solid #1b222c; padding-bottom: 8px; }
.br { display: flex; align-items: center; gap: 10px; }
.br img { height: 44px; width: auto; object-fit: contain; }
.br > div { display: flex; flex-direction: column; }
.co, .per { font-size: 13px; color: #3d4654; font-weight: 600; }
.per { font-weight: 400; }
.who { display: flex; flex-direction: column; align-items: flex-end; }
.who b { font-size: 17px; }
.who span { font-size: 13px; color: #3d4654; }
.two { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 10px; }
.one { display: grid; grid-template-columns: 1fr; gap: 10px; }
.sc { flex-direction: row; gap: 14px; align-items: center; }
.ring { position: relative; width: 96px; height: 96px; flex: none; }
.rv { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; }
.rv b { font-size: 28px; line-height: 1; }
.rv span { font-size: 12px; color: #4a5361; }
.pts { flex: 1; display: flex; flex-direction: column; gap: 5px; }
.gr { display: flex; align-items: baseline; gap: 8px; flex-wrap: wrap; font-size: 13px; color: #4a5361; }
.gr b { font-size: 18px; color: #1b222c; }
.gr .dl { font-size: 12px; }
.pt { display: flex; flex-direction: column; gap: 3px; }
.pl { display: flex; justify-content: space-between; font-size: 12px; }
.bar { height: 7px; background: #e3e8ef; border-radius: 4px; overflow: hidden; }
.bar div { height: 7px; background: #257de0; border-radius: 4px; }
.stats { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 8px; }
.st { padding: 7px 10px; gap: 0; }
.st span { font-size: 12px; color: #4a5361; }
.st b { font-size: 21px; font-variant-numeric: tabular-nums; }
.partial, .draft { margin: 0; font-size: 12px; font-weight: 600; color: #7a4b00; }
.hd2 { display: flex; justify-content: space-between; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.lg { display: flex; gap: 12px; font-size: 12px; color: #2f3744; }
.lg span { display: flex; align-items: center; gap: 5px; }
.lg i { width: 12px; height: 12px; border-radius: 3px; display: inline-block; }
.grid7 { display: grid; grid-template-columns: repeat(7, minmax(0, 1fr)); gap: 4px; }
.wd { font-size: 12px; font-weight: 600; text-align: center; color: #3d4654; }
.cd { min-height: 38px; border-radius: 6px; padding: 3px 4px; display: flex; flex-direction: column; justify-content: space-between; font-size: 12px; line-height: 16px; }
.cd span { white-space: nowrap; overflow: hidden; }
.six .grid7 { gap: 3px; }
.six .cd { min-height: 30px; padding: 1px 4px; line-height: 14px; }
.cn { display: flex; justify-content: space-between; align-items: baseline; }
.cn em { font-style: normal; font-weight: 700; font-size: 12px; }
.c-ok { background: #dbe9fb; border: 1px solid #9db4d4; }
.c-ot { background: #9dc8f7; }
.c-late { background: #fde2a1; }
.c-leave { background: #e3e7ec; }
.c-abs { background: #f3c1c1; color: #7a1616; }
.c-miss { background: #fff; border: 1px dashed #7a4b00; }
.c-off { background: #f4f5f7; }
.c-none { background: #fff; border: 1px solid #eef0f3; color: #8a93a0; }
.c-blank { background: transparent; }
.arr { display: flex; gap: 6px; }
.ax { position: relative; width: 34px; height: 88px; font-size: 12px; color: #4a5361; }
.ax span { position: absolute; left: 0; }
.ax .b { font-weight: 700; color: #1b222c; }
.plot { position: relative; flex: 1; height: 88px; border-bottom: 1px solid #9aa3af; border-top: 1px dashed #d5dbe3; }
.g50 { position: absolute; left: 0; right: 0; top: 50%; border-top: 1px dashed #d5dbe3; }
.g75 { position: absolute; left: 0; right: 0; top: 75%; border-top: 2px dashed #1b222c; }
.dot { position: absolute; width: 8px; height: 8px; border-radius: 50%; background: #257de0; box-shadow: 0 0 0 1.5px #fff; transform: translate(50%, -50%); }
.dot.late { background: #f47230; border-radius: 1px; }
.note, .mut { margin: 0; font-size: 12px; color: #4a5361; }
.tr { width: 100%; height: 58px; display: block; overflow: visible; }
.tl { display: flex; justify-content: space-between; font-size: 12px; color: #4a5361; }
.tl span { display: flex; flex-direction: column; align-items: center; }
.tl b { color: #1b222c; font-size: 13px; }
.m { width: 100%; border-collapse: collapse; font-size: 13px; font-variant-numeric: tabular-nums; }
.m th, .m td { padding: 4px 8px; border-bottom: 1px solid #d5dbe3; }
.m th { text-align: right; font-weight: 500; width: 60%; }
.m td { text-align: left; white-space: nowrap; }
.m tr:last-child th, .m tr:last-child td { border-bottom: 0; }
.m.tight th, .m.tight td { padding: 2px 8px; }
.m tr.net th, .m tr.net td { font-weight: 700; border-top: 1.5px solid #1b222c; }
.rules { font-size: 12px; line-height: 18px; gap: 4px; }
.rules p { margin: 0; }
.empty { font-size: 16px; font-weight: 600; padding: 40px; align-items: center; }
.sig { margin-top: auto; display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 20px; font-size: 13px; }
.sig div { display: flex; flex-direction: column; gap: 20px; }
.sig i { border-bottom: 1px solid #1b222c; }
@media print {
  html, body { background: #fff; }
  .toolbar { display: none; }
  .pg { margin: 0; box-shadow: none; }
  .pg:last-of-type { break-after: auto; page-break-after: auto; }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
}`

/** The papers of a month: one page per worker, or only `employeeId`'s. */
export function performancePaperHtml(input: { board: PerformanceBoard; employeeId?: number; logoDataUri: string }): string {
  const { board } = input
  const people = input.employeeId === undefined ? board.people : board.people.filter((p) => p.employeeId === input.employeeId)
  const logo = input.logoDataUri.startsWith("data:image/") ? escapeHtml(input.logoDataUri) : ""
  const title = people.length === 1 ? `تقرير الأداء · ${escapeHtml(people[0].name)} · ${monthAr(board.month)}` : `تقارير الأداء · ${monthAr(board.month)}`
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${title}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="toolbar"><span>${title} · ${people.length} صفحة · مقاس A4</span><button onclick="window.print()">طباعة</button></div>
${people.map((p) => page(board, p, logo)).join("\n")}
</body>
</html>`
}
