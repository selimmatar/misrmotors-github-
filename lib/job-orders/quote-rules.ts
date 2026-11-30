// Job orders A2a: when the order page offers the pricing form. Pure, so the browser panel can use it.
import type { QuoteStatus } from "./types"

const EDITABLE: string[] = ["draft", "other_price"]
const FINAL: string[] = ["approved", "refused"]

/**
 * A job can be priced when the last visit needs parts and the job is still open, and either it has no quote yet, its
 * quote is still being priced (draft / other price), or its quote is final and a later visit sent it back to
 * "waiting for parts" (a new quote for the new parts).
 */
export function canPriceJob(jobStatus: string, quoteStatus: QuoteStatus | string | null, neededParts: number): boolean {
  if (neededParts <= 0 || jobStatus === "closed" || jobStatus === "cancelled") return false
  if (quoteStatus === null) return true
  if (EDITABLE.includes(quoteStatus)) return true
  return FINAL.includes(quoteStatus) && jobStatus === "waiting_parts"
}
