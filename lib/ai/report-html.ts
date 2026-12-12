// A chat answer as a printable A4 page, for "Download PDF" under the answer (owner, 2026-12-04). Built from the same
// blocks the chat screen draws (lib/chat-markdown.ts); every piece of text is escaped, so nothing the model writes
// can become HTML or script in the PDF.
import { parseMarkdown, type Inline } from "../chat-markdown"

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;")

function parts(p: Inline[]): string {
  return p.map((x) => (x.t === "bold" ? `<b>${esc(x.v)}</b>` : x.t === "italic" ? `<i>${esc(x.v)}</i>` : x.t === "code" ? `<code>${esc(x.v)}</code>` : esc(x.v))).join("")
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

/** `text` is the answer (Markdown); `printedOn` is shown under the title. */
export function reportHtml(text: string, printedOn: string, source: ReportSource = "ceo"): string {
  // right-to-left only when the answer is mostly Arabic (an English report may still hold Arabic names)
  const arabic = (text.match(/[؀-ۿ]/g)?.length ?? 0) > (text.match(/[A-Za-z]/g)?.length ?? 0)
  const body = parseMarkdown(text)
    .map((b) => {
      if (b.k === "heading") return `<h${b.level + 1}>${parts(b.parts)}</h${b.level + 1}>`
      if (b.k === "rule") return "<hr>"
      if (b.k === "code") return `<pre>${esc(b.text)}</pre>`
      if (b.k === "para") return `<p>${b.lines.map(parts).join("<br>")}</p>`
      if (b.k === "list") {
        const tag = b.ordered ? "ol" : "ul"
        return `<${tag}>${b.items.map((it) => `<li>${parts(it)}</li>`).join("")}</${tag}>`
      }
      const al = (j: number) => `style="text-align:${b.align[j] === "end" ? "end" : b.align[j] === "center" ? "center" : "start"}"`
      return `<table><thead><tr>${b.head.map((c, j) => `<th ${al(j)}>${parts(c)}</th>`).join("")}</tr></thead><tbody>${b.rows
        .map((r) => `<tr>${r.map((c, j) => `<td ${al(j)}>${parts(c)}</td>`).join("")}</tr>`)
        .join("")}</tbody></table>`
    })
    .join("\n")
  return `<!doctype html><html lang="${arabic ? "ar" : "en"}" dir="${arabic ? "rtl" : "ltr"}"><head><meta charset="utf-8">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Noto+Sans+Arabic:wght@400;700&family=Noto+Sans:wght@400;700&display=swap">
<style>
@page { size: A4; margin: 16mm 14mm; }
body { font-family: "Noto Sans", "Noto Sans Arabic", sans-serif; font-size: 11pt; color: #111; line-height: 1.5; }
header { border-bottom: 2px solid #1e3a8a; margin-bottom: 12px; padding-bottom: 6px; }
header .co { font-size: 15pt; font-weight: 700; color: #1e3a8a; }
header .on { font-size: 9pt; color: #555; }
h2 { font-size: 13pt; margin: 14px 0 6px; } h3, h4 { font-size: 11.5pt; margin: 12px 0 4px; }
table { width: 100%; border-collapse: collapse; margin: 6px 0 10px; font-size: 9.5pt; }
th { background: #eef2ff; font-weight: 700; } th, td { border: 1px solid #cbd5e1; padding: 4px 6px; font-variant-numeric: tabular-nums; }
tr { page-break-inside: avoid; } thead { display: table-header-group; }
pre { background: #f3f4f6; padding: 6px; white-space: pre-wrap; } ul, ol { margin: 4px 0; }
</style></head><body>
<header><div class="co">Misr Motors</div><div class="on">${arabic ? SOURCE_LABEL[source].ar : SOURCE_LABEL[source].en} · ${esc(printedOn)}</div></header>
${body}
</body></html>`
}
