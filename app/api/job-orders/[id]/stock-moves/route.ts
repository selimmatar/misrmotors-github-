import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { sayStockMove, stockMovesPanel } from "@/lib/job-orders/stock-moves"
import { failResponse, gate, idParam, jobActor, readBody, serverError } from "@/lib/job-orders/route-helpers"

// The job's stock moves (A2b). GET: the order page panel (reserved / taken parts and their moves, no cost).
// POST { reservationId, kind: "take" | "return" | "missing", quantity }: say «خدته / رجعت / مش موجود»; nothing moves in
// stock until the manager confirms it.
export const dynamic = "force-dynamic"

export async function GET(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  try {
    return NextResponse.json(await stockMovesPanel(db, p.id))
  } catch (e) {
    console.error("job stock moves panel", e)
    return serverError()
  }
}

export async function POST(request: Request, { params }: { params: Promise<{ id: string }> }) {
  const db = createAdminClient()
  const denied = await gate(request, db)
  if (denied) return denied
  const p = await idParam(params)
  if ("response" in p) return p.response
  const body = await readBody(request)
  const r = await sayStockMove(db, jobActor(request), p.id, { reservationId: body.reservationId, kind: body.kind, quantity: body.quantity })
  if (!r.ok) return failResponse(r)
  return NextResponse.json({ move: r.move })
}
