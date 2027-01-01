// The full salaries report (owner 2026-12-30): every worker of one salary month on one A4 landscape page, in formal
// Arabic, with the period's dates, each person's basic salary, allowances, extra time, bonus, deductions, advance
// installments, the CEO's adjustment and the net, whether the month is approved (and on which day), and the totals.
import type { MonthRow } from "./months"
import type { LineKey } from "./pay"
import { arDigits } from "./rules-sheet"
import { pageCss } from "../print/print-theme"
import { cairoParts } from "./time"

export interface ReportLine {
  employeeId: number
  name: string
  number: string | null
  status: MonthRow["status"]
  approvedOn: string | null // the Cairo day it was approved
  partDays: number | null // hired or left during the period: the days paid
  basic: number
  allowances: number
  extra: number
  bonus: number
  deductions: number // absence, lateness, insurance, tax and other deductions, as a positive amount
  advance: number // salary advance installments, as a positive amount
  adjust: number // + or −
  net: number | null
}

const BONUS: LineKey[] = ["bonus", "team_bonus"]
const DEDUCTIONS: LineKey[] = ["absence", "lateness", "insurance", "tax", "other"]

const cents = (n: number) => Math.round(n * 100)
const sum = (row: MonthRow, keys: LineKey[]) =>
  (row.draft?.lines ?? []).filter((l) => keys.includes(l.key)).reduce((s, l) => s + cents(l.amount), 0) / 100

export function reportLines(rows: MonthRow[]): ReportLine[] {
  return rows.map((r) => {
    const d = r.draft
    return {
      employeeId: r.employeeId,
      name: r.name,
      number: r.number,
      status: r.status,
      approvedOn: r.status === "approved" && r.approvedAt ? cairoParts(new Date(r.approvedAt)).day : null,
      partDays: d?.flags.includes("part_period") ? d.employedDays : null,
      basic: sum(r, ["basic"]),
      allowances: sum(r, ["allowances"]),
      extra: sum(r, ["extra_workday", "extra_dayoff"]),
      bonus: sum(r, BONUS),
      deductions: -sum(r, DEDUCTIONS) || 0,
      advance: -sum(r, ["advance"]) || 0,
      adjust: sum(r, ["adjust"]),
      net: d ? d.net : null,
    }
  })
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const money = (n: number) => n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 2026-11-26 → ٢٦/١١/٢٠٢٦ */
const date = (iso: string) => arDigits(iso.split("-").reverse().join("/"))
const STATUS: Record<MonthRow["status"], string> = { approved: "معتمد", draft: "مسودة لم تُعتمد", no_salary: "لا يوجد راتب مسجل" }
const MONEY_KEYS = ["basic", "allowances", "extra", "bonus", "deductions", "advance", "adjust"] as const

export function salaryReportHtml(input: { month: string; from: string; to: string; rows: MonthRow[]; logoUrl: string; today: string }): string {
  const lines = reportLines(input.rows)
  const paid = lines.filter((l) => l.status !== "no_salary")
  const total = (k: (typeof MONEY_KEYS)[number] | "net") => paid.reduce((s, l) => s + cents(l[k] ?? 0), 0) / 100
  const cell = (l: ReportLine, k: (typeof MONEY_KEYS)[number]) => (l.status === "no_salary" ? "—" : money(l[k]))
  const body = lines
    .map((l, i) => {
      const who = `${esc(l.name)}${l.number ? `<div class="sub">${esc(l.number)}</div>` : ""}${
        l.partDays !== null ? `<div class="sub">عن ${arDigits(l.partDays)} يوماً</div>` : ""
      }`
      const state = l.approvedOn ? `${STATUS.approved}<div class="sub">في ${date(l.approvedOn)}</div>` : STATUS[l.status]
      return `<tr><td>${arDigits(i + 1)}</td><td class="name">${who}</td>${MONEY_KEYS.map((k) => `<td class="n">${cell(l, k)}</td>`).join("")}<td class="n net">${
        l.net === null ? "—" : money(l.net)
      }</td><td class="state">${state}</td></tr>`
    })
    .join("\n      ")
  const drafts = lines.filter((l) => l.status === "draft").length
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>كشف الرواتب ${esc(input.month)}</title>
<style>
  ${pageCss("A4 landscape", "10mm", "10mm")}
  body { font-family: "Noto Naskh Arabic", "Amiri", "Times New Roman", serif; color: #111; margin: 0; }
  .page { max-width: 277mm; margin: 0 auto; padding: 4mm 0; }
  header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 6px; font-size: 14px; }
  header img { height: 48px; }
  h1 { text-align: center; font-size: 20px; margin: 12px 0 2px; }
  .period { text-align: center; font-size: 14px; margin: 0 0 10px; }
  table { width: 100%; border-collapse: collapse; font-size: 12.5px; }
  th, td { border: 1px solid #111; padding: 5px 4px; text-align: center; }
  th { background: #f1f1f1; font-size: 12px; }
  td.name { text-align: start; }
  .sub { font-size: 10.5px; color: #444; }
  td.n { direction: ltr; unicode-bidi: plaintext; white-space: nowrap; }
  td.net { font-weight: bold; }
  td.state { font-size: 12px; }
  tfoot td { font-weight: bold; background: #f7f7f7; }
  .note { font-size: 12px; margin: 8px 0 0; }
  .sign { display: grid; grid-template-columns: 1fr 1fr 1fr 1fr; gap: 12px 24px; margin-top: 22px; font-size: 14px; }
  .sign div { display: flex; gap: 6px; }
  .sign span.fill { flex: 1; border-bottom: 1px dotted #111; min-height: 20px; }
  .print { position: fixed; bottom: 16px; left: 16px; padding: 8px 16px; font-size: 15px; }
  @media print { .print { display: none; } }
</style>
</head>
<body>
<button class="print" onclick="window.print()">طباعة</button>
<div class="page">
  <header>
    <img src="${esc(input.logoUrl)}" alt="شعار مصر موتورز" />
    <div>مصر موتورز<br />إدارة الموارد البشرية</div>
  </header>
  <h1>كشف الرواتب الشامل</h1>
  <p class="period">عن الفترة من ${date(input.from)} إلى ${date(input.to)}</p>
  <table>
    <thead><tr><th>م</th><th>الاسم</th><th>الراتب الأساسي</th><th>البدلات</th><th>الوقت الإضافي</th><th>المكافأة</th><th>الخصومات</th><th>أقساط السلف</th><th>تعديل الإدارة</th><th>صافي الراتب</th><th>الحالة</th></tr></thead>
    <tbody>
      ${body}
    </tbody>
    <tfoot><tr><td></td><td>الإجمالي</td>${MONEY_KEYS.map((k) => `<td class="n">${money(total(k))}</td>`).join("")}<td class="n net">${money(total("net"))}</td><td></td></tr></tfoot>
  </table>
  <p class="note">المبالغ بالجنيه المصري. تشمل الخصومات: الغياب والتأخير والتأمينات والضرائب والاستقطاعات الأخرى.${
    drafts ? ` يوجد ${arDigits(drafts)} من الرواتب لم تُعتمد بعد، وقد تتغير مبالغها قبل الاعتماد.` : ""
  }</p>
  <div class="sign">
    <div><span>أعدّه:</span><span class="fill"></span></div>
    <div><span>راجعه:</span><span class="fill"></span></div>
    <div><span>اعتمده:</span><span class="fill"></span></div>
    <div><span>تاريخ الطباعة:</span><span>${date(input.today)}</span></div>
  </div>
</div>
</body>
</html>`
}
