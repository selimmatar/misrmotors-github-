// The real delivery cost of one delivery permit: read and set by the accountant, the CEO and admin only
// (lib/auth/permissions.ts). The rules are in lib/delivery-cost-db.ts.
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { actorUserId } from "@/lib/auth/actor"
import { knownUserId } from "@/lib/po-history"
import { parsePositiveId } from "@/lib/parse-id"
import { readPermitDeliveryCost, savePermitDeliveryCost } from "@/lib/delivery-cost-db"

export const dynamic = "force-dynamic"

export async function GET(request: Request) {
  try {
    const permitId = parsePositiveId(new URL(request.url).searchParams.get("permitId"))
    if (!permitId) return NextResponse.json({ error: "permitId is required" }, { status: 400 })
    const view = await readPermitDeliveryCost(createAdminClient(), permitId)
    if (!view) return NextResponse.json({ error: "Delivery permit not found" }, { status: 404 })
    return NextResponse.json(view)
  } catch (error) {
    console.error("Permit delivery cost read error:", error)
    return NextResponse.json({ error: "Could not load the delivery cost" }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => null)
    const permitId = parsePositiveId(body?.permitId == null ? null : String(body.permitId))
    if (!permitId) return NextResponse.json({ error: "permitId is required" }, { status: 400 })
    const db = createAdminClient()
    const userId = await knownUserId(db, actorUserId(request))
    const result = await savePermitDeliveryCost(db, permitId, body?.amount, userId)
    if (!result.ok) return NextResponse.json({ error: result.error }, { status: result.status })
    return NextResponse.json(result.view)
  } catch (error) {
    console.error("Permit delivery cost save error:", error)
    return NextResponse.json({ error: "Could not save the delivery cost" }, { status: 500 })
  }
}
