import { NextResponse, after } from "next/server"
import { put } from "@vercel/blob"
import { createAdminClient } from "@/lib/supabase/admin"
import {
  DAILY_PHOTO_LIMIT,
  MAX_PHOTO_BYTES,
  PHOTO_TYPES,
  hashSecret,
  isSecretShape,
  photoExtension,
  readDraftPhoto,
} from "@/lib/maintenance-photos"
import { attachPhotoToReservation, loadSharedStart, workerHoldsNumber } from "@/lib/shared-invoice-numbers"
import { nextMinvNumber } from "@/lib/maintenance-booklets"
import { cleanMinvNumber, invoiceYear2, parseMinvNumber } from "@/lib/invoice-codes"
import { KIND_REFUSAL, loadUploadLink } from "@/lib/upload-link-kind"
import { isJobOrdersLive } from "@/lib/job-orders/access"
import { receiveSlipPhoto } from "@/lib/job-orders/actions"
import { readSlipDraft } from "@/lib/job-orders/slip-read"

// The maintenance worker's photo upload (spec 2026-11-19, Part 2). Public (no login): the secret in the path is the
// key, and it can only add a photo draft. lib/auth/permissions.ts PUBLIC_PREFIXES lets it through the middleware.
export const dynamic = "force-dynamic"
export const maxDuration = 120

const refuse = (status: number, code: string) => NextResponse.json({ error: code }, { status })
const refuseKind = (message: string) => NextResponse.json({ error: "wrong_kind", message }, { status: 403 })

/** The MINV number the page showed, kept only when it is of this year and not on an invoice or another photo. */
async function usableShownNumber(db: any, raw: unknown): Promise<string | null> {
  const number = cleanMinvNumber(typeof raw === "string" ? raw : "")
  if (parseMinvNumber(number)?.year2 !== invoiceYear2()) return null
  const [onInvoice, onPhoto] = await Promise.all([
    db.from("accounts_receivable").select("invoice_id").eq("invoice_number", number).limit(1),
    db.from("maintenance_photo_drafts").select("id").eq("invoice_number", number).neq("status", "rejected").limit(1),
  ])
  if (onInvoice.error || onPhoto.error || onInvoice.data?.length || onPhoto.data?.length) return null
  return number
}

export async function POST(request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const { secret } = await params
  if (!isSecretShape(secret)) return refuse(404, "inactive")

  const db = createAdminClient()
  let loaded
  try {
    loaded = await loadUploadLink(db, hashSecret(secret))
  } catch (error: any) {
    console.error("[worker-upload] link lookup:", error?.message || error)
    return refuse(500, "failed")
  }
  const link = loaded?.link
  if (!loaded || !link || !link.active) return refuse(404, "inactive")

  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString()
  const { count } = await db
    .from("maintenance_photo_drafts")
    .select("id", { count: "exact", head: true })
    .eq("link_id", link.id)
    .gte("created_at", since)
  // The daily limit counts invoice photos and job slips together. A failed slip count never blocks an invoice.
  const { count: slipCount } = await db
    .from("job_order_slip_drafts")
    .select("id", { count: "exact", head: true })
    .eq("link_id", link.id)
    .gte("created_at", since)
  if ((count ?? 0) + (slipCount ?? 0) >= DAILY_PHOTO_LIMIT) return refuse(429, "limit")

  const form = await request.formData().catch(() => null)
  const photo = form?.get("photo")
  if (!(photo instanceof File) || photo.size === 0) return refuse(400, "no_photo")
  if (!PHOTO_TYPES.includes(photo.type)) return refuse(415, "not_photo")
  if (photo.size > MAX_PHOTO_BYTES) return refuse(413, "too_big")

  // The link's kind (2026-12-01): a manager link sends invoices only, a worker link job slips only.
  const wantsSlip = form?.get("kind") === "job-slip"
  if (wantsSlip && loaded.kind === "invoices") return refuseKind(KIND_REFUSAL.invoices)
  if (!wantsSlip && loaded.kind === "slips") return refuseKind(KIND_REFUSAL.slips)

  // Job slip (phase A1): its own draft table, no invoice number, and only while the owner has switched it on.
  if (wantsSlip) {
    if (!(await isJobOrdersLive(db))) return refuse(404, "inactive")
    try {
      const bytes = Buffer.from(await photo.arrayBuffer())
      const blob = await put(`job-slips/${link.id}/${Date.now()}.${photoExtension(photo.type)}`, bytes, {
        access: "public",
        addRandomSuffix: true,
        contentType: photo.type,
      })
      const saved = await receiveSlipPhoto(db, { id: link.id }, { path: blob.pathname, type: photo.type })
      if (!saved.ok) throw new Error("slip draft not saved")
      await db.from("maintenance_upload_links").update({ last_used_at: new Date().toISOString() }).eq("id", link.id)
      const base64 = bytes.toString("base64")
      after(() => readSlipDraft(db, saved.draftId, base64, photo.type))
      return NextResponse.json({ ok: true })
    } catch (error: any) {
      console.error("[worker-upload] job slip failed:", error?.message || error)
      return refuse(500, "failed")
    }
  }

  // With the shared numbering on, every photo belongs to the number the worker reserved before writing the page.
  const shared = await loadSharedStart(db).catch(() => null)
  if (shared && !(await workerHoldsNumber(db, link.id))) return refuse(409, "no_number")

  try {
    const bytes = Buffer.from(await photo.arrayBuffer())
    const blob = await put(`maintenance-photos/${link.id}/${Date.now()}.${photoExtension(photo.type)}`, bytes, {
      // The project's Blob store is public; the random suffix keeps the address unguessable, and the app only
      // shows the photo through the logged-in /api/maintenance/photo-drafts/[id]/photo route.
      access: "public",
      addRandomSuffix: true,
      contentType: photo.type,
    })
    const { data: draft, error } = await db
      .from("maintenance_photo_drafts")
      .insert({ link_id: link.id, photo_path: blob.pathname, photo_type: photo.type })
      .select("id")
      .single()
    if (error || !draft) throw new Error(error?.message || "draft not saved")
    let number: number | null = null
    let nextNumber: string | null = null
    if (shared) {
      number = await attachPhotoToReservation(db, link.id, draft.id)
      if (number) await db.from("maintenance_photo_drafts").update({ invoice_number: String(number) }).eq("id", draft.id)
    } else {
      // Old MINV numbering (2026-11-22): the photo keeps the number the page told him to write, so the counter counts
      // it as pending (a freed number is not offered twice) and frees it again if the photo is rejected.
      const shown = await usableShownNumber(db, form?.get("number"))
      if (shown) await db.from("maintenance_photo_drafts").update({ invoice_number: shown }).eq("id", draft.id)
      nextNumber = await nextMinvNumber(db).catch(() => null)
    }
    await db.from("maintenance_upload_links").update({ last_used_at: new Date().toISOString() }).eq("id", link.id)

    // The worker gets "Received" at once; the reading continues after the answer is sent.
    const base64 = bytes.toString("base64")
    after(() => readDraftPhoto(db, draft.id, base64, photo.type))
    return NextResponse.json({ ok: true, number, nextNumber })
  } catch (error: any) {
    console.error("[worker-upload] failed:", error?.message || error)
    return refuse(500, "failed")
  }
}
