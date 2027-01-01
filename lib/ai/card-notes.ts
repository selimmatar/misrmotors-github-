// The chat model only sees text. Without this it never learns that the person pressed Confirm on a card,
// so it "corrected" itself and re-proposed a quotation that was already saved and e-mailed (owner, 2026-12-04).
// Each card the assistant showed is added to that answer's text, with what happened to it, when the history
// is sent back. These lines are not shown on screen.
import type { Proposal } from "./ceo-tools"

export type CardOutcome = { state: "confirmed" | "failed" | "cancelled"; message: string; needsPo?: NeedsPo }
/** A sales order the chat just made has items on no purchase order: the chat asks about the PO at once (owner, 2027-01-02). */
export type NeedsPo = { soNumber: string; items: string[] }

/** The chat's own next line after such a card, in the chat's language (no AI call; the user's answer goes to the model). */
export function askForPo(n: NeedsPo, lang: "ar" | "en"): string {
  const list = n.items.join(lang === "ar" ? "، " : ", ")
  return lang === "ar"
    ? `أمر البيع ${n.soNumber} يحتاج أمر شراء لـ: ${list}. من أي مورد، وبأي تكلفة؟ وكيف سندفع (نقدًا، تحويل بنكي، شيك…) ومتى؟ سأجهّز أمر الشراء لتؤكده.`
    : `${n.soNumber} needs a purchase order for: ${list}. Which supplier, and at what cost? And how will we pay (cash, bank transfer, cheque…) and by when? I'll prepare the PO for you to confirm.`
}

export function withCardNotes(content: string, proposals: Proposal[] | undefined, outcomes: (CardOutcome | undefined)[] | undefined): string {
  if (!proposals?.length) return content
  const notes = proposals.map((p, i) => {
    const o = outcomes?.[i]
    const what = !o
      ? "shown, NOT confirmed yet (nothing saved)"
      : o.state === "confirmed"
        ? `CONFIRMED by the user and done: ${o.message}`
        : o.state === "cancelled"
          ? "cancelled by the user (nothing saved)"
          : `the user pressed Confirm but it FAILED: ${o.message}`
    return `[Card: ${p.title} | ${what}]`
  })
  return [stripCardLines(content), ...notes].filter(Boolean).join("\n")
}

/** The model may copy a "[Card: …]" line into its own answer; such lines are never shown or printed. */
export const stripCardLines = (text: string) => text.replace(/^[ \t]*\[Card:[^\n]*\]?[ \t]*$\n?/gm, "").trimEnd()
