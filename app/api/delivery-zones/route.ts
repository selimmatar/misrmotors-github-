// Delivery zones (owner approved 2026-12-14): everyone signed in reads them (quotation / sales order screens); only the
// CEO and admin change them in Settings (lib/auth/permissions.ts). A zone is never deleted (orders point at it): it
// is switched off instead.
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { cleanZones, zoneFromRow } from "@/lib/delivery-cost"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    const { data, error } = await createAdminClient().from("delivery_zones").select("*").order("sort_order", { ascending: true }).order("zone_id", { ascending: true })
    if (error) throw error
    return NextResponse.json({ zones: (data || []).map(zoneFromRow) })
  } catch (error) {
    console.error("Delivery zones read error:", error)
    return NextResponse.json({ error: "Could not load the delivery zones" }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const body = await request.json().catch(() => ({}))
    const checked = cleanZones(body?.zones)
    if (!checked.ok) return NextResponse.json({ error: checked.error }, { status: 400 })
    const db = createAdminClient()
    const { data: existing, error: readError } = await db.from("delivery_zones").select("zone_id")
    if (readError) throw readError
    const known = new Set((existing || []).map((r: any) => Number(r.zone_id)))
    for (const z of checked.zones) {
      const { zone_id, ...fields } = z
      if (zone_id !== null && !known.has(zone_id)) return NextResponse.json({ error: "A zone on this list is no longer saved. Reload the page." }, { status: 409 })
    }
    for (const z of checked.zones) {
      const { zone_id, ...fields } = z
      const { error } = zone_id === null ? await db.from("delivery_zones").insert(fields) : await db.from("delivery_zones").update(fields).eq("zone_id", zone_id)
      if (error) throw error
    }
    const { data, error } = await db.from("delivery_zones").select("*").order("sort_order", { ascending: true }).order("zone_id", { ascending: true })
    if (error) throw error
    return NextResponse.json({ zones: (data || []).map(zoneFromRow) })
  } catch (error) {
    console.error("Delivery zones save error:", error)
    return NextResponse.json({ error: "Could not save the delivery zones" }, { status: 500 })
  }
}
