import { get } from "@vercel/blob"
import { createAdminClient } from "@/lib/supabase/admin"
import { attendanceAllowed } from "@/lib/attendance/access"

// The photo taken with a check-in link press, for the CEO only.
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ id: string }> }

export async function GET(request: Request, ctx: Ctx) {
  if (!attendanceAllowed(request)) return new Response("Forbidden", { status: 403 })
  const { id } = await ctx.params
  const punchId = Number(id)
  if (!Number.isInteger(punchId) || punchId <= 0) return new Response("Not found", { status: 404 })
  const { data: row } = await createAdminClient().from("attendance_punches").select("photo_path, photo_type").eq("id", punchId).maybeSingle()
  if (!row?.photo_path) return new Response("Not found", { status: 404 })
  const file = await get(row.photo_path, { access: "public" })
  if (!file || file.statusCode !== 200 || !file.stream) return new Response("Not found", { status: 404 })
  return new Response(file.stream, {
    headers: { "Content-Type": row.photo_type || "image/jpeg", "Cache-Control": "private, max-age=600", "X-Content-Type-Options": "nosniff" },
  })
}
