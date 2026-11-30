import { get } from "@vercel/blob"
import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { gate } from "@/lib/job-orders/route-helpers"

// The slip's photo, from Blob storage (public store, unguessable address). Same pattern as the maintenance photo drafts.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const id = parsePositiveId((await params).id)
  if (id === null) return new Response("Bad request", { status: 400 })
  const { data: row } = await db.from("job_order_slip_drafts").select("photo_path, photo_type").eq("id", id).maybeSingle()
  if (!row) return new Response("Not found", { status: 404 })
  const file = await get(row.photo_path, { access: "public" })
  if (!file || file.statusCode !== 200 || !file.stream) return new Response("Not found", { status: 404 })
  return new Response(file.stream, {
    headers: {
      "Content-Type": row.photo_type || "image/jpeg",
      "Cache-Control": "private, max-age=600",
      "X-Content-Type-Options": "nosniff",
    },
  })
}
