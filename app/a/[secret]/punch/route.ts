import { NextResponse } from "next/server"
import { put } from "@vercel/blob"
import { createAdminClient } from "@/lib/supabase/admin"
import { photoExtension } from "@/lib/maintenance-photos"
import { LINK_PHOTO_MAX_BYTES, LINK_PHOTO_TYPES, checkPress, findLinkWorker, pressGate, savePress } from "@/lib/attendance/link"
import { cairoParts } from "@/lib/attendance/time"

// One press on the worker's check-in link: "arrived" or "left", with the location and a live photo. No login: the
// secret link is the key. The time is the server's, never the phone's.
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ secret: string }> }
const refuse = (status: number, error: string) => NextResponse.json({ ok: false, error }, { status })

export async function POST(request: Request, ctx: Ctx) {
  const { secret } = await ctx.params
  const db = createAdminClient()
  let worker
  try {
    worker = await findLinkWorker(db, secret)
  } catch (error: any) {
    console.error("[attendance-link] lookup:", error?.message || error)
    return refuse(500, "failed")
  }
  if (!worker) return refuse(404, "inactive")

  const form = await request.formData().catch(() => null)
  if (!form) return refuse(400, "direction")
  const press = checkPress({ direction: form.get("direction"), lat: form.get("lat"), lng: form.get("lng"), accuracy: form.get("accuracy") })
  if (!press.ok) return refuse(400, press.error)
  const photo = form.get("photo")
  if (!(photo instanceof File) || photo.size === 0) return refuse(400, "no_photo")
  if (!LINK_PHOTO_TYPES.includes(photo.type)) return refuse(415, "not_photo")
  if (photo.size > LINK_PHOTO_MAX_BYTES) return refuse(413, "too_big")

  const now = new Date()
  try {
    const gate = await pressGate(db, worker.employeeId, press.direction, now)
    if (gate.kind === "repeat") return NextResponse.json({ ok: true, time: gate.time, direction: press.direction, repeated: true })
    if (gate.kind === "limit") return refuse(429, "limit")
    const bytes = Buffer.from(await photo.arrayBuffer())
    const day = cairoParts(now).day
    // The project's Blob store is public; the random suffix keeps the address unguessable, and the CEO sees the photo
    // only through the logged-in /api/hr/attendance/photo/[id] route.
    const blob = await put(`attendance/${worker.employeeId}/${day}-${press.direction}.${photoExtension(photo.type)}`, bytes, {
      access: "public",
      addRandomSuffix: true,
      contentType: photo.type,
    })
    const time = await savePress(db, worker.employeeId, press, { path: blob.pathname, type: photo.type }, now)
    return NextResponse.json({ ok: true, time, direction: press.direction })
  } catch (error: any) {
    console.error("[attendance-link] press failed:", error?.message || error)
    return refuse(500, "failed")
  }
}
