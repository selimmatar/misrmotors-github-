// A chat answer as a printable A4 page, for "Download PDF" under the answer (owner, 2026-12-04). Built from the same
// blocks the chat screen draws (lib/chat-markdown.ts); every piece of text is escaped, so nothing the model writes
// can become HTML or script in the PDF.
import { parseMarkdown, type Inline } from "../chat-markdown"
import { pageCss } from "../print/print-theme"

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

// a date or a document number keeps its left-to-right order inside an Arabic sentence ("غداً (2026-12-14)")
const ltrBits = (h: string) => h.replace(/\b(\d{4}-\d{2}-\d{2}|[A-Z]{2,4}-\d[\d-]*)\b/g, '<bdi dir="ltr">$1</bdi>')
function parts(p: Inline[]): string {
  return p.map((x) => (x.t === "bold" ? `<b>${ltrBits(esc(x.v))}</b>` : x.t === "italic" ? `<i>${ltrBits(esc(x.v))}</i>` : x.t === "code" ? `<code>${esc(x.v)}</code>` : ltrBits(esc(x.v)))).join("")
}

/** Download PDF is offered only under answers that read like a report: a table, a heading, or a long answer.
 *  A short reply ("Yes, it is rejected") gets no button (owner, 2026-12-04). */
export function isReportLike(text: string): boolean {
  if (text.trim().length >= 700) return true
  return parseMarkdown(text).some((b) => b.k === "table" || b.k === "heading")
}

export type ReportSource = "ceo" | "accountant"
const SOURCE_LABEL: Record<ReportSource, { ar: string; en: string }> = {
  ceo: { ar: "تقرير من مساعد المدير التنفيذي", en: "CEO Assistant report" },
  accountant: { ar: "تقرير من المساعد الذكي", en: "Smart Assistant report" },
}

const NUMERIC = /^[\s(+\-−]*[\d٠-٩][\d٠-٩,.\s%/:-]*\)?\s*(EGP|ج\.?م|جنيه)?\s*$/i
const TOTAL_ROW = /^(\*\*)?\s*(total|grand total|الإجمالي|الاجمالي|المجموع|الإجمالى)\s*(\*\*)?$/i
const textOf = (p: Inline[]) => p.map((x) => x.v).join("").trim()

/** `text` is the answer (Markdown); `printedOn` is shown in the header; `logoDataUri` is the company logo (or ""). */
export function reportHtml(text: string, printedOn: string, source: ReportSource = "ceo", logoDataUri = ""): string {
  // right-to-left only when the answer is mostly Arabic (an English report may still hold Arabic names)
  const arabic = (text.match(/[؀-ۿ]/g)?.length ?? 0) > (text.match(/[A-Za-z]/g)?.length ?? 0)
  const blocks = parseMarkdown(text)
  // the answer's first heading becomes the report title; without one, the report is named after the assistant
  const first = blocks.findIndex((b) => b.k !== "rule")
  const titled = first >= 0 && blocks[first].k === "heading"
  const label = arabic ? SOURCE_LABEL[source].ar : SOURCE_LABEL[source].en
  const title = titled ? parts((blocks[first] as any).parts) : esc(label)
  const body = blocks
    .filter((_, i) => !(titled && i === first))
    .map((b) => {
      if (b.k === "heading") return `<h${b.level + 1}>${parts(b.parts)}</h${b.level + 1}>`
      if (b.k === "rule") return "<hr>"
      if (b.k === "code") return `<pre>${esc(b.text)}</pre>`
      if (b.k === "para") return `<p>${b.lines.map(parts).join("<br>")}</p>`
      if (b.k === "list") {
        const tag = b.ordered ? "ol" : "ul"
        return `<${tag}>${b.items.map((it) => `<li>${parts(it)}</li>`).join("")}</${tag}>`
      }
      // a column whose cells are all numbers lines up at the end and keeps its digits left-to-right
      const numCol = b.head.map((_, j) => b.rows.length > 0 && b.rows.every((r) => !textOf(r[j] ?? []) || NUMERIC.test(textOf(r[j] ?? []))))
      const al = (j: number) => (numCol[j] || b.align[j] === "end" ? "end" : b.align[j] === "center" ? "center" : "start")
      const cell = (tag: "th" | "td", c: Inline[], j: number) =>
        `<${tag} class="${al(j)}${numCol[j] ? " num" : ""}">${numCol[j] && tag === "td" ? `<bdi dir="ltr">${parts(c)}</bdi>` : parts(c)}</${tag}>`
      return `<table><thead><tr>${b.head.map((c, j) => cell("th", c, j)).join("")}</tr></thead><tbody>${b.rows
        .map((r) => `<tr${TOTAL_ROW.test(textOf(r[0] ?? [])) ? ' class="total"' : ""}>${r.map((c, j) => cell("td", c, j)).join("")}</tr>`)
        .join("")}</tbody></table>`
    })
    .join("\n")
  const logo = logoDataUri.startsWith("data:image/") ? `<img class="logo" src="${esc(logoDataUri)}" alt="">` : ""
  return `<!doctype html><html lang="${arabic ? "ar" : "en"}" dir="${arabic ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;600;700&family=Noto+Sans:wght@400;600;700&display=swap">
<style>
${pageCss("A4", "14mm", "14mm", "16mm")}
* { box-sizing: border-box; }
body { margin: 0; font-family: "IBM Plex Sans Arabic", "Noto Sans", sans-serif; font-size: 10.5pt; color: #111; line-height: 1.55; }
header { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding-bottom: 10px; border-bottom: 2.5px solid #1e3a8a; }
.brand { display: flex; align-items: center; gap: 12px; }
.logo { height: 58px; width: auto; max-width: 170px; object-fit: contain; }
.name-ar { font-size: 15pt; font-weight: 700; color: #1e3a8a; line-height: 1.3; }
.name-en { font-size: 10pt; color: #475569; letter-spacing: .03em; }
.meta { text-align: end; font-size: 9pt; color: #475569; line-height: 1.6; }
.meta b { color: #111; font-weight: 600; }
h1 { font-size: 18pt; margin: 16px 0 10px; color: #0f172a; }
h2 { font-size: 13pt; margin: 16px 0 6px; color: #1e3a8a; } h3, h4 { font-size: 11.5pt; margin: 12px 0 4px; }
p { margin: 6px 0; }
table { width: 100%; border-collapse: collapse; margin: 8px 0 12px; font-size: 9.5pt; }
th { background: #1e3a8a; color: #fff; font-weight: 600; white-space: nowrap; }
th, td { border: 1px solid #cbd5e1; padding: 5px 8px; vertical-align: top; }
td.num, th.num { white-space: nowrap; font-variant-numeric: tabular-nums; }
.start { text-align: start; } .end { text-align: end; } .center { text-align: center; }
tbody tr:nth-child(even) td { background: #f5f7fb; }
tr.total td { font-weight: 700; background: #e8edf8 !important; border-top: 2px solid #1e3a8a; }
tr { page-break-inside: avoid; break-inside: avoid; } thead { display: table-header-group; }
pre { background: #f3f4f6; padding: 6px; white-space: pre-wrap; } ul, ol { margin: 4px 0; padding-inline-start: 22px; }
hr { border: 0; border-top: 1px solid #cbd5e1; margin: 12px 0; }
footer { margin-top: 18px; padding-top: 6px; border-top: 1px solid #cbd5e1; font-size: 8.5pt; color: #64748b; }
</style></head><body>
<header><div class="brand">${logo}<div><div class="name-ar">شركة مصر للمحركات</div><div class="name-en" dir="ltr">Misr Motors Co</div></div></div>
<div class="meta">${titled ? `<div><b>${esc(label)}</b></div>` : ""}<div>${arabic ? "تاريخ الطباعة" : "Printed"}: <bdi dir="ltr">${esc(printedOn)}</bdi></div></div></header>
<h1>${title}</h1>
${body}
<footer>${arabic ? "أُعِدَّ هذا التقرير من بيانات النظام وقت الطباعة، وهو للاستخدام الداخلي." : "Prepared from the system's data at the time of printing. For internal use."}</footer>
</body></html>`
}
