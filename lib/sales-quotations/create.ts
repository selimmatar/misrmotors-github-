// Creates a sales quotation (header + lines) under the next automatic number. Used by job quotations (job orders A2a).
// The quotation screen's own POST (app/api/sales-quotations/route.ts) keeps its own path: it also handles typed
// numbers, pictures and the "addressed to" field, and the live quotation flow is not touched by job orders.
import { insertWithNumber } from "../doc-number"
import type { Fail } from "../job-orders/actions"

export const QUOTATION_VAT_RATE = 0.14

export type NewQuotationItem = {
  item_type: "inventory" | "outsourced"
  product_id: number | null
  product_name: string
  quantity: number
  unit_price: number
  unit_cost: number | null
}

const round2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

export function quotationTotals(items: { quantity: number; unit_price: number }[], vatEnabled = true) {
  const subtotal = round2(items.reduce((s, i) => s + Number(i.quantity) * Number(i.unit_price), 0))
  const tax = vatEnabled ? round2(subtotal * QUOTATION_VAT_RATE) : 0
  return { subtotal, tax, total: round2(subtotal + tax) }
}

export const quotationLineRows = (quotationId: number, items: NewQuotationItem[]) =>
  items.map((item, index) => ({
    quotation_id: quotationId,
    line_no: index + 1,
    item_type: item.item_type,
    product_id: item.product_id,
    product_name: item.product_name,
    quantity: item.quantity,
    unit_price: item.unit_price,
    unit_cost: item.unit_cost,
    supplier_name: null,
  }))

export async function createSalesQuotation(
  db: any,
  input: { customerId: number | null; customerName: string; items: NewQuotationItem[]; notes?: string | null; createdBy: string },
): Promise<{ ok: true; id: number; number: string } | Fail> {
  const saveFail: Fail = { ok: false, error: "Could not save the quotation. Try again.", errorAr: "تعذر حفظ عرض السعر. حاول مرة أخرى.", status: 500 }
  if (!input.customerName || input.items.length === 0) return { ...saveFail, status: 400, error: "The quotation needs a customer and lines.", errorAr: "عرض السعر يحتاج عميلًا وبنودًا." }
  const { subtotal, tax, total } = quotationTotals(input.items)
  const nextNumber = async () => {
    const { data, error } = await db.rpc("generate_quotation_number")
    if (error) console.error("generate quotation number:", error.message || error)
    return error ? null : ((data as string) || null)
  }
  const created = await insertWithNumber<any>(null, nextNumber, (number) =>
    db
      .from("sales_quotations")
      .insert({
        quotation_number: number,
        customer_id: input.customerId,
        customer_name: input.customerName,
        notes: input.notes ?? null,
        so_type: "EQUIPMENT",
        subtotal,
        tax,
        total,
        payment_type: "cash",
        discount_type: "none",
        discount_value: 0,
        discount_amount: 0,
        vat_enabled: true,
        net_total: total,
        status: "sent",
        created_by: input.createdBy,
      })
      .select()
      .single(),
  )
  if (!created.ok) {
    console.error("create quotation:", created.reason === "error" ? created.error?.message || created.error : created.reason)
    return saveFail
  }
  const id = Number(created.data.id)
  const { error: itemsError } = await db.from("sales_quotation_items").insert(quotationLineRows(id, input.items))
  if (itemsError) {
    console.error("create quotation lines:", itemsError.message || itemsError)
    await db.from("sales_quotations").delete().eq("id", id)
    return saveFail
  }
  return { ok: true, id, number: created.number }
}
