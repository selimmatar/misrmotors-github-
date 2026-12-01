// The printable A5 purchase-slip booklet (job orders A2b, spec §12.4): one blank page per printed number MH-P-0041.
// Office only, never given to the customer: the worker writes what was bought (item / qty / shop / price / from stock),
// how it was paid (إذن صرف number or transfer), the transport, the total, and signs. Same print style as the job slip.
import { escapeHtml } from "../html-escape"
import { COMPANY_NAME_AR, MAX_SLIP_PAGES } from "./slip-print-html"

export const MAX_PURCHASE_PAGES = MAX_SLIP_PAGES
export const purchaseSlipNumber = (n: number) => `MH-P-${String(n).padStart(4, "0")}`

const STYLE = `
  @page { size: 148mm 210mm; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e5e7eb; }
  body { font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
  .toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #f3f4f6; border-bottom: 1px solid #d1d5db; font-size: 14px; direction: rtl; }
  .toolbar button { min-height: 44px; padding: 0 20px; font-size: 16px; border-radius: 8px; border: 0; background: #111; color: #fff; cursor: pointer; }
  .a5{width:148mm;height:210mm;padding:5mm 6mm;background:#fff;color:#111;direction:rtl;font-size:8pt;line-height:1.25;display:flex;flex-direction:column;gap:2.2mm;overflow:hidden;margin:12px auto;box-shadow:0 1px 3px rgba(0,0,0,.2);break-after:page;page-break-after:always}
  .a5 .hd{display:flex;justify-content:space-between;align-items:center;border-bottom:.5mm solid #111;padding-bottom:1.2mm;flex:none}
  .a5 .br{display:flex;align-items:center;gap:2mm;font-weight:700;font-size:9.5pt}
  .a5 .logo{height:13mm;width:auto;object-fit:contain}
  .a5 .br small{display:block;font-size:7pt;font-weight:600;color:#333}
  .a5 .sn{font:700 13pt Inter,Arial,sans-serif;direction:ltr;color:#0f7a5c;border:.5mm solid #0f7a5c;border-radius:1mm;padding:0 2mm}
  .a5 .g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 3mm;flex:none}
  .a5 .c{display:flex;align-items:flex-end;gap:1mm;height:6.5mm;white-space:nowrap}
  .a5 .c i{font-style:normal;font-family:Inter,Arial,sans-serif;direction:ltr}
  .a5 .l{flex:1;border-bottom:.25mm dotted #111;height:4mm}
  .a5 .jn{display:inline-flex;flex:1;align-items:flex-end;gap:.5mm;direction:ltr;min-width:0}
  .a5 .x{display:inline-block;width:3mm;height:3mm;border:.3mm solid #111;margin-inline:.8mm 1.8mm;vertical-align:-.4mm}
  .a5 h2{margin:0;font-size:8.5pt;flex:none}
  .a5 table{border-collapse:collapse;width:100%;flex:none;font-size:7.5pt}
  .a5 th,.a5 td{border:.25mm solid #111;height:6.4mm;padding:0 1mm;text-align:center}
  .a5 th{height:4.8mm;background:#f0f1ee;font-weight:600}
  .a5 .pay{display:flex;gap:4mm;align-items:center;border:.3mm solid #111;border-radius:.8mm;padding:0 2mm;height:8mm;flex:none}
  .a5 .pay .c{flex:1}
  .a5 .tot{display:flex;justify-content:space-between;align-items:center;border:.5mm solid #111;border-radius:.8mm;padding:0 2mm;height:8mm;font-weight:700;background:#fdf3d8;flex:none}
  .a5 .tot .l{max-width:45mm}
  .a5 .sg{display:grid;grid-template-columns:1fr 1fr;gap:2mm;height:15mm;flex:none;margin-top:auto}
  .a5 .sg div{border:.3mm solid #111;border-radius:.8mm;padding:1mm 1.5mm}
  .a5 .ft{display:flex;justify-content:space-between;font-size:6pt;color:#555;flex:none}
  @media print {
    html, body { background: #fff; }
    .toolbar { display: none; }
    .a5 { margin: 0; box-shadow: none; }
    .a5:last-of-type { break-after: auto; page-break-after: auto; }
  }
`

const ARABIC_DIGITS = ["١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩", "١٠"]
const ITEMS = `<table><thead><tr><th style="width:5mm">م</th><th>الصنف</th><th style="width:11mm">الكمية</th><th style="width:28mm">المحل</th><th style="width:18mm">السعر</th><th style="width:13mm">من المخزن</th></tr></thead><tbody>${ARABIC_DIGITS.slice(0, 8)
  .map((d) => `<tr><td>${d}</td><td></td><td></td><td></td><td></td><td><span class="x"></span></td></tr>`)
  .join("")}</tbody></table>`
const TRANSPORT = `<table><thead><tr><th style="width:5mm">م</th><th style="width:36mm">الغرض</th><th>من</th><th>إلى</th><th style="width:18mm">المبلغ</th></tr></thead><tbody>${ARABIC_DIGITS.slice(0, 3)
  .map((d) => `<tr><td>${d}</td><td>للشراء<span class="x"></span> إلى العميل<span class="x"></span></td><td></td><td></td><td></td></tr>`)
  .join("")}</tbody></table>`

const cell = (label: string) => `<div class="c"><b>${label}:</b><span class="l"></span></div>`

const page = (n: number, logo: string) => `<section class="a5">
  <div class="hd"><div class="br">${logo ? `<img class="logo" src="${logo}" alt="${COMPANY_NAME_AR}">` : ""}<div>${COMPANY_NAME_AR}<small>إيصال مشتريات أمر شغل</small></div></div><span class="sn">${purchaseSlipNumber(n)}</span></div>
  <div class="g3">
    <div class="c"><b>رقم الطلب:</b> <span class="jn" dir="ltr"><i>JOB-</i><span class="l"></span></span></div>
    ${cell("التاريخ")}
    ${cell("الفني")}
  </div>
  <h2>الأصناف المشتراة</h2>
  ${ITEMS}
  <div class="pay"><b>طريقة الدفع:</b><span>إذن صرف<span class="x"></span></span><div class="c"><b>رقم الإذن:</b> <span class="jn" dir="ltr"><i>ES-</i><span class="l"></span></span></div><span>تحويل<span class="x"></span></span></div>
  <h2>المواصلات</h2>
  ${TRANSPORT}
  <div class="tot"><span>الإجمالي (الأصناف + المواصلات):</span><span class="l"></span></div>
  <div class="sg"><div><b>اسم الفني والتوقيع</b></div><div><b>مراجعة المدير</b></div></div>
  <div class="ft"><span>يُرفق إيصال المحل مع هذه الصفحة</span><span>للاستخدام الداخلي فقط · لا يُسلَّم للعميل</span></div>
</section>`

/** One blank A5 purchase-slip page per number from `from` to `to`. The caller has already checked the range. */
export function purchaseBookletHtml(input: { from: number; to: number; logoDataUri: string }): string {
  const logo = input.logoDataUri.startsWith("data:image/") ? escapeHtml(input.logoDataUri) : ""
  const pages: string[] = []
  for (let n = input.from; n <= input.to; n++) pages.push(page(n, logo))
  const first = purchaseSlipNumber(input.from)
  const last = purchaseSlipNumber(input.to)
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${first} – ${last}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="toolbar"><span>${first} – ${last} · ${pages.length} صفحة</span><button onclick="window.print()">طباعة</button></div>
${pages.join("\n")}
</body>
</html>`
}
