import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { requestRoles } from "@/lib/job-orders/access"
import { badRequest, gate } from "@/lib/job-orders/route-helpers"
import { MAX_PURCHASE_PAGES, purchaseBookletHtml } from "@/lib/job-orders/purchase-print-html"
import { loadLogo } from "@/lib/print-logo"

// Printable A5 purchase-slip booklet (MH-P): one blank page per number from ?from= to ?to= (at most 200 pages).
// CEO / admin only, like the job-slip booklet (the gate hides it from everyone else while job orders are dark).
export const dynamic = "force-dynamic"

const wholeNumber = (value: string | null) => (value !== null && /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : null)

export async function GET(request: Request) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  if (!requestRoles(request).some((r) => r === "ceo" || r === "admin"))
    return NextResponse.json({ error: "You don't have permission for this.", errorAr: "ليس لديك صلاحية لهذا الإجراء." }, { status: 403 })

  const url = new URL(request.url)
  const from = wholeNumber(url.searchParams.get("from"))
  const to = wholeNumber(url.searchParams.get("to"))
  if (from === null || to === null || from < 1 || to < from) return badRequest("Enter a valid from and to number (from must not exceed to).", "أدخل رقم بداية ونهاية صحيحين (البداية لا تتجاوز النهاية).")
  if (to - from > MAX_PURCHASE_PAGES - 1) return badRequest(`At most ${MAX_PURCHASE_PAGES} pages at a time.`, `الحد الأقصى ${MAX_PURCHASE_PAGES} صفحة في المرة الواحدة.`)

  const html = purchaseBookletHtml({ from, to, logoDataUri: await loadLogo(url.origin) })
  return new Response(html, { headers: { "content-type": "text/html; charset=utf-8", "cache-control": "no-store" } })
}
