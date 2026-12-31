import { createAdminClient } from "@/lib/supabase/admin"
import { NextResponse } from "next/server"
import { actorUserId } from "@/lib/auth/actor"
import { knownUserId } from "@/lib/po-history"
import { parsePositiveId } from "@/lib/parse-id"
import { readEtaSettings } from "@/lib/eta/store"
import { etaEnvironment } from "@/lib/eta/send"
import { orderPackView, sendOrderPack } from "@/lib/email/order-pack"

export const dynamic = "force-dynamic"
// several PDFs and the portal's e-invoices (one every 5 s) in one send
export const maxDuration = 120

// "Send everything" of a sales order (lib/email/order-pack.ts): the order, its invoices, their e-invoices and the
// signed delivery permits in one e-mail. Accountant, CEO, admin (the /api/document-email/everything rule: it carries
// invoices). Sent only when a person presses Send.
// GET ?id=N: the Send window (suggested addresses, what goes and what is left out, earlier sends). Reads only.
// POST { id, to: "a@x.com, b@y.com" }: sends now, and logs it.
const environmentOf = async (db: any) => etaEnvironment(await readEtaSettings(db).catch(() => ({})))

export async function GET(request: Request) {
  const id = parsePositiveId(new URL(request.url).searchParams.get("id"))
  if (id === null) return NextResponse.json({ error: "id is required" }, { status: 400 })
  try {
    const db = createAdminClient()
    const view = await orderPackView(db, id, { environment: await environmentOf(db) })
    if (!view) return NextResponse.json({ error: "Not found" }, { status: 404 })
    return NextResponse.json(view)
  } catch (error) {
    console.error("Reading the send-everything window failed:", error)
    return NextResponse.json({ error: "Could not read the sales order" }, { status: 500 })
  }
}

const ANSWERS: Record<string, { status: number; error: string; errorAr: string }> = {
  not_found: { status: 404, error: "This sales order was not found.", errorAr: "أمر البيع غير موجود." },
  db_update_needed: { status: 409, error: "The database update for sending everything has not been applied yet.", errorAr: "لم يتم تطبيق تحديث قاعدة البيانات الخاص بإرسال كل المستندات بعد." },
  not_configured: { status: 409, error: "E-mail is not set up (the e-mail settings are missing on the server).", errorAr: "البريد الإلكتروني غير مُعد (إعدادات البريد غير موجودة على الخادم)." },
  no_email: { status: 409, error: "Enter at least one valid e-mail address.", errorAr: "أدخل عنوان بريد إلكتروني صحيحًا واحدًا على الأقل." },
}

export async function POST(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    if (!body || typeof body !== "object") return NextResponse.json({ error: "Invalid body" }, { status: 400 })
    const id = parsePositiveId((body as any).id == null ? null : String((body as any).id))
    if (id === null) return NextResponse.json({ error: "id is required" }, { status: 400 })
    const db = createAdminClient()
    const environment = await environmentOf(db)
    const userId = await knownUserId(db, actorUserId(request))
    const result = await sendOrderPack(db, id, { to: (body as any).to, userId, environment })
    const email = await orderPackView(db, id, { environment }).catch(() => null)
    if (result.status === "sent") return NextResponse.json({ status: "sent", to: result.to, attached: result.attached, linked: result.linked, email })
    if (result.status === "failed")
      return NextResponse.json({ status: "failed", code: "failed", error: result.error || "The e-mail could not be sent.", errorAr: `تعذر إرسال البريد الإلكتروني. السبب: ${result.error || "-"}`, email }, { status: 502 })
    const a = ANSWERS[result.status]
    return NextResponse.json({ status: result.status, code: result.status, error: a.error, errorAr: a.errorAr, email }, { status: a.status })
  } catch (error) {
    console.error("Sending everything for the sales order failed:", error)
    return NextResponse.json({ error: "Failed to send the e-mail" }, { status: 500 })
  }
}
