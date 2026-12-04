// The chat model only sees text. Without this it never learns that the person pressed Confirm on a card,
// so it "corrected" itself and re-proposed a quotation that was already saved and e-mailed (owner, 2026-12-04).
// Each card the assistant showed is added to that answer's text, with what happened to it, when the history
// is sent back. These lines are not shown on screen.
import type { Proposal } from "./ceo-tools"

export type CardOutcome = { state: "confirmed" | "failed" | "cancelled"; message: string }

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
