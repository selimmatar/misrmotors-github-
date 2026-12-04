// The CEO chat draws Markdown as real bold text, lists and tables (owner, 2026-12-04: "it gives * instead of bold").
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { parseInline, parseMarkdown } from "../chat-markdown"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")

test("inline: bold, italic and code; an unmatched star stays as text", () => {
  assert.deepEqual(parseInline("الإجمالي **12,500.00** جنيه"), [
    { t: "text", v: "الإجمالي " },
    { t: "bold", v: "12,500.00" },
    { t: "text", v: " جنيه" },
  ])
  assert.deepEqual(parseInline("*مهم* و `PO-1`"), [
    { t: "italic", v: "مهم" },
    { t: "text", v: " و " },
    { t: "code", v: "PO-1" },
  ])
  assert.deepEqual(parseInline("5 * 3 = 15"), [{ t: "text", v: "5 * 3 = 15" }])
})

test("blocks: heading, bullets, numbers, table with alignment, paragraph", () => {
  const b = parseMarkdown("### الملخص\n- أول\n- **تاني**\n\n1. واحد\n2. اتنين\n\n| الأمر | المبلغ |\n|---|---:|\n| SO-1 | **100** |\n| SO-2 | 50 |\nسطر عادي\nسطر تاني")
  assert.deepEqual(b.map((x) => x.k), ["heading", "list", "list", "table", "para"])
  assert.equal((b[1] as any).ordered, false)
  assert.equal((b[2] as any).items.length, 2)
  const t: any = b[3]
  assert.deepEqual(t.align, ["start", "end"])
  assert.equal(t.rows.length, 2)
  assert.deepEqual(t.rows[0][1], [{ t: "bold", v: "100" }])
  assert.equal((b[4] as any).lines.length, 2)
})

test("a table row with missing cells is filled; a pipe line with no separator is a paragraph", () => {
  const t: any = parseMarkdown("|a|b|c|\n|1|2|3|")[0]
  assert.equal(t.k, "para") // no separator row: not a table
  const u: any = parseMarkdown("|a|b|c|\n|-|-|-|\n|1|2|")[0]
  assert.equal(u.k, "table")
  assert.deepEqual(u.rows[0][2], [])
})

test("code fences and rules; empty input", () => {
  const b = parseMarkdown("```\nx = 1\n```\n---")
  assert.deepEqual(b, [{ k: "code", text: "x = 1" }, { k: "rule" }])
  assert.deepEqual(parseMarkdown(""), [])
})

test("the chat screen draws answers with ChatText (no raw HTML) and the prompt asks for Markdown tables", () => {
  const ui = fs.readFileSync(path.join(REPO, "components/modules/ceo-chat-assistant.tsx"), "utf8")
  assert.ok(ui.includes("<ChatText text={stripCardLines(message.content)} />"))
  const view = fs.readFileSync(path.join(REPO, "components/ceo-chat/chat-text.tsx"), "utf8")
  assert.ok(!view.includes("dangerouslySetInnerHTML"))
  const route = fs.readFileSync(path.join(REPO, "app/api/ai/ceo-chat/route.ts"), "utf8")
  assert.ok(route.includes("Markdown table"))
})
