// The printable job-slip booklet (phase A1): one page per slip number (MH or the chosen initials), the layout the owner approved.
// Printed on A3 (owner, 2026-12-24: "we want it big"): the approved A5 design drawn at twice the size, exactly filling A3.
// On screen it stays at the A5 size, so on a phone the page and the print button stay in view (owner, 2026-12-27).
// Formal Arabic, right to left, no prices anywhere. The worker fills the slip by hand; the manager checks it later.
// No small print at the bottom (owner, 2026-12-24); the cut line at the top stays. A follow-up visit writes the earlier
// slip's number in «متابعة لتقرير رقم» at the top (owner, 2026-12-24).
import { escapeHtml } from "../html-escape"

export const COMPANY_NAME_AR = "شركة مصر للمحركات"
export const MAX_SLIP_PAGES = 200

export const DEFAULT_SLIP_PREFIX = "MH"
/** Booklet initials: 1 to 4 English letters, upper-cased; null when not valid. */
export const parseSlipPrefix = (value: string | null | undefined): string | null => {
  const v = String(value ?? "").trim().toUpperCase()
  return /^[A-Z]{1,4}$/.test(v) ? v : null
}
export const slipNumber = (n: number, prefix = DEFAULT_SLIP_PREFIX) => `${prefix}-${String(n).padStart(4, "0")}`

const STYLE = `
  @page { size: A3; margin: 0; }
  * { box-sizing: border-box; }
  html, body { margin: 0; padding: 0; background: #e5e7eb; }
  body { font-family: "IBM Plex Sans Arabic", "Segoe UI", Tahoma, Arial, sans-serif; }
  .toolbar { position: sticky; top: 0; z-index: 2; display: flex; gap: 12px; align-items: center; justify-content: space-between; padding: 12px 16px; background: #f3f4f6; border-bottom: 1px solid #d1d5db; font-size: 16px; min-width: 148.5mm; direction: rtl; }
  .toolbar button { min-height: 48px; padding: 0 28px; font-size: 18px; font-weight: 700; border-radius: 8px; border: 0; background: #111; color: #fff; cursor: pointer; }
  .a5{width:148.5mm;height:210mm;box-sizing:border-box;padding:3mm 6mm 5mm;background:#fff;color:#111;direction:rtl;font-size:7.5pt;line-height:1.2;display:flex;flex-direction:column;gap:1.6mm;overflow:hidden;margin:12px auto;box-shadow:0 1px 3px rgba(0,0,0,.2);break-after:page;page-break-after:always}
  .a5 .perf{height:5mm;display:flex;align-items:center;justify-content:center;color:#999;font-size:6pt;white-space:nowrap;overflow:hidden;border-bottom:1px dashed #999;flex:none}
  .a5 .hd{display:grid;grid-template-columns:1fr auto 1fr;gap:3mm;align-items:center;border-bottom:.5mm solid #111;padding-bottom:1.2mm;flex:none}
  .a5 .br{display:flex;align-items:center;gap:2mm;font-weight:700;font-size:9.5pt}
  .a5 .logo{height:13mm;width:auto;object-fit:contain}
  .a5 .br small{display:block;font-size:7pt;font-weight:600;color:#333}
  .a5 .fu{display:flex;align-items:flex-end;gap:1mm;width:50mm;height:8mm;padding:0 1.5mm 1.2mm;border:.3mm solid #111;border-radius:.8mm;white-space:nowrap;justify-self:end}
  .a5 .sn{font:700 13pt Inter,Arial,sans-serif;direction:ltr;color:#0f7a5c;border:.5mm solid #0f7a5c;border-radius:1mm;padding:0 2mm}
  .a5 .g3{display:grid;grid-template-columns:1fr 1fr 1fr;gap:0 3mm;flex:none}
  .a5 .g2{display:grid;grid-template-columns:1fr 1fr;gap:0 3mm;flex:none}
  .a5 .hf{display:flex;flex-direction:column;flex:none}
  .a5 .c{display:flex;align-items:flex-end;gap:1mm;height:6.5mm;white-space:nowrap}
  .a5 .c i{font-style:normal;font-family:Inter,Arial,sans-serif;direction:ltr}
  .a5 .s2{grid-column:span 2}
  .a5 .l{flex:1;border-bottom:.25mm dotted #111;height:4mm}
  .a5 .jn{display:inline-flex;flex:1;align-items:flex-end;gap:.5mm;direction:ltr;min-width:0}
  .a5 .x{display:inline-block;width:3mm;height:3mm;border:.3mm solid #111;margin-inline:.8mm 1.8mm;vertical-align:-.4mm}
  .a5 .w{flex:1;display:flex;flex-direction:column;border:.3mm solid #111;border-radius:.8mm;padding:0 1.5mm;min-height:0}
  .a5 .w b{flex:none;line-height:5.5mm;padding-top:.5mm}
  .a5 .w .ln{flex:1;border-bottom:.25mm solid #aaa}
  .a5 .w .ln:last-child{border-bottom:0}
  .a5 table{border-collapse:collapse;width:100%;flex:none;font-size:7pt}
  .a5 th,.a5 td{border:.25mm solid #111;height:6mm;padding:0 1mm;text-align:center}
  .a5 th{height:4.5mm;background:#f0f1ee;font-weight:600}
  .a5 .rs{display:flex;justify-content:space-between;align-items:center;border:.5mm solid #111;border-radius:.8mm;padding:0 2mm;height:7mm;font-weight:700;background:#fdf3d8;flex:none}
  .a5 .sg{display:grid;grid-template-columns:1.3fr 1fr 1fr;gap:2mm;height:14mm;flex:none}
  .a5 .sg div{border:.3mm solid #111;border-radius:.8mm;padding:1mm 1.5mm}
  .a5 .pt{display:grid;grid-template-columns:1fr 1fr;gap:2mm;flex:none}
  @media print {
    html, body { background: #fff; }
    .toolbar { display: none; }
    .a5 { margin: 0; box-shadow: none; zoom: 2; }
    .a5:last-of-type { break-after: auto; page-break-after: auto; }
  }
`

const PARTS_HEAD =
  '<thead><tr><th style="width:4mm">م</th><th>قطعة الغيار</th><th style="width:8mm">الكمية</th><th style="width:9mm">رُكِّبت</th><th style="width:9mm">مطلوبة</th></tr></thead>'
const ARABIC_DIGITS = ["١", "٢", "٣", "٤", "٥", "٦", "٧", "٨", "٩", "١٠"]
const partsHalf = (from: number) =>
  `<table>${PARTS_HEAD}<tbody>${ARABIC_DIGITS.slice(from, from + 5)
    .map((d) => `<tr><td>${d}</td><td></td><td></td><td></td><td></td></tr>`)
    .join("")}</tbody></table>`
const PARTS = `<div class="pt">${partsHalf(0)}${partsHalf(5)}</div>`

// the two big boxes (owner 2026-12-30): the same size, the title on top, then evenly spaced writing lines
const WRITING_LINES = '<span class="ln"></span>'.repeat(5)

const cell = (label: string, extra = "") => `<div class="c${extra}"><b>${label}:</b><span class="l"></span></div>`

const page = (n: number, logo: string, prefix: string) => `<section class="a5">
  <div class="perf">· · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · ·  خط القطع  · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · · ·</div>
  <div class="hd"><div class="br">${logo ? `<img class="logo" src="${logo}" alt="${COMPANY_NAME_AR}">` : ""}<div>${COMPANY_NAME_AR}<small>أمر شغل صيانة</small></div></div><span class="sn">${slipNumber(n, prefix)}</span><div class="fu"><b>متابعة لتقرير رقم:</b><span class="l"></span></div></div>
  <div class="hf">
  <div class="g3">
    <div class="c"><b>رقم الطلب:</b> <span class="jn" dir="ltr"><i>JOB-</i><span class="l"></span></span></div>
    ${cell("التاريخ")}
    ${cell("أمر البيع")}
  </div>
  <div class="g2">
    ${cell("العميل")}
    ${cell("الفرع/الموقع")}
  </div>
  <div class="g3">
    ${cell("الماكينة")}
    ${cell("وقت الوصول")}
    ${cell("وقت الانتهاء")}
  </div>
  ${cell("الفنيون")}
  <div class="c"><b>المنطقة:</b> قريب<span class="x"></span> متوسط<span class="x"></span> بعيد<span class="x"></span> خارج القاهرة<span class="x"></span></div>
  </div>
  <div class="w w1"><b>العطل الذي وُجد:</b>${WRITING_LINES}</div>
  <div class="w w2"><b>الأعمال التي تمت:</b>${WRITING_LINES}</div>
  ${PARTS}
  <div class="rs"><span>النتيجة (مربع واحد):</span><span>تم الإصلاح<span class="x"></span></span><span>يحتاج قطع غيار<span class="x"></span></span><span>يحتاج زيارة أخرى<span class="x"></span></span></div>
  <div class="sg"><div><b>اسم العميل وتوقيعه</b></div><div><b>ختم العميل</b></div><div><b>توقيع الفني</b></div></div>
</section>`

/** One A3 page per number from `from` to `to`. The caller has already checked the range. */
export function jobSlipBookletHtml(input: { from: number; to: number; logoDataUri: string; prefix?: string }): string {
  const prefix = parseSlipPrefix(input.prefix) ?? DEFAULT_SLIP_PREFIX
  const logo = input.logoDataUri.startsWith("data:image/") ? escapeHtml(input.logoDataUri) : ""
  const pages: string[] = []
  for (let n = input.from; n <= input.to; n++) pages.push(page(n, logo, prefix))
  const first = slipNumber(input.from, prefix)
  const last = slipNumber(input.to, prefix)
  return `<!doctype html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${first} – ${last}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="toolbar"><span>${first} – ${last} · ${pages.length} صفحة · مقاس A3</span><button onclick="window.print()">طباعة</button></div>
${pages.join("\n")}
</body>
</html>`
}
