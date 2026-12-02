import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { advancesAccess } from "@/lib/job-orders/advance-access"
import { listOwedToWorkers, repayWorker } from "@/lib/job-orders/purchases"
import { parsePositiveId } from "@/lib/parse-id"
import { badRequest, failResponse, readBody, serverError } from "@/lib/job-orders/route-helpers"

// «مستحق للفنيين» (owner 2026-12-02): purchases a worker paid with his own money that the company has not paid back.
// GET lists them (same readers as إذن صرف). POST { purchaseId } — «تم الصرف»: CEO, admin or the accountant records that
// the worker was paid back. Once only; the record keeps who did it and when.
export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "read")
  if (access instanceof Response) return access
  try {
    return NextResponse.json({ owed: await listOwedToWorkers(db) })
  } catch (e) {
    console.error(e)
    return serverError()
  }
}

export async function POST(request: Request) {
  const db = createAdminClient()
  const access = await advancesAccess(request, db, "write")
  if (access instanceof Response) return access
  const body = await readBody(request)
  const id = parsePositiveId(String(body.purchaseId ?? ""))
  if (id === null) return badRequest("Choose the purchase.", "اختر سجل المشتريات.")
  const r = await repayWorker(db, access.actor, id)
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ purchase: r.purchase })
}
