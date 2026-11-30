import { createAdminClient } from "@/lib/supabase/admin"
import { getQuotationLockReason } from "@/lib/sales-quotations/converted"
import { isJobQuotation, JOB_QUOTE_LOCKED } from "@/lib/job-orders/quote-actions"
import { type NextRequest, NextResponse } from "next/server"

export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient()
    const body = await request.json()
    const { quotation_id, rejection_reason } = body

    if (!quotation_id || !rejection_reason) {
      return NextResponse.json({ error: "Quotation ID and rejection reason are required" }, { status: 400 })
    }

    // Fetch existing quotation from sales_quotations table
    const { data: existingQuotation, error: fetchError } = await supabase
      .from("sales_quotations")
      .select("*")
      .eq("id", quotation_id)
      .single()

    if (fetchError || !existingQuotation) {
      return NextResponse.json({ error: "Quotation not found" }, { status: 404 })
    }
    // A job order's quotation is answered on the job page (job orders A2a).
    if (await isJobQuotation(supabase, Number(existingQuotation.id))) return NextResponse.json(JOB_QUOTE_LOCKED, { status: 409 })

    // Rejected / expired / already-converted quotations can't be rejected.
    const lockReason = await getQuotationLockReason(supabase, existingQuotation)
    if (lockReason) {
      return NextResponse.json({ error: lockReason }, { status: 400 })
    }

    // Update quotation status to rejected
    const { data: updatedQuotation, error: updateError } = await supabase
      .from("sales_quotations")
      .update({
        status: "rejected",
        notes: `REJECTED: ${rejection_reason}${existingQuotation?.notes ? `\n\nOriginal notes: ${existingQuotation.notes}` : ""}`,
        updated_at: new Date().toISOString(),
      })
      .eq("id", quotation_id)
      .select()
      .single()

    if (updateError) {
      console.error("Reject quotation error:", updateError)
      return NextResponse.json({ error: "Failed to reject quotation" }, { status: 500 })
    }

    return NextResponse.json({
      message: "Quotation rejected successfully",
      quotation: updatedQuotation,
    })
  } catch (error) {
    console.error("Reject quotation error:", error)
    return NextResponse.json({ error: "Failed to reject quotation" }, { status: 500 })
  }
}
