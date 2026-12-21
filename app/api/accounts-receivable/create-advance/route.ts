import { createAdminClient } from "@/lib/supabase/admin"
import { advanceOptions, createAdvanceInvoice, loadProductNames, loadSoInvoicingState } from "@/lib/invoicing"
import { NextResponse } from "next/server"
import { badNumberResponse, cleanManualNumber } from "@/lib/doc-number"

// Advance invoice (owner 2026-12-21): invoice chosen lines of a sales order, with or without a delivery permit
// ("get the money first and then we deliver"). Accountant / CEO / admin only (lib/auth/permissions.ts: writes under
// /api/accounts-receivable). All rules live in lib/invoicing.ts (createAdvanceInvoice).
// Body: { so_id, lines: [{ so_item_id, quantity }], manualNumber?, confirm_overpaid? }
// GET ?so_id=: the order's lines and how much of each can still be invoiced (the advance-invoice window).
export async function GET(request: Request) {
  try {
    const soId = Number(new URL(request.url).searchParams.get("so_id"))
    if (!Number.isInteger(soId) || soId <= 0) return NextResponse.json({ error: "Invalid sales order" }, { status: 400 })
    const db = createAdminClient()
    const state = await loadSoInvoicingState(db, soId)
    if (!state) return NextResponse.json({ error: "Sales order not found" }, { status: 404 })
    return NextResponse.json({
      soId,
      soNumber: state.so.so_number,
      status: state.so.status,
      lines: advanceOptions(state, await loadProductNames(db, state)),
    })
  } catch (error: any) {
    console.error("Error loading advance-invoice lines:", error)
    return NextResponse.json({ error: error.message || "Failed to load the order" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const body = await request.json()
    const soId = Number(body?.so_id)
    if (!Number.isInteger(soId) || soId <= 0) return NextResponse.json({ error: "Invalid sales order" }, { status: 400 })
    if (!Array.isArray(body?.lines) || body.lines.length === 0) {
      return NextResponse.json({ error: "Choose at least one item and the quantity to invoice." }, { status: 400 })
    }
    const manual = cleanManualNumber(body.manualNumber)
    if (!manual.ok) return badNumberResponse(manual.error)
    const lines = body.lines.map((l: any) => ({ soItemId: Number(l?.so_item_id ?? l?.soItemId), quantity: Number(l?.quantity) }))
    const result = await createAdvanceInvoice(createAdminClient(), soId, lines, {
      manualNumber: manual.value,
      confirmOverpaid: body.confirmOverpaid === true || body.confirm_overpaid === true,
    })
    return NextResponse.json(result.body, { status: result.status })
  } catch (error: any) {
    console.error("Error creating advance invoice:", error)
    return NextResponse.json({ error: error.message || "Failed to create invoice" }, { status: 500 })
  }
}
