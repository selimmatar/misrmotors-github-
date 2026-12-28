// A signed delivery permit sent through the CEO or accountant chat (owner "go", 2026-12-20): the person attaches the
// photo of the signed permit and names it ("this is 3564"). The assistant reads the number on the photo and shows a
// card; Confirm does what the shipping screen does (components/modules/shipping-module.tsx): the photo becomes the
// permit's signed copy, the permit is marked signed (the stock goes out), and lines marked "not received" become a
// return. Only a permit that is out for delivery can be marked signed, as on the shipping screen
// (lib/dp-transitions.ts). The history shows who sent it from which chat.
// The card and the tool are here; the Confirm is in lib/ai/signed-permit-confirm.ts (it calls the permit routes).
import { loadSignedLines } from "../dp-not-received"
import { isAllowedDpTransition } from "../dp-transitions"

type Db = any

export interface SignedPermitProposal {
  kind: "permit_signed"
  title: string
  permitId: number
  number: string
  customer: string
  /** the lines the photo marks as not received (none = everything was received) */
  notReceived: { itemId: number; name: string; quantity: number }[]
  /** the photo the person attached in the chat (set by lib/ai/chat-engine.ts) */
  fileUrl?: string
}

/** "3564", "DP-3564", "dp 3564" → "3564": the digits a person or a photo gives for a permit number. */
const digits = (v: unknown) => String(v ?? "").replace(/\D+/g, "").replace(/^0+(?=\d)/, "")
const sameName = (a: unknown, b: unknown) => String(a ?? "").trim().replace(/\s+/g, " ").toLowerCase() === String(b ?? "").trim().replace(/\s+/g, " ").toLowerCase()

export const SIGNED_PERMIT_TOOL = {
  description:
    "Propose sending the signed copy of a delivery permit, from the photo the user attached in this chat (as the shipping screen does: the photo is saved as the signed copy, the permit is marked signed and its stock goes out; lines marked not received become a return). Use it only when the user attached a photo of a signed permit. number = the permit the user names; number_on_photo = the permit number you read on the photo (never guess it: if you cannot read it, ask). not_received = only the lines the photo marks as not received (لم يُستلم), with the quantity not received. Shown to the user to confirm.",
  parameters: {
    type: "object",
    properties: {
      number: { type: "string" },
      number_on_photo: { type: "string" },
      not_received: { type: "array", items: { type: "object", properties: { name: { type: "string" }, quantity: { type: "number" } }, required: ["name", "quantity"] } },
    },
    required: ["number", "number_on_photo"],
  },
}

export async function proposeSignedPermit(db: Db, args: any): Promise<SignedPermitProposal | { error: string }> {
  const asked = digits(args?.number)
  const onPhoto = digits(args?.number_on_photo)
  if (!asked) return { error: "Which delivery permit is it? Give its number." }
  if (!onPhoto) return { error: "Read the permit number on the photo first; if it cannot be read, ask the user for a clearer photo." }
  if (asked !== onPhoto) return { error: `The photo shows permit ${args?.number_on_photo}, not ${args?.number}. Ask the user which one it is.` }
  const { data: rows, error } = await db.from("delivery_permits").select("permit_id, permit_no, status, customer_id")
  if (error) throw new Error(`load delivery permits: ${error.message}`)
  const hits = ((rows || []) as any[]).filter((r) => digits(r.permit_no) === asked)
  if (hits.length === 0) return { error: `No delivery permit ${args?.number} was found.` }
  if (hits.length > 1) return { error: `More than one delivery permit matches ${args?.number}: ${hits.map((h) => h.permit_no).join(", ")}. Ask which one.` }
  const p = hits[0]
  if (!isAllowedDpTransition(String(p.status), "MARK_SUBMITTED_SIGNED")) {
    return { error: `${p.permit_no} is "${p.status}". Only a permit that is out for delivery (OUT_FOR_DELIVERY) can be marked signed; mark it out for delivery on the shipping screen first.` }
  }
  const loaded = await loadSignedLines(db, Number(p.permit_id))
  const lines = loaded?.lines || []
  const notReceived: SignedPermitProposal["notReceived"] = []
  for (const nr of Array.isArray(args?.not_received) ? args.not_received : []) {
    const line = lines.find((l) => sameName(l.name, nr?.name))
    if (!line) return { error: `"${nr?.name}" is not a line of ${p.permit_no}. Its lines: ${lines.map((l) => l.name).join(", ")}.` }
    const qty = Number(nr?.quantity)
    if (!Number.isInteger(qty) || qty <= 0) return { error: `Give a whole quantity above 0 for "${line.name}" not received.` }
    if (qty > line.returnable) return { error: `"${line.name}": ${qty} not received, but the permit has ${line.returnable} of it.` }
    if (notReceived.some((x) => x.itemId === line.itemId)) return { error: `"${line.name}" is listed twice.` }
    notReceived.push({ itemId: line.itemId, name: line.name, quantity: qty })
  }
  const { data: customer } = p.customer_id ? await db.from("customers").select("customer_name").eq("customer_id", p.customer_id).maybeSingle() : { data: null }
  const name = String(customer?.customer_name || "")
  return {
    kind: "permit_signed",
    title: `Send the signed copy of ${p.permit_no}${name ? ` (${name})` : ""}`,
    permitId: Number(p.permit_id),
    number: String(p.permit_no),
    customer: name,
    notReceived,
  }
}
