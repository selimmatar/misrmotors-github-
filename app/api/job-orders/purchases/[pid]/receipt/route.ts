import { NextResponse } from "next/server"
import { get, put } from "@vercel/blob"
import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { checkUpload } from "@/lib/upload-allowlist"
import { saveReceipt } from "@/lib/job-orders/purchases"
import { badRequest, failResponse, gate, jobActor, notFound, serverError } from "@/lib/job-orders/route-helpers"

// The shop receipt of one purchase record (A2b). POST (form field "file"): a photo or PDF, stored in Blob storage
// (public store, random suffix: the address cannot be guessed; the app shows it only through GET here).
// GET: streams it, like the slip photo.
export const dynamic = "force-dynamic"

// Receipts are photos or PDFs (the shared allow-list also takes Word files; a receipt never is one).
const RECEIPT_TYPES: Record<string, string> = {
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  png: "image/png",
  gif: "image/gif",
  webp: "image/webp",
  heic: "image/heic",
  heif: "image/heif",
  pdf: "application/pdf",
}
const extOf = (name: string) => String(name || "").split(".").pop()?.toLowerCase() || ""
const unsupported = () =>
  NextResponse.json({ error: "Unsupported file type. Allowed: JPG, PNG, GIF, WEBP, HEIC, PDF", errorAr: "نوع الملف غير مدعوم. المسموح: صورة أو PDF." }, { status: 415 })

const pidOf = async (params: Promise<{ pid: string }>) => parsePositiveId((await params).pid)

export async function POST(request: Request, { params }: { params: Promise<{ pid: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const id = await pidOf(params)
  if (id === null) return badRequest("Invalid id.", "رقم غير صحيح.")
  const form = await request.formData().catch(() => null)
  const file = form?.get("file")
  if (!file || typeof file === "string") return badRequest("Choose the receipt file.", "اختر ملف الإيصال.")
  const rejection = checkUpload(file)
  if (rejection) return rejection.status === 415 ? unsupported() : NextResponse.json({ error: rejection.error, errorAr: "الملف كبير جدًا." }, { status: rejection.status })
  const ext = extOf(file.name)
  const contentType = RECEIPT_TYPES[ext]
  if (!contentType) return unsupported()

  const { data: row, error } = await db.from("job_order_purchases").select("id, pur_number, state").eq("id", id).maybeSingle()
  if (error) return serverError()
  if (!row) return notFound("Purchase not found.", "سجل المشتريات غير موجود.")
  if (row.state === "corrected")
    return NextResponse.json({ error: "This purchase was corrected: add the receipt to the new record.", errorAr: "تم تصحيح هذا السجل: أضف الإيصال إلى السجل الجديد." }, { status: 409 })

  let pathname: string
  try {
    const bytes = new Uint8Array(await file.arrayBuffer())
    const blob = await put(`job-orders/receipts/${row.pur_number}-${Date.now()}.${ext}`, bytes as any, { access: "public", addRandomSuffix: true, contentType })
    pathname = blob.pathname
  } catch (e) {
    console.error("job purchase receipt upload", e)
    return NextResponse.json({ error: "Could not upload. Try again.", errorAr: "تعذر رفع الملف. حاول مرة أخرى." }, { status: 500 })
  }
  const saved = await saveReceipt(db, jobActor(request), id, pathname)
  if (!saved.ok) return failResponse(saved)
  return NextResponse.json({ ok: true })
}

export async function GET(request: Request, { params }: { params: Promise<{ pid: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const id = await pidOf(params)
  if (id === null) return new Response("Bad request", { status: 400 })
  const { data: row } = await db.from("job_order_purchases").select("receipt_path").eq("id", id).maybeSingle()
  if (!row?.receipt_path) return new Response("Not found", { status: 404 })
  const file = await get(row.receipt_path, { access: "public" })
  if (!file || file.statusCode !== 200 || !file.stream) return new Response("Not found", { status: 404 })
  return new Response(file.stream, {
    headers: {
      "Content-Type": RECEIPT_TYPES[extOf(row.receipt_path)] || "application/octet-stream",
      "Cache-Control": "private, max-age=600",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
