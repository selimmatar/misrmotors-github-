// The cash pay list (owner 2026-12-23): approved salaries that are not on the bank sheet because HR has no bank
// account or no national ID for the person. Printed in formal Arabic, A4, one line per person with a signature box,
// so each one is paid in cash against a signature and nobody is forgotten.
import type { BankSkipLine } from "./bank"
import { arDigits } from "./rules-sheet"
import { pageCss } from "../print/print-theme"

export interface CashLine {
  employeeId: number
  name: string
  amount: number
  reason: "no_bank_account" | "no_national_id"
}

export function cashLines(skipped: BankSkipLine[]): CashLine[] {
  const out: CashLine[] = []
  for (const s of skipped) {
    if ((s.reason === "no_bank_account" || s.reason === "no_national_id") && s.amount !== null && s.amount > 0)
      out.push({ employeeId: s.employeeId, name: s.name, amount: s.amount, reason: s.reason })
  }
  return out
}

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const money = (n: number) => n.toLocaleString("ar-EG", { minimumFractionDigits: 2, maximumFractionDigits: 2 })
/** 2026-11-26 → ٢٦/١١/٢٠٢٦ */
const date = (iso: string) => arDigits(iso.split("-").reverse().join("/"))
const REASON: Record<CashLine["reason"], string> = { no_bank_account: "لا يوجد حساب بنكي", no_national_id: "لا يوجد رقم قومي" }

export function cashListHtml(input: { month: string; from: string; to: string; lines: CashLine[]; logoUrl: string; today: string }): string {
  const total = Math.round(input.lines.reduce((s, l) => s + Math.round(l.amount * 100), 0)) / 100
  const rows = input.lines
    .map(
      (l, i) =>
        `<tr><td>${arDigits(i + 1)}</td><td class="name">${esc(l.name)}<div class="why">${REASON[l.reason]}</div></td><td class="amount">${money(l.amount)}</td><td></td><td></td></tr>`,
    )
    .join("\n      ")
  const body = input.lines.length
    ? `<table>
    <thead><tr><th>م</th><th>الاسم</th><th>صافي الراتب (جنيه)</th><th>توقيع المستلم</th><th>تاريخ الاستلام</th></tr></thead>
    <tbody>
      ${rows}
    </tbody>
    <tfoot><tr><td></td><td>الإجمالي</td><td class="amount">${money(total)}</td><td></td><td></td></tr></tfoot>
  </table>`
    : `<p class="none">لا يوجد من يُصرف له نقداً عن هذه الفترة.</p>`
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>كشف صرف رواتب نقداً ${esc(input.month)}</title>
<style>
  ${pageCss("A4 portrait", "16mm", "16mm")}
  body { font-family: "Noto Naskh Arabic", "Amiri", "Times New Roman", serif; color: #111; margin: 0; }
  .page { max-width: 180mm; margin: 0 auto; padding: 8mm 0; }
  header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 8px; font-size: 15px; }
  header img { height: 56px; }
  h1 { text-align: center; font-size: 22px; margin: 18px 0 4px; }
  .period { text-align: center; font-size: 15px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; font-size: 15px; }
  th, td { border: 1px solid #111; padding: 8px 6px; text-align: center; }
  th { background: #f1f1f1; }
  td.name { text-align: start; }
  .why { font-size: 12px; color: #444; }
  td.amount { direction: ltr; unicode-bidi: plaintext; white-space: nowrap; }
  tbody tr { height: 44px; }
  tfoot td { font-weight: bold; }
  .none { text-align: center; font-size: 17px; margin: 30px 0; }
  .sign { display: grid; grid-template-columns: 1fr 1fr; gap: 18px 32px; margin-top: 34px; font-size: 15px; }
  .sign div { display: flex; gap: 6px; }
  .sign span.fill { flex: 1; border-bottom: 1px dotted #111; min-height: 22px; }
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
  <h1>كشف صرف رواتب نقداً</h1>
  <p class="period">عن الفترة من ${date(input.from)} إلى ${date(input.to)} — للعاملين غير المدرجين في كشف التحويل البنكي</p>
  ${body}
  <div class="sign">
    <div><span>أعدّه:</span><span class="fill"></span></div>
    <div><span>اعتمده:</span><span class="fill"></span></div>
    <div><span>صرفه:</span><span class="fill"></span></div>
    <div><span>تاريخ الطباعة:</span><span>${date(input.today)}</span></div>
  </div>
</div>
</body>
</html>`
}
