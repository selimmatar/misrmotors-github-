// The printable A5 «إذن صرف» (job orders A2b): the cash the accountant hands a worker for their jobs, with the
// worker's signature on receipt. Formal Arabic, right to left, same print style as the job-slip booklet.
import { escapeHtml } from "../html-escape"
import { COMPANY_NAME_AR } from "./slip-print-html"

export const ADVANCE_REASON_AR: Record<string, string> = { parts: "قطع غيار", transport: "مواصلات", parts_transport: "قطع غيار ومواصلات", other: "أخرى" }

/** 1500 → "1,500.00" (Latin digits, two decimals), the same in every browser and on the server. */
export function formatAmount(n: number): string {
  const c = Math.round(Number(n) * 100)
  const whole = Math.trunc(Math.abs(c) / 100).toString().replace(/\B(?=(\d{3})+(?!\d))/g, ",")
  return `${c < 0 ? "-" : ""}${whole}.${String(Math.abs(c) % 100).padStart(2, "0")}`
}

const STYLE = `
  @page { size: A5; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e5e7eb; }
  body { font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
  .toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #f3f4f6; border-bottom: 1px solid #d1d5db; font-size: 14px; direction: rtl; }
  .toolbar button { min-height: 44px; padding: 0 20px; font-size: 16px; border-radius: 8px; border: 0; background: #111; color: #fff; cursor: pointer; }
  .a5{width:148mm;height:210mm;padding:8mm 10mm;background:#fff;color:#111;direction:rtl;font-size:10pt;line-height:1.5;display:flex;flex-direction:column;gap:4mm;margin:12px auto;box-shadow:0 1px 3px rgba(0,0,0,.2)}
  .hd{display:flex;justify-content:space-between;align-items:center;border-bottom:.5mm solid #111;padding-bottom:2mm}
  .br{display:flex;align-items:center;gap:2mm;font-weight:700;font-size:12pt}
  .logo{width:12mm;height:12mm;object-fit:contain}
  .br small{display:block;font-size:9pt;font-weight:600;color:#333}
  .sn{font:700 15pt Inter,Arial,sans-serif;direction:ltr;color:#0f7a5c;border:.5mm solid #0f7a5c;border-radius:1mm;padding:0 3mm}
  h1{margin:0;text-align:center;font-size:18pt}
  table{border-collapse:collapse;width:100%}
  th,td{border:.25mm solid #111;padding:2mm 3mm;text-align:start;vertical-align:top}
  th{width:38mm;background:#f0f1ee;font-weight:600}
  .ltr{direction:ltr;unicode-bidi:isolate;font-family:Inter,Arial,sans-serif}
  .amt{font-size:14pt;font-weight:700}
  .say{border:.3mm solid #111;border-radius:1mm;padding:2mm 3mm;background:#fdf3d8}
  .sg{display:grid;grid-template-columns:1fr 1fr;gap:4mm;margin-top:auto}
  .sg div{border:.3mm solid #111;border-radius:1mm;padding:2mm 3mm;height:26mm}
  .ft{display:flex;justify-content:space-between;font-size:8pt;color:#555}
  @media print {
    html, body { background: #fff; }
    .toolbar { display: none; }
    .a5 { margin: 0; box-shadow: none; }
  }
`

export type AdvancePrintInput = {
  advance: { es_number: string; amount: number; reason: string; note: string | null; created_at: string | null }
  workerName: string
  jobNumbers: string[]
  madeByName?: string | null
  logoDataUri: string
}

const dateOf = (iso: string | null) => {
  const d = iso ? new Date(iso) : null
  return d && !Number.isNaN(d.getTime()) ? d.toISOString().slice(0, 10) : ""
}

export function advancePrintHtml(input: AdvancePrintInput): string {
  const a = input.advance
  const es = escapeHtml(a.es_number)
  const logo = input.logoDataUri.startsWith("data:image/") ? escapeHtml(input.logoDataUri) : ""
  const jobs = input.jobNumbers.length ? input.jobNumbers.map((n) => `<span class="ltr">${escapeHtml(n)}</span>`).join("، ") : "بدون أمر شغل"
  const reason = ADVANCE_REASON_AR[a.reason] ?? escapeHtml(a.reason)
  const amount = formatAmount(a.amount)
  const made = input.madeByName ? `<tr><th>صُرف بمعرفة</th><td>${escapeHtml(input.madeByName)}</td></tr>` : ""
  const note = a.note ? `<tr><th>ملاحظات</th><td>${escapeHtml(a.note)}</td></tr>` : ""
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>إذن صرف ${es}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="toolbar"><span>إذن صرف ${es}</span><button onclick="window.print()">طباعة</button></div>
<section class="a5">
  <div class="hd"><div class="br">${logo ? `<img class="logo" src="${logo}" alt="${COMPANY_NAME_AR}">` : ""}<div>${COMPANY_NAME_AR}<small>قسم الصيانة</small></div></div><span class="sn">${es}</span></div>
  <h1>إذن صرف</h1>
  <table>
    <tr><th>التاريخ</th><td class="ltr">${dateOf(a.created_at)}</td></tr>
    <tr><th>اسم المستلم</th><td>${escapeHtml(input.workerName)}</td></tr>
    <tr><th>المبلغ</th><td><span class="amt ltr">${amount}</span> جنيه مصري</td></tr>
    <tr><th>سبب الصرف</th><td>${reason}</td></tr>
    <tr><th>أوامر الشغل</th><td>${jobs}</td></tr>
    ${made}
    ${note}
  </table>
  <p class="say">أقر أنا الموقع أدناه باستلام المبلغ المذكور أعلاه نقدًا، على أن أقدم فواتير الشراء أو أرد المتبقي إلى الخزينة.</p>
  <div class="sg"><div><b>توقيع المستلم</b></div><div><b>توقيع المحاسب</b></div></div>
  <div class="ft"><span>${es}</span><span>يُحفظ الأصل لدى الحسابات</span></div>
</section>
</body>
</html>`
}
