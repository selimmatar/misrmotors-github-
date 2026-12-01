import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { hashSecret, isSecretShape } from "@/lib/maintenance-photos"
import { KIND_REFUSAL, loadUploadLink } from "@/lib/upload-link-kind"
import { workerSentList } from "@/lib/worker-sent-list"
// The photos the worker sent through his link, newest first (owner, 2026-11-22). Public like the upload: the secret in
// the path is the key, checked exactly as the upload route does (shape, hash, active link). Read-only, his link only.
export const dynamic = "force-dynamic"

async function findLink(secret: string) {
  if (!isSecretShape(secret)) return null
  try {
    const loaded = await loadUploadLink(createAdminClient(), hashSecret(secret))
    return loaded?.link.active ? { id: Number(loaded.link.id), kind: loaded.kind } : null
  } catch {
    return null
  }
}

export async function GET(_request: Request, { params }: { params: Promise<{ secret: string }> }) {
  const found = await findLink((await params).secret)
  if (!found) return NextResponse.json({ error: "inactive" }, { status: 404 })
  // A job-slip link has no invoice list.
  if (found.kind === "slips") return NextResponse.json({ error: "wrong_kind", message: KIND_REFUSAL.slips }, { status: 403 })
  const linkId = found.id
  const db = createAdminClient()
  try {
    return NextResponse.json({ items: await workerSentList(db, linkId) }, { headers: { "Cache-Control": "no-store" } })
  } catch (error: any) {
    console.error("[worker-sent] failed:", error?.message || error)
    return NextResponse.json({ error: "failed" }, { status: 500 })
  }
}
