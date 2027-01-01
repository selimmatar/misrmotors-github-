// The model loop shared by the AI chats (moved out of app/api/ai/ceo-chat/route.ts, no change in behaviour):
// Claude answers; when Claude cannot, the backup (Grok / Groq) answers. The caller builds the system prompt and the
// tools; this runs the loop and returns the streamed-text body: lines `0:"<text>"`, `p:{proposal}` per card, `0:`.
import { askBackup, askClaude, backup, claudeKey, failureWhy, isTimeout, NOT_SETUP_MESSAGE, type Backup } from "@/lib/ai-providers"
import { claudeBlocks, FILES_SHOWN_IN_LAST, filesNote, parseFiles, type ChatFile } from "@/lib/ai/attachments"

const MAX_STEPS = 6
const MAX_RESULT_CHARS = 24_000

/** files: photos / PDFs the person attached (links to our Blob store), only on the person's messages */
export type Msg = { role: "user" | "assistant"; text: string; files?: ChatFile[] }
export type ChatTools = { claude: any[]; backup: any[]; run(name: string, args: unknown): Promise<{ result: unknown; proposal?: any }> }
/** receipt: the newest file the person attached, offered as the receipt on a payment card made in this reply */
type Ctx = { tools: ChatTools; system: string; deadline: number; receipt?: ChatFile }

export const json = (body: unknown, status: number) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } })

/** A service that did not answer; `status` is the HTTP status it gave (0 = timeout / unreachable). */
class ServiceFailed extends Error {
  constructor(public why: string, public status: number) {
    super(why)
  }
}

/** The 503 to send when no AI key is set up at all, or null when at least one is. */
export function notSetUp(): Response | null {
  return !claudeKey() && !backup() ? json({ error: NOT_SETUP_MESSAGE }, 503) : null
}

/** The person's conversation: the last 20 messages, starting with the person. null = the last message is not from the person. */
export function parseHistory(messages: unknown): Msg[] | null {
  const history: Msg[] = (Array.isArray(messages) ? messages : [])
    .map((m): Msg => {
      const role = m?.role === "user" ? "user" : "assistant"
      const files = role === "user" ? parseFiles(m?.attachments) : []
      const text = String(m?.content ?? "").trim() || (files.length ? "(see the attached file)" : "")
      return files.length ? { role, text, files } : { role, text }
    })
    .filter((m) => m.text)
    // two answers in a row (a card, then the chat's own follow-up question) go to the model as one turn
    .reduce((out: Msg[], m) => {
      const last = out[out.length - 1]
      if (!last || last.role !== m.role) return [...out, m]
      const files = [...(last.files || []), ...(m.files || [])]
      out[out.length - 1] = files.length ? { role: m.role, text: `${last.text}\n\n${m.text}`, files } : { role: m.role, text: `${last.text}\n\n${m.text}` }
      return out
    }, [])
    .slice(-20)
  // Claude needs the conversation to start with the person, not the assistant.
  while (history.length && history[0].role !== "user") history.shift()
  if (!history.length || history[history.length - 1].role !== "user") return null
  return history
}

/** The newest file in the conversation, or undefined. */
export function newestFile(history: Msg[]): ChatFile | undefined {
  for (let i = history.length - 1; i >= 0; i--) {
    const f = history[i].files
    if (f?.length) return f[f.length - 1]
  }
  return undefined
}

/** The text a model that cannot see the file gets: the message plus a note naming the files. */
const asText = (m: Msg) => (m.files?.length ? `${m.text}\n${filesNote(m.files)}` : m.text)

async function callTool(c: Ctx, name: string, args: unknown, proposals: any[]) {
  const { result, proposal } = await c.tools.run(name, args ?? {})
  if (proposal) {
    // a money card made after the person attached a file: that file is offered as the receipt (they can change it)
    if (c.receipt && (proposal.kind === "payment" || proposal.kind === "supplier_bills")) proposal.receiptUrl = c.receipt.url
    proposals.push(proposal)
  }
  let text = JSON.stringify(result ?? null)
  if (text.length > MAX_RESULT_CHARS) text = JSON.stringify({ note: "result shortened", data: text.slice(0, MAX_RESULT_CHARS) })
  return text
}

const left = (c: Ctx) => c.deadline - Date.now()

async function withClaude(c: Ctx, history: Msg[], timeoutMs: number) {
  const firstShown = history.length - FILES_SHOWN_IN_LAST
  const messages: any[] = history.map((m, i) => ({ role: m.role, content: m.files?.length ? (i >= firstShown ? claudeBlocks(m.text, m.files) : asText(m)) : m.text }))
  const proposals: any[] = []
  const until = Date.now() + timeoutMs
  for (let step = 0; step < MAX_STEPS; step++) {
    let response: Response
    try {
      response = await askClaude({ system: c.system, messages, tools: c.tools.claude }, until - Date.now())
    } catch (error) {
      throw new ServiceFailed(isTimeout(error) ? "claude timeout" : "claude unreachable", 0)
    }
    if (!response.ok) throw new ServiceFailed(await failureWhy("claude", response), response.status)
    const data = await response.json()
    const blocks: any[] = Array.isArray(data?.content) ? data.content : []
    const calls = blocks.filter((b) => b?.type === "tool_use")
    const text = blocks.filter((b) => b?.type === "text").map((b) => b.text || "").join("").trim()
    if (calls.length === 0 || data?.stop_reason !== "tool_use") return { answer: text, proposals }
    messages.push({ role: "assistant", content: blocks })
    const results = []
    for (const call of calls.slice(0, 5)) {
      results.push({ type: "tool_result", tool_use_id: call.id, content: await callTool(c, call.name, call.input, proposals) })
    }
    messages.push({ role: "user", content: results })
  }
  return { answer: "", proposals }
}

async function withBackup(c: Ctx, b: Backup, history: Msg[]) {
  const messages: any[] = [{ role: "system", content: c.system }, ...history.map((m) => ({ role: m.role, content: asText(m) }))]
  const proposals: any[] = []
  for (let step = 0; step < MAX_STEPS; step++) {
    let response: Response
    try {
      response = await askBackup(b, { messages, tools: c.tools.backup, temperature: 0.3, max_tokens: 4096 }, left(c))
    } catch (error) {
      throw new ServiceFailed(isTimeout(error) ? `${b.name} timeout` : `${b.name} unreachable`, 0)
    }
    if (!response.ok) throw new ServiceFailed(await failureWhy(b.name, response), response.status)
    const message = (await response.json())?.choices?.[0]?.message || {}
    const calls: any[] = Array.isArray(message.tool_calls) ? message.tool_calls : []
    const text = String(message.content || "").replace(/<think>[\s\S]*?<\/think>/g, "").trim()
    if (calls.length === 0) return { answer: text, proposals }
    messages.push({ role: "assistant", content: message.content ?? "", tool_calls: calls })
    for (const call of calls.slice(0, 5)) {
      let args: unknown = {}
      try {
        args = JSON.parse(call?.function?.arguments || "{}")
      } catch {}
      messages.push({ role: "tool", tool_call_id: call.id, content: await callTool(c, call?.function?.name, args, proposals) })
    }
  }
  return { answer: "", proposals }
}

function failedResponse(error: ServiceFailed) {
  if (error.status === 429) return json({ error: "Rate limit exceeded. Please wait a moment and try again." }, 429)
  if (error.status === 401 || error.status === 403) return json({ error: "The AI key was refused. Please check CLAUDE_API_KEY / grokAPI in Vercel." }, 503)
  return json({ error: "The AI service is temporarily unavailable. Please try again in a few minutes." }, 503)
}

/** Claude first, then the backup; `label` only names the chat in log lines. The 55 s deadline starts when this is called. */
export async function runChat(opts: { system: string; tools: ChatTools; history: Msg[]; label: string }): Promise<Response> {
  const { label, history } = opts
  try {
    const b = backup()
    const c: Ctx = { tools: opts.tools, system: opts.system, deadline: Date.now() + 55_000, receipt: newestFile(history.slice(-FILES_SHOWN_IN_LAST)) }

    let out: { answer: string; proposals: any[] } | null = null
    let lastFailure: ServiceFailed | null = null
    if (claudeKey()) {
      try {
        out = await withClaude(c, history, b ? Math.round(left(c) * 0.6) : left(c))
      } catch (error) {
        if (!(error instanceof ServiceFailed)) throw error
        lastFailure = error
        console.error(`${label}: Claude did not answer -`, error.why, b ? "- trying the backup" : "")
      }
    }
    if (!out && b) {
      try {
        out = await withBackup(c, b, history)
      } catch (error) {
        if (!(error instanceof ServiceFailed)) throw error
        console.error(`${label}: backup did not answer -`, error.why)
        lastFailure = error
      }
    }
    if (!out) return failedResponse(lastFailure ?? new ServiceFailed("no answer", 503))

    let answer = out.answer
    if (!answer && out.proposals.length) answer = "Please check the card below and press Confirm to save it."
    if (!answer) answer = "I could not finish that. Please ask in a simpler way or try again."
    const body = [`0:${JSON.stringify(answer)}`, ...out.proposals.map((p) => `p:${JSON.stringify(p)}`), "0:"].join("\n") + "\n"
    return new Response(body, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-cache" } })
  } catch (error) {
    console.error(`${label} error:`, error)
    return json({ error: "AI service error. Please try again." }, 503)
  }
}
