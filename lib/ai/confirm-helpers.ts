// Helpers shared by the chats' Confirm routes (moved out of app/api/ai/ceo-chat/confirm/route.ts, no change in behaviour).
import { NextResponse } from "next/server"

export const refuse = (error: string, status = 400) => NextResponse.json({ ok: false, error }, { status })
export const pos = (v: unknown) => Number.isInteger(Number(v)) && Number(v) > 0

/** The same request the screen would send, with the person's login (cookie and identity headers) passed on. */
export function sameUser(request: Request, path: string, body: unknown): Request {
  const headers = new Headers({ "content-type": "application/json" })
  for (const [k, v] of request.headers) if (k === "cookie" || k.startsWith("x-mm-")) headers.set(k, v)
  return new Request(new URL(path, request.url), { method: "POST", headers, body: JSON.stringify(body) })
}
export function sameUserPut(request: Request, path: string, body: unknown): Request {
  const r = sameUser(request, path, body)
  return new Request(r.url, { method: "PUT", headers: r.headers, body: JSON.stringify(body) })
}
export async function answer(res: Response) {
  const body = await res.json().catch(() => ({}))
  return { ok: res.ok, status: res.status, body }
}
/** The card's document, reloaded by id: it must still carry the number the person saw on the card. */
export async function sameDoc(db: any, table: string, idCol: string, numberCol: string, id: unknown, number: unknown) {
  if (!pos(id) || typeof number !== "string") return null
  const { data, error } = await db.from(table).select("*").eq(idCol, Number(id)).maybeSingle()
  if (error || !data || String(data[numberCol]) !== number) return null
  return data
}
/** A receipt the card uploaded through /api/upload (Vercel Blob); nothing else is accepted as a receipt. */
export const isReceiptUrl = (v: unknown) => typeof v === "string" && v.length <= 1000 && /^https:\/\/[a-z0-9-]+\.public\.blob\.vercel-storage\.com\/[^\s?#]+$/i.test(v)
export const sameMoney = (a: unknown, b: unknown) => Math.abs((Number(a) || 0) - (Number(b) || 0)) < 0.005
export const CARD_KEY = /^chat-[a-z0-9-]{6,60}$/
// the payment is dated the day Confirm is pressed (Cairo), not the day the card was made
export const cairoToday = () => new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
export const PARTLY_SAVED = (doc: string) => `Part of this was saved on ${doc} but not all of it. It will not be repeated: check ${doc} on its screen and tell the administrator.`

export async function markFromChat(db: any, entity: string, id: number, userId: number | null, note = "Created from the CEO chat", source = "ceo-chat") {
  const { error } = await db
    .from("workflow_events")
    .insert({ entity_type: entity, entity_id: id, event_type: "NOTE", notes: note, performed_by: userId, metadata: { source } })
  if (error) console.error("CEO chat confirm: could not add the note", error)
}
