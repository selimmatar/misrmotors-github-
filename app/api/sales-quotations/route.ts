import { createServerClient } from "@/lib/supabase/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { getConvertedSo, getQuotationLockReason } from "@/lib/sales-quotations/converted"
import { hasColumn, sortQuotationLines } from "@/lib/line-order"
import { cleanAddressedTo } from "@/lib/quotations/addressed-to"
import { fromStockField, hasQuotationFromStockColumn } from "@/lib/quotations/from-stock"
import { anyLineWantsPicture, hasQuotationPictureColumn, pictureField, productPicturesFor } from "@/lib/quotations/line-picture"
import { type NextRequest, NextResponse } from "next/server"
import { badNumberResponse, cleanManualNumber, insertWithNumber, numberTakenResponse } from "@/lib/doc-number"
import { readOptional } from "@/lib/job-orders/a2-read"
import { isJobQuotation, JOB_QUOTE_LOCKED } from "@/lib/job-orders/quote-actions"
import { cleanDelivery } from "@/lib/delivery-cost"

export const dynamic = "force-dynamic"

export async function POST(request: NextRequest) {
  try {
    const supabase = await createServerClient()
    const body = await request.json()

    const { 
      customer_id,
      customer_name, 
      customer_phone, 
      customer_email, 
      quotation_request_number,
      department_name,
      receiver_name,
      delivery_date,
      delivery_address,
      delivery_contact_name,
      delivery_contact_phone,
      so_type,
      order_date,
      validity_days, 
      notes, 
      items,
      // Payment fields
      payment_type,
      payment_details,
      // Discount fields
      discount_type,
      discount_value,
      discount_amount,
      // VAT
      vat_enabled,
      tax: providedTax,
      subtotal: providedSubtotal,
      net_total,
    } = body

    if (!customer_name || !items || items.length === 0) {
      return NextResponse.json({ error: "Missing required fields" }, { status: 400 })
    }
    // delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف» (lib/delivery-cost.ts)
    const delivery = cleanDelivery(body)
    if (!delivery.ok) return NextResponse.json({ error: delivery.error }, { status: 400 })

    // The quotation number: the one the person typed (lib/doc-number.ts), or the next automatic one.
    const manual = cleanManualNumber(body.manualNumber)
    if (!manual.ok) return badNumberResponse(manual.error)
    const nextQuotationNumber = async () => {
      // the counters table is server-only (RLS on, no policies), so the number comes through the server key
      const { data: numberData, error: numberError } = await createAdminClient().rpc("generate_quotation_number")
      if (numberError) console.error("Generate quotation number error:", numberError)
      return numberError ? null : ((numberData as string) || null)
    }

    // "Quote addressed to" (optional): saved only once sales_quotations.addressed_to exists (lib/quotations/addressed-to.ts)
    const addressedTo = cleanAddressedTo(body.addressed_to)
    const addressedToField = addressedTo !== null && (await hasColumn(supabase, "sales_quotations", "addressed_to")) ? { addressed_to: addressedTo } : {}

    // Calculate totals - use provided values if available
    const subtotal = providedSubtotal || items.reduce((sum: number, item: any) => sum + item.quantity * item.unit_price, 0)
    const tax = providedTax !== undefined ? providedTax : subtotal * 0.14
    const total = net_total || subtotal + tax

    // Insert quotation
    const created = await insertWithNumber<any>(manual.value, nextQuotationNumber, (quotationNumber) => supabase
      .from("sales_quotations")
      .insert({
        quotation_number: quotationNumber,
        customer_id: customer_id || null,
        customer_name,
        customer_phone,
        customer_email,
        quotation_request_number: quotation_request_number || null,
        department_name: department_name || null,
        receiver_name: receiver_name || null,
        delivery_date: delivery_date || null,
        delivery_address: delivery_address || null,
        delivery_contact_name: delivery_contact_name || null,
        delivery_contact_phone: delivery_contact_phone || null,
        so_type: so_type || 'EQUIPMENT',
        order_date: order_date || null,
        validity_days,
        notes,
        subtotal,
        tax,
        total,
        // Payment fields
        payment_type: payment_type || 'cash',
        payment_details: payment_details || null,
        // Discount fields
        discount_type: discount_type || 'none',
        discount_value: discount_value || 0,
        discount_amount: discount_amount || 0,
        // VAT
        vat_enabled: vat_enabled !== undefined ? vat_enabled : true,
        net_total: net_total || total,
        status: "sent",
        created_by: "current_user", // TODO: Get from auth
        ...addressedToField,
        ...(delivery.fields || {}),
      })
      .select()
      .single())
    if (!created.ok && created.reason === "no_number") {
      return NextResponse.json({ error: "Failed to generate quotation number" }, { status: 500 })
    }
    if (!created.ok && created.reason === "taken") return numberTakenResponse(created.number)
    const quotation: any = created.ok ? created.data : null
    const quotationError = created.ok ? null : created.reason === "error" ? created.error : null

    if (quotationError) {
      console.error("Insert quotation error:", quotationError)
      return NextResponse.json({ error: "Failed to create quotation" }, { status: 500 })
    }

    // Insert items (a line taken from free stored stock keeps the picked row, lib/quotations/from-stock.ts)
    const withFromStock = await hasQuotationFromStockColumn(supabase)
    // A line's picture (lib/quotations/line-picture.ts): saved once sales_quotation_items.image_url exists
    const withPicture = await hasQuotationPictureColumn(supabase)
    const productPictures = withPicture ? await productPicturesFor(supabase, items) : new Map<number, string>()
    const itemsData = items.map((item: any, index: number) => ({
      quotation_id: quotation.id,
      line_no: index + 1,
      item_type: item.item_type || "inventory",
      product_id: item.product_id || null,
      product_name: item.product_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_cost: item.unit_cost ?? null,
      supplier_name: item.supplier_name || null,
      ...fromStockField(item, withFromStock),
      ...pictureField(item, withPicture, productPictures),
    }))

    const { error: itemsError } = await supabase.from("sales_quotation_items").insert(itemsData)

    if (itemsError) {
      console.error("Insert items error:", itemsError)
      return NextResponse.json({ error: "Failed to create quotation items" }, { status: 500 })
    }

    // Pictures were sent but the column is not there yet: the quotation is saved without them; the form says so
    const picturesNotSaved = !withPicture && anyLineWantsPicture(items)
    return NextResponse.json({ quotation, ...(picturesNotSaved ? { pictures_not_saved: true } : {}) }, { status: 201 })
  } catch (error) {
    console.error("Sales quotation POST error:", error)
    return NextResponse.json({ error: "Failed to create sales quotation" }, { status: 500 })
  }
}

// Persist edits made to an existing quotation (e.g. from the "Approve & Convert to SO"
// screen) without changing its status or converting it. Lets a sales rep save their
// adjustments — and print an up-to-date copy — before actually approving the quotation.
//
// The header and the item list are written without a database transaction, so the order
// is chosen so that a failure at any step leaves the quotation's previous items intact:
// new items are inserted first, then the header is updated, and only then are the old
// items removed. Each later failure undoes the earlier steps (compensation).
export async function PATCH(request: NextRequest) {
  try {
    const supabase = await createServerClient()
    const admin = createAdminClient()
    const body = await request.json()
    const {
      quotation_id,
      customer_id,
      customer_name,
      customer_phone,
      customer_email,
      delivery_address,
      delivery_contact_name,
      delivery_contact_phone,
      notes,
      discount_type,
      discount_value,
      discount_amount,
      subtotal,
      tax,
      total,
      net_total,
      payment_type,
      payment_details,
      items,
    } = body

    if (!quotation_id) {
      return NextResponse.json({ error: "quotation_id is required" }, { status: 400 })
    }
    const delivery = cleanDelivery(body)
    if (!delivery.ok) return NextResponse.json({ error: delivery.error }, { status: 400 })
    if (!Array.isArray(items) || items.length === 0) {
      return NextResponse.json({ error: "At least one item is required" }, { status: 400 })
    }
    const quotationId = Number(quotation_id)

    // Load the current quotation: it must exist and must not be locked (converted,
    // rejected or expired).
    const { data: current, error: currentError } = await admin
      .from("sales_quotations")
      .select("*")
      .eq("id", quotationId)
      .single()

    if (currentError || !current) {
      return NextResponse.json({ error: "Quotation not found" }, { status: 404 })
    }
    // A job-order quotation is priced on the job page only, so its document and the job's lines never drift apart.
    if (await isJobQuotation(admin, quotationId)) return NextResponse.json(JOB_QUOTE_LOCKED, { status: 409 })

    const lockReason = await getQuotationLockReason(admin, current)
    if (lockReason) {
      return NextResponse.json({ error: lockReason }, { status: 409 })
    }

    const { data: existingItems, error: existingItemsError } = await supabase
      .from("sales_quotation_items")
      .select("id")
      .eq("quotation_id", quotationId)

    if (existingItemsError) {
      console.error("Fetch existing quotation items error:", existingItemsError)
      return NextResponse.json({ error: "Failed to save quotation items" }, { status: 500 })
    }
    const existingItemIds = (existingItems || []).map((item) => item.id)

    // Step 1: insert the new items (the old ones stay in place). `total` is a generated
    // column and must not be written.
    const withFromStock = await hasQuotationFromStockColumn(supabase)
    const withPicture = await hasQuotationPictureColumn(supabase)
    const productPictures = withPicture ? await productPicturesFor(supabase, items) : new Map<number, string>()
    const itemsData = items.map((item: any, index: number) => ({
      quotation_id: quotationId,
      line_no: index + 1,
      item_type: item.item_type || "inventory",
      product_id: item.product_id ? Number(item.product_id) : null,
      product_name: item.product_name,
      quantity: item.quantity,
      unit_price: item.unit_price,
      unit_cost: item.unit_cost ?? null,
      supplier_name: item.supplier_name || null,
      ...fromStockField(item, withFromStock),
      ...pictureField(item, withPicture, productPictures),
    }))

    const { data: insertedItems, error: insertItemsError } = await supabase
      .from("sales_quotation_items")
      .insert(itemsData)
      .select("id")

    if (insertItemsError || !insertedItems) {
      console.error("Insert quotation items error:", insertItemsError)
      return NextResponse.json({ error: "Failed to save quotation items" }, { status: 500 })
    }
    const newItemIds = insertedItems.map((item) => item.id)

    // Undo helpers for the compensation paths below.
    const removeNewItems = async () => {
      const { error } = await supabase.from("sales_quotation_items").delete().in("id", newItemIds)
      if (error) console.error("Rollback: failed to remove newly inserted quotation items:", error)
    }
    const restoreHeader = async () => {
      const { error } = await supabase
        .from("sales_quotations")
        .update({
          customer_id: current.customer_id,
          customer_name: current.customer_name,
          customer_phone: current.customer_phone,
          customer_email: current.customer_email,
          delivery_address: current.delivery_address,
          delivery_contact_name: current.delivery_contact_name,
          delivery_contact_phone: current.delivery_contact_phone,
          notes: current.notes,
          discount_type: current.discount_type,
          discount_value: current.discount_value,
          discount_amount: current.discount_amount,
          subtotal: current.subtotal,
          tax: current.tax,
          total: current.total,
          net_total: current.net_total,
          payment_type: current.payment_type,
          payment_details: current.payment_details,
          updated_at: current.updated_at,
          ...("addressed_to" in current ? { addressed_to: current.addressed_to } : {}),
        })
        .eq("id", quotationId)
      if (error) console.error("Rollback: failed to restore quotation header:", error)
    }

    // Step 2: update the header.
    const saveAddressedTo = "addressed_to" in body && (await hasColumn(supabase, "sales_quotations", "addressed_to"))
    const { error: updateError } = await supabase
      .from("sales_quotations")
      .update({
        customer_id: customer_id ? Number(customer_id) : null,
        customer_name,
        customer_phone: customer_phone || null,
        customer_email: customer_email || null,
        delivery_address: delivery_address || null,
        delivery_contact_name: delivery_contact_name || null,
        delivery_contact_phone: delivery_contact_phone || null,
        notes: notes || null,
        discount_type: discount_type || "none",
        discount_value: discount_value || 0,
        discount_amount: discount_amount || 0,
        subtotal,
        tax,
        total,
        net_total,
        payment_type: payment_type || "cash",
        payment_details: payment_details || null,
        updated_at: new Date().toISOString(),
        // sent and the column exists: set or cleared; otherwise left alone (lib/quotations/addressed-to.ts)
        ...(saveAddressedTo ? { addressed_to: cleanAddressedTo(body.addressed_to) } : {}),
        // sent: set or cleared; not sent (a screen without delivery): left alone
        ...(delivery.fields || {}),
      })
      .eq("id", quotationId)

    if (updateError) {
      console.error("Update quotation error:", updateError)
      await removeNewItems()
      return NextResponse.json({ error: "Failed to save quotation changes" }, { status: 500 })
    }

    // Step 3: remove the previous items (by the ids captured before the insert).
    if (existingItemIds.length > 0) {
      const { error: deleteItemsError } = await supabase
        .from("sales_quotation_items")
        .delete()
        .in("id", existingItemIds)

      if (deleteItemsError) {
        console.error("Delete old quotation items error:", deleteItemsError)
        await removeNewItems()
        await restoreHeader()
        return NextResponse.json({ error: "Failed to save quotation items" }, { status: 500 })
      }
    }

    const picturesNotSaved = !withPicture && anyLineWantsPicture(items)
    return NextResponse.json({ success: true, item_count: newItemIds.length, ...(picturesNotSaved ? { pictures_not_saved: true } : {}) })
  } catch (error) {
    console.error("Sales quotation PATCH error:", error)
    return NextResponse.json({ error: "Failed to save quotation changes" }, { status: 500 })
  }
}

export async function GET(request: NextRequest) {
  try {
    const supabase = await createServerClient()
    const { searchParams } = new URL(request.url)
    const id = searchParams.get("id")

    if (id) {
      // Get single quotation with items
      const { data: header, error: quotationError } = await supabase
        .from("sales_quotations")
        .select("*")
        .eq("id", /^\d{1,15}$/.test(id) ? Number(id) : id)
        .single()

      if (quotationError || !header) {
        console.error("Fetch quotation error:", quotationError)
        return NextResponse.json({ error: "Failed to fetch quotation" }, { status: 500 })
      }

      // The lines in the order they were entered (line_no). An embedded select returns them in no set order, which
      // is why they used to show up scattered in the approval view (owner report, 2026-11-17).
      const { data: itemRows, error: itemsError } = await supabase
        .from("sales_quotation_items")
        .select("*")
        .eq("quotation_id", header.id)
        .order("line_no", { ascending: true })
        .order("id", { ascending: true })

      if (itemsError) {
        console.error("Fetch quotation items error:", itemsError)
        return NextResponse.json({ error: "Failed to fetch quotation" }, { status: 500 })
      }
      const quotation = { ...header, items: sortQuotationLines(itemRows) }

      // Additive field: the sales order this quotation was converted into (if any).
      let converted_so = null
      try {
        converted_so = await getConvertedSo(createAdminClient(), quotation.id)
      } catch (lookupError) {
        console.error("Converted SO lookup error:", lookupError)
      }

      return NextResponse.json({ quotation: { ...quotation, converted_so } })
    }

    // Get all quotations
    const { data: quotations, error } = await supabase
      .from("sales_quotations")
      .select("*")
      .order("created_at", { ascending: false })

    if (error) {
      console.error("Fetch quotations error:", error)
      return NextResponse.json({ error: "Failed to fetch quotations" }, { status: 500 })
    }

    // Additive field: the sales order each quotation was converted into (if any), earliest first.
    const convertedByQuotation = new Map<number, { so_id: number; so_number: string }>()
    try {
      const { data: childOrders, error: childError } = await createAdminClient()
        .from("sales_orders")
        .select("so_id, so_number, parent_quotation_id")
        .not("parent_quotation_id", "is", null)
        .order("so_id", { ascending: true })

      if (childError) throw childError
      for (const order of childOrders || []) {
        if (!convertedByQuotation.has(order.parent_quotation_id)) {
          convertedByQuotation.set(order.parent_quotation_id, { so_id: order.so_id, so_number: order.so_number })
        }
      }
    } catch (lookupError) {
      console.error("Converted SO lookup error:", lookupError)
    }

    // Additive field: the job order a quotation belongs to (job orders A2a), shown as a «أمر شغل» tag.
    const jobNumberByQuotation = new Map<number, string>()
    try {
      const admin = createAdminClient()
      const links = await readOptional<{ quotation_id: number; job_id: number }>(admin.from("job_order_quotes").select("quotation_id, job_id"))
      if (links.length > 0) {
        const jobs = await readOptional<{ id: number; job_number: string }>(
          admin.from("job_orders").select("id, job_number").in("id", [...new Set(links.map((l) => l.job_id))]),
        )
        const numberById = new Map(jobs.map((j) => [Number(j.id), String(j.job_number ?? "")]))
        for (const l of links) jobNumberByQuotation.set(Number(l.quotation_id), numberById.get(Number(l.job_id)) || "")
      }
    } catch (lookupError) {
      console.error("Job quotation lookup error:", lookupError)
    }

    return NextResponse.json({
      quotations: (quotations || []).map((q: any) => ({
        ...q,
        converted_so: convertedByQuotation.get(q.id) || null,
        job_number: jobNumberByQuotation.get(q.id) ?? null,
      })),
    })
  } catch (error) {
    console.error("Sales quotation GET error:", error)
    return NextResponse.json({ error: "Failed to fetch sales quotations" }, { status: 500 })
  }
}
