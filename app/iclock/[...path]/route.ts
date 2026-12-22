import { createAdminClient } from "@/lib/supabase/admin"
import { handleIclock } from "@/lib/attendance/adms"

// The fingerprint/face device calls these addresses by itself (ZKTeco ADMS push): /iclock/cdata, /iclock/getrequest,
// /iclock/devicecmd … No login: the device is known by its serial number and must be approved by the CEO.
export const dynamic = "force-dynamic"

type Ctx = { params: Promise<{ path: string[] }> }

const BODY_LIMIT = 2 * 1024 * 1024

async function answer(request: Request, ctx: Ctx) {
  const { path } = await ctx.params
  const name = (path ?? []).join("/").toLowerCase().replace(/\.aspx$/, "")
  let body = ""
  if (request.method === "POST") {
    const raw = await request.arrayBuffer().catch(() => new ArrayBuffer(0))
    if (raw.byteLength > BODY_LIMIT) return new Response("ERROR: too big", { status: 413, headers: { "Content-Type": "text/plain" } })
    body = new TextDecoder("utf-8").decode(raw)
  }
  const reply = await handleIclock(createAdminClient(), {
    method: request.method,
    path: name,
    query: new URL(request.url).searchParams,
    body,
    now: new Date(),
  })
  return new Response(reply.body, { status: reply.status, headers: { "Content-Type": "text/plain", "Cache-Control": "no-store" } })
}

export const GET = answer
export const POST = answer
