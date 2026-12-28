// Confirm of a "permit_signed" card from the CEO or accountant chat (the card: lib/ai/signed-permit.ts).
import { NextResponse } from "next/server"
import * as permitsRoute from "@/app/api/delivery-permits/route"
import * as notReceivedRoute from "@/app/api/delivery-permits/not-received/route"
import { isReceiptUrl } from "@/lib/ai/attachments"
import { answer, markFromChat, refuse, sameDoc, sameUser, sameUserPut } from "@/lib/ai/confirm-helpers"
import { SIGNED_FILE } from "@/lib/dp-signed-choice"
import { isAllowedDpTransition } from "@/lib/dp-transitions"

type Db = any

/**
 * Confirm of a "permit_signed" card, with the person's own login: the photo is saved as the signed copy, the permit is
 * marked signed through the same route the shipping screen uses, then the "not received" lines become a return.
 * `may` checks a route against the person's roles (the confirm route's own rule check).
 */
export async function confirmSignedPermit(
  request: Request,
  db: Db,
  p: any,
  may: (path: string, method: string) => boolean,
  opts: { userId: number | null; note: string; source: string },
) {
  const permit = await sameDoc(db, "delivery_permits", "permit_id", "permit_no", p?.permitId, p?.number)
  if (!permit || !isAllowedDpTransition(String(permit.status), "MARK_SUBMITTED_SIGNED")) return refuse("This permit has changed. Ask again.", 409)
  if (!isReceiptUrl(p?.fileUrl)) return refuse("Attach the photo of the signed permit first")
  if (!may("/api/delivery-permits", "PUT")) return refuse("You do not have access to this", 403)
  const notReceived: any[] = Array.isArray(p?.notReceived) ? p.notReceived : []
  if (notReceived.length > 50 || notReceived.some((l) => !Number.isInteger(Number(l?.itemId)) || !Number.isInteger(Number(l?.quantity)) || Number(l?.quantity) <= 0)) {
    return refuse("This card is not valid")
  }
  if (notReceived.length && !may("/api/delivery-permits/not-received", "POST")) return refuse("You do not have access to this", 403)
  const permitId = Number(permit.permit_id)

  // 1. the photo becomes the permit's signed copy (as /api/delivery-permits/upload saves it)
  const name = decodeURIComponent(String(p.fileUrl).split("/").pop() || "signed-permit").slice(0, 120)
  const { data: file, error: fileError } = await db
    .from("delivery_permit_files")
    .insert({ permit_id: permitId, file_type: SIGNED_FILE, file_url: p.fileUrl, file_name: name, uploaded_by: opts.userId, notes: opts.note })
    .select()
    .single()
  if (fileError || !file) return refuse("Could not save the photo. Nothing was changed.", 500)
  await db.from("workflow_events").insert({
    entity_type: "DELIVERY_PERMIT",
    entity_id: permitId,
    event_type: "FILE_UPLOADED",
    new_value: p.fileUrl,
    performed_by: opts.userId,
    notes: `Signed permit uploaded from the chat: ${name}`,
  })

  // 2. marked signed, the same call as the shipping screen (the stock goes out here)
  const r = await answer(
    await permitsRoute.PUT(sameUserPut(request, "/api/delivery-permits", { permitId, action: "MARK_SUBMITTED_SIGNED", signedFileIds: [String(file.file_id)] }) as any),
  )
  if (!r.ok) return refuse(r.body?.error || "Could not mark the permit signed", r.status)
  await markFromChat(db, "DELIVERY_PERMIT", permitId, opts.userId, opts.note, opts.source)

  // 3. the lines marked not received become one return (the shipping screen's "not received" step)
  if (notReceived.length) {
    const key = `chat-signed-${permitId}-${file.file_id}`
    const lines = notReceived.map((l) => ({ itemId: Number(l.itemId), notReceived: true, quantity: Number(l.quantity) }))
    const nr = await answer(await notReceivedRoute.POST(sameUser(request, "/api/delivery-permits/not-received", { permitId, idempotencyKey: key, lines }) as any))
    if (!nr.ok) {
      return NextResponse.json({
        ok: true,
        message: `${permit.permit_no} is marked signed, but the lines not received were not recorded (${nr.body?.error || "error"}). Record them with "Return items" on the permit.`,
      })
    }
    return NextResponse.json({ ok: true, message: `${permit.permit_no} is marked signed; ${notReceived.length} line(s) not received went to the warehouse as a return` })
  }
  return NextResponse.json({ ok: true, message: `${permit.permit_no} is marked signed` })
}
