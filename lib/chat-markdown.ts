// Turns the chat's answer (Markdown, as AI models write it) into simple blocks the chat screen draws as real
// headings, bold text, lists and tables, instead of showing the raw ** | # signs (owner, 2026-12-04).
// No HTML is ever produced from the text: the screen builds React elements from these blocks, so nothing the
// model writes can run as code.

export type Inline = { t: "text" | "bold" | "italic" | "code"; v: string }
export type Block =
  | { k: "heading"; level: 1 | 2 | 3; parts: Inline[] }
  | { k: "para"; lines: Inline[][] }
  | { k: "list"; ordered: boolean; items: Inline[][] }
  | { k: "table"; head: Inline[][]; rows: Inline[][][]; align: ("start" | "center" | "end")[] }
  | { k: "code"; text: string }
  | { k: "rule" }

/** Bold (**x** or __x__), italic (*x*) and `code`. An unmatched marker stays as plain text. */
export function parseInline(s: string): Inline[] {
  const out: Inline[] = []
  const push = (t: Inline["t"], v: string) => {
    if (!v) return
    const last = out[out.length - 1]
    if (t === "text" && last?.t === "text") last.v += v
    else out.push({ t, v })
  }
  const re = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(__[^_\n]+?__)|(\*[^*\s][^*\n]*?\*)/g
  let at = 0
  for (let m = re.exec(s); m; m = re.exec(s)) {
    push("text", s.slice(at, m.index))
    const x = m[0]
    if (m[1]) push("code", x.slice(1, -1))
    else if (m[2] || m[3]) push("bold", x.slice(2, -2))
    else push("italic", x.slice(1, -1))
    at = m.index + x.length
  }
  push("text", s.slice(at))
  return out
}

const isRow = (l: string) => /^\s*\|.*\|\s*$/.test(l)
const isSep = (l: string) => /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l)
const cells = (l: string) =>
  l
    .trim()
    .replace(/^\|/, "")
    .replace(/\|$/, "")
    .split("|")
    .map((c) => c.trim())
const bullet = /^\s*[-*•]\s+(.*)$/
const numbered = /^\s*\d+[.)]\s+(.*)$/

export function parseMarkdown(text: string): Block[] {
  const lines = String(text ?? "").replace(/\r\n?/g, "\n").split("\n")
  const blocks: Block[] = []
  let i = 0
  while (i < lines.length) {
    const line = lines[i]
    if (!line.trim()) {
      i++
      continue
    }
    if (/^\s*```/.test(line)) {
      const body: string[] = []
      i++
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++])
      i++
      blocks.push({ k: "code", text: body.join("\n") })
      continue
    }
    const h = /^\s*(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line)
    if (h) {
      blocks.push({ k: "heading", level: Math.min(h[1].length, 3) as 1 | 2 | 3, parts: parseInline(h[2]) })
      i++
      continue
    }
    if (/^\s*([-*_])\s*\1\s*\1[\s\-*_]*$/.test(line)) {
      blocks.push({ k: "rule" })
      i++
      continue
    }
    if (isRow(line) && i + 1 < lines.length && isSep(lines[i + 1])) {
      const head = cells(line)
      const align = cells(lines[i + 1]).map((c) => (c.startsWith(":") && c.endsWith(":") ? "center" : c.endsWith(":") ? "end" : "start")) as (
        | "start"
        | "center"
        | "end"
      )[]
      i += 2
      const rows: Inline[][][] = []
      while (i < lines.length && isRow(lines[i])) {
        const r = cells(lines[i++])
        rows.push(head.map((_, j) => parseInline(r[j] ?? "")))
      }
      blocks.push({ k: "table", head: head.map(parseInline), rows, align: head.map((_, j) => align[j] ?? "start") })
      continue
    }
    const b = bullet.exec(line) || numbered.exec(line)
    if (b) {
      const ordered = !bullet.test(line)
      const items: Inline[][] = []
      while (i < lines.length) {
        const m = ordered ? numbered.exec(lines[i]) : bullet.exec(lines[i])
        if (!m) break
        items.push(parseInline(m[1]))
        i++
      }
      blocks.push({ k: "list", ordered, items })
      continue
    }
    const para: Inline[][] = []
    while (
      i < lines.length &&
      lines[i].trim() &&
      !/^\s*(#{1,6}\s|```)/.test(lines[i]) &&
      !bullet.test(lines[i]) &&
      !numbered.test(lines[i]) &&
      !(isRow(lines[i]) && i + 1 < lines.length && isSep(lines[i + 1]))
    )
      para.push(parseInline(lines[i++].trim()))
    blocks.push({ k: "para", lines: para })
  }
  return blocks
}
