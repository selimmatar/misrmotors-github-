// The printable A5 «تقرير تكلفة أمر الشغل» (job orders A2b): every cost line with its PUR / ES number, the totals and
// the profit. Internal only: it carries costs and transport, so it is never given to the customer.
import { escapeHtml } from "../html-escape"
import { formatAmount } from "./advance-print-html"
import type { JobCost } from "./job-cost"
import { COMPANY_NAME_AR } from "./slip-print-html"

const STYLE = `
  @page { size: A5; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e5e7eb; }
  body { font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
  .toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #f3f4f6; border-bottom: 1px solid #d1d5db; font-size: 14px; direction: rtl; }
  .toolbar button { min-height: 44px; padding: 0 20px; font-size: 16px; border-radius: 8px; border: 0; background: #111; color: #fff; cursor: pointer; }
  .a5{width:148mm;min-height:210mm;padding:8mm 10mm;background:#fff;color:#111;direction:rtl;font-size:9pt;line-height:1.5;display:flex;flex-direction:column;gap:3mm;margin:12px auto;box-shadow:0 1px 3px rgba(0,0,0,.2)}
  .hd{display:flex;justify-content:space-between;align-items:center;border-bottom:.5mm solid #111;padding-bottom:2mm}
  .br{display:flex;align-items:center;gap:2mm;font-weight:700;font-size:12pt}
  .logo{width:12mm;height:12mm;object-fit:contain}
  .br small{display:block;font-size:9pt;font-weight:600;color:#333}
  .sn{font:700 13pt Inter,Arial,sans-serif;direction:ltr;color:#0f7a5c;border:.5mm solid #0f7a5c;border-radius:1mm;padding:0 3mm}
  h1{margin:0;text-align:center;font-size:16pt}
  .internal{text-align:center;font-weight:700;border:.3mm solid #b42318;color:#b42318;border-radius:1mm;padding:1mm}
  table{border-collapse:collapse;width:100%}
  th,td{border:.25mm solid #111;padding:1mm 2mm;text-align:start;vertical-align:top}
  th{background:#f0f1ee;font-weight:600}
  .ltr{direction:ltr;unicode-bidi:isolate;font-family:Inter,Arial,sans-serif}
  .num{text-align:end}
  .tot td,.tot th{font-weight:700;background:#fdf3d8}
  .warn{border:.3mm solid #b45309;background:#fef3c7;border-radius:1mm;padding:1mm 2mm}
  .ft{display:flex;justify-content:space-between;font-size:8pt;color:#555;margin-top:auto}
  @media print {
    html, body { background: #fff; }
    .toolbar { display: none; }
    .a5 { margin: 0; box-shadow: none; }
  }
`

export const COST_WARNING_AR: Record<string, string> = {
  cost_above_quote: "التكلفة الفعلية أعلى من التكلفة في عرض السعر.",
  unconfirmed_purchases: "توجد مشتريات لم تُؤكَّد بعد ولا تدخل في التكلفة.",
  open_advance: "يوجد إذن صرف مفتوح على هذا الأمر.",
}

export type CostReportInput = {
  jobNumber: string
  customerName: string
  cost: JobCost
  logoDataUri: string
}

const ref = (...parts: (string | null)[]) => parts.filter(Boolean).map((p) => `<span class="ltr">${escapeHtml(p as string)}</span>`).join(" / ") || "—"
const amt = (n: number | null) => (n === null ? "—" : `<span class="ltr">${formatAmount(n)}</span>`)

export function costReportHtml(input: CostReportInput): string {
  const c = input.cost
  const job = escapeHtml(input.jobNumber)
  const logo = input.logoDataUri.startsWith("data:image/") ? escapeHtml(input.logoDataUri) : ""
  const rows: string[] = []
  for (const s of c.stockParts) rows.push(`<tr><td>${escapeHtml(s.name)} <small>(من المخزن)</small></td><td>—</td><td class="num ltr">${s.quantity}</td><td class="num">${amt(s.unitCost)}</td><td class="num">${amt(s.total)}</td></tr>`)
  for (const b of c.boughtParts) rows.push(`<tr><td>${escapeHtml(b.name)}</td><td>${ref(b.purNumber, b.esNumber)}</td><td class="num ltr">${b.quantity}</td><td class="num">${amt(b.unitPrice)}</td><td class="num">${amt(b.total)}</td></tr>`)
  for (const t of c.transport) rows.push(`<tr><td>${escapeHtml(t.name)} <small>(مواصلات)</small></td><td>${ref(t.purNumber, t.esNumber)}</td><td class="num ltr">1</td><td class="num">${amt(t.total)}</td><td class="num">${amt(t.total)}</td></tr>`)
  const body = rows.length ? rows.join("") : `<tr><td colspan="5">لا توجد بنود تكلفة.</td></tr>`
  const warns = c.warnings.map((w) => `<div class="warn">${escapeHtml(COST_WARNING_AR[w] ?? w)}</div>`).join("")
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>تقرير تكلفة أمر الشغل ${job}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="toolbar"><span>تقرير تكلفة أمر الشغل ${job}</span><button onclick="window.print()">طباعة</button></div>
<section class="a5">
  <div class="hd"><div class="br">${logo ? `<img class="logo" src="${logo}" alt="${COMPANY_NAME_AR}">` : ""}<div>${COMPANY_NAME_AR}<small>قسم الصيانة</small></div></div><span class="sn">${job}</span></div>
  <h1>تقرير تكلفة أمر الشغل</h1>
  <div class="internal">للاستخدام الداخلي فقط</div>
  <table>
    <tr><th>رقم أمر الشغل</th><td class="ltr">${job}</td><th>العميل</th><td>${escapeHtml(input.customerName)}</td></tr>
  </table>
  <table>
    <tr><th>البند</th><th>رقم المرجع</th><th>الكمية</th><th>سعر الوحدة</th><th>الإجمالي</th></tr>
    ${body}
    <tr class="tot"><th colspan="4">إجمالي التكلفة</th><td class="num">${amt(c.cost)}</td></tr>
  </table>
  <table>
    <tr><th>سعر عرض السعر (قبل الضريبة)</th><td class="num">${amt(c.quoted)}</td></tr>
    <tr><th>المفوتر</th><td class="num">${amt(c.invoiced)}</td></tr>
    <tr class="tot"><th>الربح المتوقع (عرض السعر − التكلفة)</th><td class="num">${amt(c.quotedProfit)}</td></tr>
    <tr class="tot"><th>الربح الفعلي</th><td class="num">${amt(c.profit)}</td></tr>
  </table>
  ${warns}
  <div class="ft"><span>${job}</span><span>للاستخدام الداخلي فقط</span></div>
</section>
</body>
</html>`
}
