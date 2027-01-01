// The attendance and penalty rules sheet each worker signs (spec 2026-12-22 §5.5), in formal Arabic, A4.
// Every time and number is read from RULES, PAY and LEAVE, so the sheet always says what the system does.
import { RULES } from "./rules"
import { PAY } from "./pay"
import { LEAVE } from "./leave"
import { pageCss } from "../print/print-theme"

const AR = "٠١٢٣٤٥٦٧٨٩"
export const arDigits = (v: string | number) => String(v).replace(/[0-9]/g, (d) => AR[Number(d)])
// 12-hour time with the part of the day, as people say it: ٩:٢١ صباحاً، ٤:٠٠ عصراً
const clock = (minutes: number) => {
  const h = Math.floor(minutes / 60)
  const part = h < 12 ? "صباحاً" : h < 13 ? "ظهراً" : h < 17 ? "عصراً" : "مساءً"
  return `${arDigits(`${h % 12 || 12}:${String(minutes % 60).padStart(2, "0")}`)} ${part}`
}
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!)
const pct = (x: number) => arDigits(Math.round(x * 100)) + "٪"

export function rulesSheetRules(): string[] {
  const lateFrom = RULES.start + RULES.grace + 1
  return [
    `مواعيد العمل من الساعة ${clock(RULES.start)} حتى الساعة ${clock(RULES.end)}، من السبت إلى الخميس، ويوم الجمعة راحة أسبوعية.`,
    `يُثبت الحضور والانصراف بالبصمة على جهاز الشركة، ويُثبته العاملون في المواقع الخارجية من رابط الحضور على الهاتف.`,
    `يُسمح بتأخير حتى ${arDigits(RULES.grace)} دقيقة. ويُخصم ربع يوم عند الحضور من ${clock(lateFrom)} حتى ${clock(RULES.quarterUntil)}، ونصف يوم عند الحضور بعد ${clock(RULES.quarterUntil)} حتى ${clock(RULES.halfUntil)}، ويُعدّ الحضور بعد ${clock(RULES.halfUntil)} غياباً عن اليوم.`,
    `لا يُخصم التأخير إذا حضر العامل حتى ${clock(RULES.makeUpLatestIn)} وانصرف في ${clock(RULES.makeUpOutAt)} أو بعدها، وذلك ${arDigits(RULES.makeUpsPerMonth)} مرات في الشهر بحد أقصى. ويبقى اليوم يوم تأخير في حساب مكافأة الانتظام.`,
    `يُطبّق على الانصراف المبكر ما يُطبّق على التأخير: لا خصم عند الانصراف في ${clock(RULES.earlyGraceFrom)} أو بعدها، ويُخصم ربع يوم عند الانصراف من ${clock(RULES.earlyQuarterFrom)} حتى قبل ${clock(RULES.earlyGraceFrom)}، ونصف يوم من ${clock(RULES.earlyHalfFrom)} حتى قبل ${clock(RULES.earlyQuarterFrom)}، ويوم كامل قبل ${clock(RULES.earlyHalfFrom)}.`,
    `أول ${arDigits(RULES.warningsPerMonth)} مخالفات في الشهر يُكتفى فيها بإنذار كتابي، ويُطبّق الخصم ابتداءً من المخالفة التالية.`,
    `نسيان بصمة الحضور أو الانصراف يُعفى منه مرتين في الشهر، ويُعامل ابتداءً من المرة الثالثة معاملة التأخير.`,
    `يُخصم أجر يوم عن كل يوم غياب بغير إذن. ولا يزيد الخصم بسبب الجزاءات في الشهر الواحد على أجر ${arDigits(RULES.monthlyCapDays)} أيام وفقاً لقانون العمل.`,
    `الإجازة المرضية بتقرير طبي لا يُخصم عنها.`,
    `لا يُحتسب العمل الإضافي إلا بموافقة الإدارة أو بأمر شغل مؤكد بعد الساعة ${clock(RULES.end)}، ويُصرف بنسبة ${pct(PAY.extraWorkday)} من أجر الساعة في أيام العمل و${pct(PAY.extraDayOff)} في يوم الجمعة والعطلات الرسمية.`,
    `تُصرف مكافأة انتظام شهرية لمن لم يتأخر ولم يغب ولم ينسَ البصمة طوال الشهر.`,
    `الإجازة السنوية ${arDigits(LEAVE.afterSixMonths)} يوماً بعد ستة أشهر من الخدمة، و${arDigits(LEAVE.fromSecondYear)} يوماً ابتداءً من السنة الثانية، و${arDigits(LEAVE.long)} يوماً لمن أمضى عشر سنوات أو بلغ الخمسين. ومنها ${arDigits(LEAVE.casualPerYear)} أيام عارضة في السنة، بحد أقصى يومين متتاليين.`,
    `يعمل رابط الحضور على الهاتف بتسجيل الوقت والموقع وصورة لحظة الضغط على زر الحضور أو الانصراف فقط، ولا يتتبع الموقع في أي وقت آخر.`,
    `يُحسب الراتب الشهري من أول يوم في الشهر حتى آخر يوم فيه، ويجوز للإدارة إقفال الشهر قبل نهايته عند صرف الرواتب، وتُحتسب الأيام المتبقية مع الشهر التالي دون أن ينقص الراتب.`,
  ]
}

export function rulesSheetHtml(input: { name: string | null; number: string | null; logoUrl: string; today: string }): string {
  const line = (label: string, value: string | null) =>
    `<div class="field"><span>${label}:</span><span class="fill">${value ? esc(value) : ""}</span></div>`
  return `<!DOCTYPE html>
<html lang="ar" dir="rtl">
<head>
<meta charset="utf-8" />
<title>لائحة الحضور والانصراف والجزاءات</title>
<style>
  ${pageCss("A4 portrait", "16mm", "16mm", "18mm")}
  * { box-sizing: border-box; }
  body { font-family: "Cairo", "Noto Naskh Arabic", "Arial", sans-serif; color: #111; font-size: 13.5px; line-height: 1.85; margin: 0; }
  .page { max-width: 178mm; margin: 0 auto; }
  header { display: flex; align-items: center; justify-content: space-between; border-bottom: 2px solid #111; padding-bottom: 8px; }
  header img { height: 58px; }
  h1 { font-size: 20px; margin: 14px 0 4px; text-align: center; }
  .intro { text-align: center; margin: 0 0 10px; }
  ol { margin: 0; padding-inline-start: 26px; list-style-type: arabic-indic; }
  li { margin-bottom: 5px; }
  .ack { margin-top: 16px; border: 1px solid #111; padding: 10px 12px; }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 14px 24px; margin-top: 18px; }
  .field { display: flex; gap: 8px; align-items: flex-end; }
  .fill { flex: 1; border-bottom: 1px dotted #111; min-height: 22px; padding-inline: 4px; }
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
  <h1>لائحة الحضور والانصراف والجزاءات</h1>
  <p class="intro">تسري هذه اللائحة على جميع العاملين اعتباراً من تاريخ توقيعها.</p>
  <ol>
    ${rulesSheetRules().map((r) => `<li>${r}</li>`).join("\n    ")}
  </ol>
  <div class="ack">
    أقرّ أنا الموقّع أدناه بأنني اطّلعت على هذه اللائحة وفهمت ما جاء بها، وألتزم بتطبيقها.
    <div class="grid">
      ${line("اسم العامل", input.name)}
      ${line("الرقم الوظيفي", input.number)}
      ${line("التوقيع", null)}
      ${line("التاريخ", null)}
      ${line("عن الإدارة", null)}
      ${line("تاريخ الطباعة", arDigits(input.today))}
    </div>
  </div>
</div>
</body>
</html>`
}
