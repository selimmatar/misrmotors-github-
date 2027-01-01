import { type NextRequest, NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { withRetry } from "@/lib/supabase/rate-limit-handler"
import { checkIdempotency, completeIdempotency, generateDPApprovalIdempotencyKey } from "@/lib/idempotency"
import { lineKey, loadReturnLines, netLineQuantities, returnedByKey, returnedTotalsByPermit } from "@/lib/return-lines"
import { isSOFullyDelivered, DP_DELIVERED_STATUSES } from "@/lib/delivery-status"
import { planAllocation } from "@/lib/dp-allocate"
import {
  SEND_BACK_ROLES,
  allowedDpActions,
  isAllowedDpTransition,
  isPrepared,
  lineRoute,
  needsPreparation,
  needsReupload,
  permitInvoiced,
  permitLineRoutes,
  preparationRefusal,
  warehouseNamesBySo,
} from "@/lib/dp-transitions"
import { abortDeduction, deductStockForPermit, finishDeduction, reverseDeduction, type StockMove } from "@/lib/dp-stock"
import { knownUserId } from "@/lib/po-history"
import { asUuid } from "@/lib/idempotency"
import { actorOr } from "@/lib/auth/actor"
import { applySignedChoice, chosenFileIds, planSignedChoice } from "@/lib/dp-signed-choice"
import { badNumberResponse, cleanManualNumber, insertWithNumber, nextDpBookNumber, numberTakenResponse } from "@/lib/doc-number"
import { openCorrectionsByPermit } from "@/lib/eta/correction"
import { sortLines } from "@/lib/line-order"
import { parsePositiveId } from "@/lib/parse-id"
import { DP_REQUESTS, leftAfterPermit } from "@/lib/dp-requests"

export const dynamic = "force-dynamic"

// GET - Fetch all delivery permits or a specific one
export async function GET(request: NextRequest) {
  try {
    const supabase = createAdminClient()
    const { searchParams } = new URL(request.url)
    const permitId = searchParams.get("id")
    const soId = searchParams.get("soId") || searchParams.get("so_id")
    const status = searchParams.get("status")

    let query = supabase.from("delivery_permits").select(`
        *,
        sales_orders (
          so_number,
          total,
          order_date,
          delivery_date,
          status,
          fulfillment_status,
          payment_active,
          delivery_address,
          delivery_contact_name,
          delivery_contact_phone,
          quotation_request_number,
          quotation_request_file_name,
          quotation_request_file_path,
          quotation_request_uploaded_at
        ),
        customers (
          customer_name,
          phone,
          address,
          city,
          country
        )
      `)

    if (permitId) {
      query = query.eq("permit_id", permitId)
    }

    if (soId) {
      query = query.eq("sales_order_id", soId)
    }

    if (status) {
      query = query.eq("status", status)
    }

    let permits, error
    try {
      const result = await query.order("created_at", { ascending: false })
      permits = result.data
      error = result.error
    } catch (parseError: any) {
      if (parseError.message?.includes("JSON Parse") || parseError.message?.includes("Unexpected identifier")) {
        console.error("Delivery Permits GET error: Rate limited (JSON parse failed):", parseError.message)
        return NextResponse.json(
          { error: "Service temporarily unavailable - too many requests", code: "RATE_LIMITED" },
          { status: 503 },
        )
      }
      throw parseError
    }

    if (error) {
      if (error.code === "PGRST205" || error.message?.includes("Could not find the table")) {
        return NextResponse.json([])
      }
      console.error("Delivery Permits GET error:", error.message)
      return NextResponse.json({ error: error.message }, { status: 500 })
    }

    const permitIds = (permits || []).map((p: any) => p.permit_id)

    const [itemsResult, filesResult] = await Promise.all([
      permitIds.length > 0
        ? withRetry(() => supabase.from("delivery_permit_items").select("*, suppliers:supplier_id (supplier_id, supplier_name)").in("permit_id", permitIds))
        : Promise.resolve({ data: [] }),
      permitIds.length > 0
        ? withRetry(() => supabase.from("delivery_permit_files").select("*").in("permit_id", permitIds))
        : Promise.resolve({ data: [] }),
    ])

    // Group items and files by permit_id
    const itemsByPermit = sortLines(itemsResult.data as any[], "item_id", "item_id").reduce((acc: any, item: any) => {
      const pid = item.permit_id
      if (!acc[pid]) acc[pid] = []
      acc[pid].push(item)
      return acc
    }, {})

    const filesByPermit = (filesResult.data || []).reduce((acc: any, file: any) => {
      const pid = file.permit_id
      if (!acc[pid]) acc[pid] = []
      acc[pid].push(file)
      return acc
    }, {})

    // Map permits with their items and files
    const permitsWithItems = (permits || []).map((permit: any) => {
      const items = itemsByPermit[permit.permit_id] || []
      const files = filesByPermit[permit.permit_id] || []

      return {
        id: permit.permit_id.toString(),
        permitNo: permit.permit_no,
        salesOrderId: permit.sales_order_id?.toString(),
        soNumber: permit.sales_orders?.so_number,
        soTotal: permit.sales_orders?.total,
        soStatus: permit.sales_orders?.status,
        fulfillmentStatus: permit.sales_orders?.fulfillment_status,
        paymentActive: permit.sales_orders?.payment_active,
        customerId: permit.customer_id?.toString(),
        customerName: permit.customers?.customer_name,
        customerPhone: permit.customers?.phone,
        customerAddress: permit.customers?.address,
        customerCity: permit.customers?.city,
        customerCountry: permit.customers?.country,
        invoiceId: permit.invoice_id ? permit.invoice_id.toString() : null,
        recipientName: permit.recipient_name || permit.sales_orders?.delivery_contact_name || permit.customers?.customer_name,
        recipientPhone: permit.recipient_phone || permit.sales_orders?.delivery_contact_phone || permit.customers?.phone,
        deliveryAddress: permit.delivery_address || permit.sales_orders?.delivery_address || permit.customers?.address,
        driverName: permit.driver_name,
        courierId: permit.courier_id?.toString(),
        status: permit.status,
        rejectionReason: permit.rejection_reason,
        // sent back to shipping for a new signed upload (lib/dp-transitions.ts SEND_BACK_TO_SHIPPING)
        needsReupload: needsReupload(permit),
        reuploadReason: needsReupload(permit) ? permit.reupload_reason || permit.rejection_reason || null : null,
        printedAt: permit.printed_at,
        printedBy: permit.printed_by,
        outForDeliveryAt: permit.out_for_delivery_at,
        outForDeliveryBy: permit.out_for_delivery_by,
        submittedSignedAt: permit.submitted_signed_at,
        submittedSignedBy: permit.submitted_signed_by,
        approvedAt: permit.approved_at,
        approvedBy: permit.approved_by,
        rejectedAt: permit.rejected_at,
        rejectedBy: permit.rejected_by,
        createdBy: permit.created_by,
        createdAt: permit.created_at,
        updatedAt: permit.updated_at,
        returnedQuantity: 0, // Will be populated below after fetching returns
        quotationRequest: permit.sales_orders?.quotation_request_number
          ? {
              qrNumber: permit.sales_orders.quotation_request_number,
              fileName: permit.sales_orders.quotation_request_file_name,
              filePath: permit.sales_orders.quotation_request_file_path,
              uploadedAt: permit.sales_orders.quotation_request_uploaded_at,
            }
          : null,
        items: items.map((item: any) => ({
          id: item.item_id?.toString(),
          permitId: item.permit_id?.toString(),
          productId: item.product_id?.toString(),
          itemNameSnapshot: item.item_name_snapshot,
          skuSnapshot: item.sku_snapshot,
          unitSnapshot: item.unit_snapshot,
          quantity: item.quantity,
          unitPrice: item.unit_price,
          unitCost: item.unit_cost ?? item.unit_price ?? null,
          total: item.total,
          warehouseId: item.warehouse_id,
          allocatedQuantity: item.allocated_quantity,
          allocationNotes: item.allocation_notes,
          supplierId: item.supplier_id?.toString() || "",
          supplierName: item.suppliers?.supplier_name || item.outsourced_name || "",
          outsourcedName: item.outsourced_name || "",
        })),
        files: files.map((file: any) => ({
          id: file.file_id?.toString(),
          permitId: file.permit_id?.toString(),
          fileType: file.file_type,
          fileUrl: file.file_url,
          fileName: file.file_name,
          uploadedBy: file.uploaded_by,
          uploadedAt: file.uploaded_at,
          notes: file.notes,
        })),
      }
    })

    // Returned quantities (Batch 2): valid = non-rejected returns whose permit_id is this delivery permit's id.
    // Historical "RET-<timestamp>" returns carry no permit link and are intentionally not counted.
    let returnLines: Awaited<ReturnType<typeof loadReturnLines>> = []
    try {
      returnLines = await loadReturnLines(supabase, permitIds)
    } catch (returnsError: any) {
      console.error("Delivery Permits GET: could not load returns (showing 0 returned):", returnsError?.message)
    }
    const returnedTotals = returnedTotalsByPermit(returnLines)

    // Where each line comes from (warehouse / direct from the supplier) and the next steps the server allows (owner
    // rule, 2026-11-22: warehouse preparation before shipping). A failed read shows every line as warehouse (the safe side).
    let namesBySo = new Map<number, Set<string>>()
    try {
      namesBySo = await warehouseNamesBySo(supabase, (permits || []).map((p: any) => Number(p.sales_order_id)).filter(Boolean))
    } catch (routeError: any) {
      console.error("Delivery Permits GET: could not read the stored outsourced items:", routeError?.message)
    }
    const rawById = new Map((permits || []).map((p: any) => [Number(p.permit_id), p]))

    const finalPermits = permitsWithItems.map((permit: any) => {
      const permitNumericId = Number(permit.id)
      const keyed = (permit.items || []).map((item: any) => ({
        key: lineKey(item.productId ? Number(item.productId) : null, item.itemNameSnapshot),
        quantity: Number(item.quantity) || 0,
      }))
      const net = netLineQuantities(keyed, returnedByKey(returnLines, { permitId: permitNumericId }))
      const raw: any = rawById.get(permitNumericId) || {}
      const names = namesBySo.get(Number(raw.sales_order_id)) || null
      const routes = (permit.items || []).map((item: any) =>
        names ? lineRoute({ product_id: item.productId, item_name_snapshot: item.itemNameSnapshot, warehouse_id: item.warehouseId }, names) : "warehouse",
      )
      const needsWarehouse = needsPreparation(routes)
      return {
        ...permit,
        returnedQuantity: returnedTotals.get(permitNumericId) || 0,
        allocatedAt: raw.allocated_at ?? null,
        needsPreparation: needsWarehouse,
        prepared: isPrepared(raw),
        directFromSupplier: routes.length > 0 && !needsWarehouse,
        nextActions: allowedDpActions(raw, needsWarehouse),
        items: (permit.items || []).map((item: any, idx: number) => ({
          ...item,
          returnedQuantity: keyed[idx].quantity - net[idx],
          deliveryRoute: routes[idx],
        })),
      }
    })

    // an approved permit of an invoice that is open for correction can be corrected (Correct and reissue)
    let corrections = new Map<number, string | null>()
    try {
      corrections = await openCorrectionsByPermit(supabase, finalPermits.filter((p: any) => p.status === "APPROVED").map((p: any) => Number(p.id)))
    } catch (correctionError: any) {
      console.error("Delivery Permits GET: could not read open corrections:", correctionError?.message)
    }

    return NextResponse.json(finalPermits.map((p: any) => ({ ...p, openCorrection: corrections.has(Number(p.id)) ? { invoiceNumber: corrections.get(Number(p.id)) ?? null } : null })))
  } catch (error: any) {
    console.error("Delivery Permits GET error:", error)
    return NextResponse.json({ error: error.message || "Failed to fetch delivery permits" }, { status: 500 })
  }
}

// POST - Create a new delivery permit (auto-generated when SO is created)
export async function POST(request: NextRequest) {
  try {
    const supabase = createAdminClient()
    const body = await request.json()

    const { salesOrderId, customerId, recipientName, recipientPhone, deliveryAddress, items, createdBy } = body
    // Optional DP number typed by the person (lib/doc-number.ts); empty = the next automatic number.
    const manual = cleanManualNumber(body.manualNumber)
    if (!manual.ok) return badNumberResponse(manual.error)

    // Server-side quantity cap: per stock line (product), quantity on non-rejected permits may not exceed the SO line.
    // Outsourced lines are not capped (the browser does not cap them and their names are not a reliable key).
    if (items && items.length > 0) {
      const soIdNum = Number.parseInt(salesOrderId)
      const { data: soLines } = await supabase.from("sales_order_items").select("product_id, quantity").eq("so_id", soIdNum)
      const ordered = new Map<string, number>()
      for (const l of soLines || []) {
        if (!l.product_id) continue
        const k = lineKey(l.product_id, null)
        ordered.set(k, (ordered.get(k) || 0) + (Number(l.quantity) || 0))
      }
      const used = new Map<string, number>()
      const { data: openPermits } = await supabase
        .from("delivery_permits")
        .select("permit_id")
        .eq("sales_order_id", soIdNum)
        .neq("status", "REJECTED")
      const openIds = (openPermits || []).map((p: any) => p.permit_id)
      if (openIds.length > 0) {
        const { data: prior } = await supabase.from("delivery_permit_items").select("product_id, quantity").in("permit_id", openIds)
        for (const it of prior || []) {
          if (!it.product_id) continue
          const k = lineKey(it.product_id, null)
          used.set(k, (used.get(k) || 0) + (Number(it.quantity) || 0))
        }
        // A returned / refused quantity is not with the customer: it may go out again on a new permit.
        for (const [k, qty] of returnedByKey(await loadReturnLines(supabase, openIds))) {
          if (used.has(k)) used.set(k, Math.max(0, (used.get(k) || 0) - qty))
        }
      }
      const requested = new Map<string, number>()
      for (const it of items) {
        const pid = it.productId ? Number.parseInt(it.productId) : null
        if (!pid) continue
        const k = lineKey(pid, null)
        requested.set(k, (requested.get(k) || 0) + (Number(it.quantity) || 0))
      }
      const over: any[] = []
      for (const [k, qty] of requested) {
        if (!ordered.has(k)) continue
        const orderedQty = ordered.get(k) || 0
        const already = used.get(k) || 0
        if (already + qty > orderedQty) {
          over.push({ productId: Number(k.slice(2)), ordered: orderedQty, alreadyOnPermits: already, requested: qty, remaining: Math.max(0, orderedQty - already) })
        }
      }
      if (over.length > 0) {
        return NextResponse.json(
          { error: "The requested quantity exceeds what is left on the sales order.", code: "DP_OVER_QUANTITY", lines: over },
          { status: 409 },
        )
      }
    }

    // Permit number: the typed one, or the next number of the permit book (DP-3558 onwards; owner, 2026-11-24). A clash
    // with a typed number moves on to the next free number (insertWithNumber).
    let skip = 0
    const nextPermitNumber = async () => {
      const { data: allPermits, error: lastPermitError } = await withRetry(() => supabase.from("delivery_permits").select("permit_no"))
      if (lastPermitError) console.error("Error fetching last permit:", lastPermitError)
      return nextDpBookNumber((allPermits || []).map((p: any) => p.permit_no), skip++)
    }

    // Create the permit
    const created = await insertWithNumber<any>(manual.value, nextPermitNumber, (permitNo) =>
      withRetry(() =>
        supabase
          .from("delivery_permits")
          .insert({
            permit_no: permitNo,
            sales_order_id: Number.parseInt(salesOrderId),
            customer_id: customerId ? Number.parseInt(customerId) : null,
            recipient_name: recipientName,
            recipient_phone: recipientPhone,
            delivery_address: deliveryAddress,
            status: "DRAFT",
            created_by: null, // Set to null instead of user ID to avoid FK constraint
          })
          .select()
          .single(),
      ),
    )
    if (!created.ok && created.reason === "taken") return numberTakenResponse(created.number)
    const permit: any = created.ok ? created.data : null
    const permitError = created.ok ? null : created.reason === "error" ? created.error : { message: "Could not number the permit" }
    const permitNo = created.ok ? created.number : ""

    if (permitError) {
      console.error("Delivery Permit creation error:", permitError.message)
      return NextResponse.json({ error: permitError.message }, { status: 409 })
    }

    // Create permit items (snapshot of SO items)
    if (items && items.length > 0) {
      
      const permitItems = items.map((item: any) => ({
        permit_id: permit.permit_id,
        product_id: item.productId ? Number.parseInt(item.productId) : null,
        item_name_snapshot: item.productName || item.itemNameSnapshot,
        sku_snapshot: item.sku || item.skuSnapshot,
        unit_snapshot: item.unit || item.unitSnapshot,
        quantity: item.quantity,
        unit_price: item.unitPrice,
        total: item.total,
        supplier_id: item.supplierId ? Number.parseInt(item.supplierId) : null,
        outsourced_name: item.supplierName || null, // Store supplier name here (item name is in item_name_snapshot)
      }))


      const { error: itemsError } = await withRetry(() => supabase.from("delivery_permit_items").insert(permitItems))

      if (itemsError) {
        console.error("Delivery Permit items error:", itemsError)
      }
    }

    // Update sales order fulfillment status to PENDING only if it's the first DP
    // Do NOT reset payment_active - it should only be managed by the accountant approval flow
    const { data: existingPermits } = await supabase
      .from("delivery_permits")
      .select("permit_id")
      .eq("sales_order_id", Number.parseInt(salesOrderId))
      .neq("permit_id", permit.permit_id)
    
    // Only update fulfillment if this is the first DP or SO hasn't been delivered yet
    const isFirstDP = !existingPermits || existingPermits.length === 0
    const soFulfillmentUpdate: any = { fulfillment_status: "PENDING" }
    if (isFirstDP) {
      soFulfillmentUpdate.payment_active = false
    }
    await withRetry(() =>
      supabase
        .from("sales_orders")
        .update(soFulfillmentUpdate)
        .eq("so_id", Number.parseInt(salesOrderId)),
    )

    if (items && items.length > 0) {
      for (const item of items) {
        if (item.productId) {
          // Get current inventory
          const { data: invData } = await supabase
            .from("inventory")
            .select("quantity")
            .eq("product_id", Number.parseInt(item.productId))
            .single()

          if (invData) {
            // Note: pending_outbound column doesn't exist in inventory table
            // The quantity field tracks the actual stock
          }
        }
      }
    }

    // Made from the CEO's request (owner 2026-12-30, lib/dp-requests.ts): the request closes with this permit. Only an
    // open request of this same order; a request that is gone or closed changes nothing, the permit stays.
    // Items that could not go yet keep the request open for them (owner 2027-01-02, "2 ok"; lib/dp-requests.ts).
    const dpRequestId = parsePositiveId(body.dpRequestId == null ? null : String(body.dpRequestId))
    if (dpRequestId !== null) {
      try {
        const soIdNum = Number.parseInt(salesOrderId)
        const { data: open } = await supabase.from(DP_REQUESTS).select("request_id, items").eq("request_id", dpRequestId).eq("so_id", soIdNum).eq("status", "open").maybeSingle()
        if (open) {
          const { data: soLines } = await supabase.from("sales_order_items").select("so_item_id, product_id, outsourced_name, products(product_name)").eq("so_id", soIdNum)
          const left = leftAfterPermit(
            Array.isArray(open.items) ? open.items : [],
            (soLines || []).map((l: any) => ({ so_item_id: Number(l.so_item_id), product_id: l.product_id ? Number(l.product_id) : null, name: l.products?.product_name || l.outsourced_name || "" })),
            (items || []).map((i: any) => ({ productId: i.productId, name: i.productName || i.itemNameSnapshot, quantity: i.quantity })),
          )
          const change = left.length ? { items: left } : { status: "done", permit_id: permit.permit_id, done_at: new Date().toISOString() }
          const saved = await supabase.from(DP_REQUESTS).update(change).eq("request_id", dpRequestId).eq("status", "open")
          if (saved.error) console.error("Delivery permit: could not update its request:", saved.error.message || saved.error)
        }
      } catch (e: any) {
        console.error("Delivery permit: could not update its request:", e?.message || e)
      }
    }

    // Log workflow event
    await withRetry(() =>
      supabase.from("workflow_events").insert({
        entity_type: "DELIVERY_PERMIT",
        entity_id: permit.permit_id,
        event_type: "CREATED",
        new_value: "DRAFT",
        performed_by: null, // Set to null instead of user ID to avoid FK constraint
        notes: `Delivery permit ${permitNo} created for SO ${salesOrderId}`,
      }),
    )

    return NextResponse.json({
      id: permit.permit_id.toString(),
      permitNo: permit.permit_no,
      status: permit.status,
      message: "Delivery permit created successfully",
    })
  } catch (error) {
    console.error("Delivery Permit POST exception:", error)
    return NextResponse.json({ error: "Failed to create delivery permit" }, { status: 500 })
  }
}

// PUT - Update permit status
// Actions that set a status other than APPROVED; refused when the permit is already APPROVED.
const APPROVED_LOCKED_ACTIONS = ["REJECT", "ALLOCATE_WAREHOUSES", "MARK_READY_FOR_PICKUP", "MARK_PRINTED", "MARK_OUT_FOR_DELIVERY", "MARK_SUBMITTED_SIGNED", "SEND_BACK_TO_SHIPPING"]

export async function PUT(request: NextRequest) {
  try {
    const supabase = createAdminClient()
    const body = await request.json()


    const {
      permitId,
      action,
      userId: bodyUserId,
      rejectionReason,
      recipientName,
      recipientPhone,
      deliveryAddress,
      driverName,
      courierId,
    } = body
    const userId = actorOr(request, bodyUserId)
    // The *_by columns are numbers pointing at users.user_id; approved_by_user_id is a login (auth) uuid. A value that
    // is neither a known user nor a uuid is left empty instead of making the whole save fail (owner report,
    // 2026-11-12: approving failed with "invalid input syntax for type uuid: \"6\"").
    const actorId = await knownUserId(supabase, userId)
    const actorUuid = asUuid(userId)

    // Get current permit with sales order data
    const { data: currentPermit, error: fetchError } = await withRetry(() =>
      supabase
        .from("delivery_permits")
        .select(
          "*, sales_orders(so_id, so_number, customer_id, total, payment_type, payment_terms, installments, down_payment_amount, down_payment_percent, remaining_amount, remaining_installment_months, payment_start_date, monthly_amount, schedule_entries, schedule_mode, down_payment_due_date)",
        )
        .eq("permit_id", Number.parseInt(permitId))
        .single(),
    )

    if (fetchError || !currentPermit) {
      console.error("Delivery Permits PUT - Permit not found:", JSON.stringify(fetchError))
      return NextResponse.json({ error: "Permit not found" }, { status: 404 })
    }


    // Approving a permit deducts stock and nothing gives it back, so an APPROVED permit must not be moved to an
    // earlier status (REJECT included). UPDATE_DETAILS and a repeat APPROVE do not change the status backwards.
    if (currentPermit.status === "APPROVED" && APPROVED_LOCKED_ACTIONS.includes(action)) {
      return NextResponse.json(
        { error: "This delivery permit is already approved and its stock has been deducted, so it cannot be changed back.", code: "DP_ALREADY_APPROVED" },
        { status: 409 },
      )
    }

    if (!isAllowedDpTransition(currentPermit.status, action)) {
      return NextResponse.json(
        {
          error: `Action ${action} is not allowed on a delivery permit in status ${currentPermit.status}.`,
          errorAr: `هذه الخطوة غير مسموحة لإذن التسليم في حالته الحالية (${currentPermit.status}).`,
          code: "DP_INVALID_TRANSITION",
          from: currentPermit.status,
          action,
        },
        { status: 409 },
      )
    }

    // Warehouse preparation before shipping (owner rule, 2026-11-22; lib/dp-transitions.ts): only a permit whose lines
    // all come straight from the supplier may skip it.
    if (action === "MARK_READY_FOR_PICKUP" || action === "MARK_OUT_FOR_DELIVERY") {
      let routes: Awaited<ReturnType<typeof permitLineRoutes>>
      try {
        routes = await permitLineRoutes(supabase, currentPermit)
      } catch (routeError: any) {
        console.error("Delivery Permits PUT - could not read where the permit lines come from:", routeError?.message)
        return NextResponse.json({ error: "Could not read the permit items. Nothing was changed.", errorAr: "تعذّرت قراءة أصناف الإذن. لم يتغيّر شيء." }, { status: 500 })
      }
      const refusal = preparationRefusal(currentPermit, action, needsPreparation(routes))
      if (refusal) return NextResponse.json({ ...refusal, from: currentPermit.status, action }, { status: 409 })
    }

    const updates: any = { updated_at: new Date().toISOString() }
    let newStatus = currentPermit.status
    const soUpdates: any = {}
    // Batch 4E-stock: stock taken out of inventory by this APPROVE (undone if the permit cannot be approved).
    let stockMoves: StockMove[] = []
    // APPROVE: the idempotency key to complete once the permit update has succeeded.
    let approvalKey: string | null = null

    switch (action) {
      case "UPDATE_DETAILS":
        if (recipientName) updates.recipient_name = recipientName
        if (recipientPhone) updates.recipient_phone = recipientPhone
        if (deliveryAddress) updates.delivery_address = deliveryAddress
        break

      case "ALLOCATE_WAREHOUSES":
        // Save warehouse allocations for each item
        // A line split across warehouses becomes one line per warehouse (lib/dp-allocate.ts), so APPROVE deducts each
        // share from its own warehouse. Every allocation is checked against THIS permit's lines before anything is
        // written, and a failed write stops here without moving the permit on.
        const { allocations, notes } = body
        if (allocations && Array.isArray(allocations)) {
          const { data: permitLines, error: linesError } = await supabase
            .from("delivery_permit_items")
            .select("*")
            .eq("permit_id", currentPermit.permit_id)
          if (linesError) {
            return NextResponse.json({ error: "Could not read the permit items. Nothing was changed." }, { status: 500 })
          }
          const planned = planAllocation(permitLines || [], allocations, notes || null)
          if (!planned.ok) return NextResponse.json({ error: planned.error, code: "INVALID_ALLOCATION" }, { status: 400 })
          for (const { itemId, patch } of planned.plan.updates) {
            const { error: allocError } = await supabase
              .from("delivery_permit_items")
              .update(patch)
              .eq("item_id", itemId)
              .eq("permit_id", currentPermit.permit_id)
            if (allocError) {
              console.error("Error updating item allocation:", allocError)
              return NextResponse.json({ error: "Could not save the warehouse allocation. Please try again." }, { status: 500 })
            }
          }
          if (planned.plan.inserts.length > 0) {
            const { error: splitError } = await supabase.from("delivery_permit_items").insert(planned.plan.inserts)
            if (splitError) {
              console.error("Error saving split allocation lines:", splitError)
              return NextResponse.json(
                { error: "Could not save the split across warehouses. Open the allocation again and re-save it." },
                { status: 500 },
              )
            }
          }
        }
        updates.allocated_at = new Date().toISOString()
        updates.allocated_by = actorId
        if (body.readyForPickup === true) {
          // one-step prepare (owner, 2026-12-12: one person prepares and hands over): choosing the warehouses also
          // makes the permit ready for pickup, in the same permit write as MARK_READY_FOR_PICKUP would make
          newStatus = "READY_FOR_PICKUP"
          updates.printed_at = updates.allocated_at
          updates.printed_by = actorId
          soUpdates.fulfillment_status = "READY_FOR_PICKUP"
          soUpdates.status = "ready_for_delivery"
        } else {
          newStatus = "READY_FOR_SHIPMENT"
          soUpdates.fulfillment_status = "READY_FOR_SHIPMENT"
        }
        updates.status = newStatus
        break

      case "MARK_READY_FOR_PICKUP":
        newStatus = "READY_FOR_PICKUP"
        updates.status = newStatus
        updates.printed_at = new Date().toISOString()
        updates.printed_by = actorId
        soUpdates.fulfillment_status = "READY_FOR_PICKUP"
        soUpdates.status = "ready_for_delivery"
        break

      case "MARK_PRINTED":
        newStatus = "PRINTED"
        updates.status = newStatus
        updates.printed_at = new Date().toISOString()
        updates.printed_by = actorId
        break

      case "MARK_OUT_FOR_DELIVERY":
        newStatus = "OUT_FOR_DELIVERY"
        updates.status = newStatus
        updates.out_for_delivery_at = new Date().toISOString()
        updates.out_for_delivery_by = actorId
        if (driverName) {
          updates.driver_name = driverName
        }
        if (courierId && courierId !== "none" && !isNaN(Number(courierId))) {
          const empId = Number.parseInt(courierId)
          updates.assigned_employee_id = empId
          // Also set courier_id for backward compatibility (FK constraint removed)
          updates.courier_id = empId
        }
        soUpdates.fulfillment_status = "OUT_FOR_DELIVERY"
        break

    case "MARK_SUBMITTED_SIGNED": {
      // the photos the shipping user ticked to send (lib/dp-signed-choice.ts); checked before anything changes
      const chosen = chosenFileIds(body.signedFileIds)
      if (chosen === "bad") {
        return NextResponse.json({ error: "Choose at least one signed photo to send.", errorAr: "اختر صورة موقّعة واحدة على الأقل للإرسال." }, { status: 400 })
      }
      const choice = chosen ? await planSignedChoice(supabase, Number.parseInt(permitId), chosen) : null
      if (choice && !choice.ok) return NextResponse.json({ error: choice.error, errorAr: choice.errorAr }, { status: choice.status })
      // Owner rule, 2026-11-12: the customer signed, so the goods have left: the stock goes out NOW (approval then
      // only confirms it and never takes it twice). Same guarded deduction as approval used: a refusal changes nothing.
      const deduction = await deductStockForPermit(supabase, currentPermit)
      if (!deduction.ok) {
        const body = { ...deduction.body, error: String(deduction.body.error || "").replace(/the permit was not approved/gi, "the permit was not marked signed") }
        return NextResponse.json(body, { status: deduction.status })
      }
      if (deduction.state === "deducted") stockMoves = deduction.moves
      if (chosen && choice?.ok && !(await applySignedChoice(supabase, Number.parseInt(permitId), chosen, choice.unused))) {
        console.error("Delivery Permits PUT - the signed photo choice was not saved")
      }
      newStatus = "SUBMITTED_SIGNED"
      updates.status = newStatus
      updates.submitted_signed_at = new Date().toISOString()
      updates.submitted_signed_by = actorId
      // a re-upload after "sent back to shipping": the permit is no longer waiting for one
      if (currentPermit.rejection_reason) updates.rejection_reason = null

      // Only mark the SO as delivered once every line item's ordered quantity has been
      // covered by delivered permits — a single delivered DP does not mean the whole SO shipped.
      if (currentPermit.sales_order_id) {
        const fullyDelivered = await isSOFullyDelivered(
          supabase,
          currentPermit.sales_order_id,
          Number.parseInt(permitId),
          newStatus,
        )

        if (fullyDelivered) {
          soUpdates.status = "delivered"
          soUpdates.fulfillment_status = "DELIVERED"
        } else {
          soUpdates.fulfillment_status = "PARTIALLY_DELIVERED"
        }
      }
      break
    }

      case "APPROVE":
        const dpApprovalKey = generateDPApprovalIdempotencyKey(Number.parseInt(permitId))

        const idempotencyCheck = await checkIdempotency(
          "dp_approval",
          dpApprovalKey,
          "delivery_permits",
          Number.parseInt(permitId),
          userId,
        )

        if (!idempotencyCheck.success) {
          if (idempotencyCheck.isRetry) {
            return NextResponse.json({
              message: "Delivery permit has already been approved",
              isDuplicate: true,
            })
          }
          return NextResponse.json({ error: idempotencyCheck.error }, { status: 400 })
        }

        try {
          newStatus = "APPROVED"
          updates.status = newStatus
          updates.approved_at = new Date().toISOString()
          updates.approved_by = actorId
          updates.approved_by_user_id = actorUuid
          updates.approval_processing = true

          // Activate payment plan when FIRST DP is approved, but only mark SO as delivered when ALL DPs are delivered
          soUpdates.payment_active = true
          soUpdates.payment_activated_at = new Date().toISOString()
          
          // Only mark the SO as delivered once every line item's ordered quantity has been
          // covered by delivered permits — a single approved DP does not mean the whole SO shipped.
          if (currentPermit.sales_order_id) {
            const fullyDelivered = await isSOFullyDelivered(
              supabase,
              currentPermit.sales_order_id,
              Number.parseInt(permitId),
              newStatus,
            )

            if (fullyDelivered) {
              soUpdates.fulfillment_status = "DELIVERED"
              soUpdates.status = "delivered"
            } else {
              soUpdates.fulfillment_status = "PARTIALLY_DELIVERED"
            }
          }


          if (currentPermit.sales_order_id) {
            const { data: soData, error: soError } = await withRetry(() =>
              supabase
                .from("sales_orders")
                .select(
                  "so_id, so_number, customer_id, total, payment_type, payment_terms, installments, down_payment_amount, down_payment_percent, remaining_amount, remaining_installment_months, payment_start_date, monthly_amount, schedule_entries, schedule_mode, down_payment_due_date",
                )
                .eq("so_id", currentPermit.sales_order_id)
                .single(),
            )

            if (soError) {
              console.error("Delivery Permits PUT - Failed to fetch SO:", soError.message)
            } else if (soData) {
              // NOTE: AR Invoice creation has been removed from here.
              // Invoices should only be created manually by the accountant 
              // through the Accounts Receivable module using "Create from DPs" button.
            }
          }

          // Batch 4E-stock: stock is DEDUCTED when the permit is approved (it was on hold since the SO was approved).
          // Done last, right before the status change, so a refusal changes nothing. A permit that is already
          // APPROVED (including every permit approved before this change) is never deducted (again).
          if (currentPermit.status !== "APPROVED") {
            const deduction = await deductStockForPermit(supabase, currentPermit)
            if (!deduction.ok) {
              await completeIdempotency("dp_approval", dpApprovalKey, false, deduction.body.error)
              return NextResponse.json(deduction.body, { status: deduction.status })
            }
            if (deduction.state === "deducted") stockMoves = deduction.moves
          }

          // The approval is marked done only after the permit row is saved (below), so a failed save can be retried.
          approvalKey = dpApprovalKey
          updates.approval_processing = false
        } catch (error: any) {
          if (stockMoves.length > 0) await abortDeduction(supabase, currentPermit, stockMoves, error.message)
          await completeIdempotency("dp_approval", dpApprovalKey, false, error.message)
          updates.approval_processing = false
          throw error
        }
        break

      case "REJECT":
        newStatus = "REJECTED"
        updates.status = newStatus
        updates.rejected_at = new Date().toISOString()
        {
          // rejected_by is an FK to users.user_id: only record it when that user exists (the role picker sends ids that may not)
          const rejectedBy = userId ? Number.parseInt(userId) : Number.NaN
          if (Number.isInteger(rejectedBy)) {
            const { data: rejector } = await supabase.from("users").select("user_id").eq("user_id", rejectedBy).limit(1)
            if (rejector && rejector.length > 0) updates.rejected_by = rejectedBy
          }
        }
        updates.rejection_reason = rejectionReason
        // A permit that was already signed may have been what made the SO "delivered": once it is rejected the SO is
        // no longer fully delivered, so take the SO back (status only if it was delivered) instead of leaving it stale.
        if (currentPermit.status === "SUBMITTED_SIGNED" && currentPermit.sales_order_id) {
          const stillDelivered = await isSOFullyDelivered(
            supabase,
            currentPermit.sales_order_id,
            Number.parseInt(permitId),
            "REJECTED",
          )
          if (!stillDelivered) {
            const { data: soRows } = await supabase
              .from("sales_orders")
              .select("status")
              .eq("so_id", currentPermit.sales_order_id)
              .limit(1)
            if (soRows?.[0]?.status === "delivered") soUpdates.status = "ready_for_delivery"
            const { data: otherPermits } = await supabase
              .from("delivery_permits")
              .select("permit_id, status")
              .eq("sales_order_id", currentPermit.sales_order_id)
            const anyOtherDelivered = (otherPermits || []).some(
              (p: any) => p.permit_id !== Number.parseInt(permitId) && DP_DELIVERED_STATUSES.includes(p.status),
            )
            soUpdates.fulfillment_status = anyOtherDelivered ? "PARTIALLY_DELIVERED" : "READY_FOR_PICKUP"
          }
        }
        break

      case "SEND_BACK_TO_SHIPPING": {
        // Wrong / unclear signed upload (owner rule, 2026-11-24): the permit goes back to shipping as "re-upload
        // needed" (OUT_FOR_DELIVERY, its lines kept, the reason shown to shipping) and, once uploaded again, to approval.
        // Also for a permit already REJECTED for that reason (DP-2026-0005), as long as it is not on an invoice.
        const reason = String(body.reason ?? rejectionReason ?? "").trim()
        if (!reason) {
          return NextResponse.json(
            { error: "Write why the upload is sent back (wrong / unclear photo, ...).", errorAr: "اكتب سبب إرجاع الرفع (صورة خاطئة / غير واضحة ...).", code: "REASON_REQUIRED" },
            { status: 400 },
          )
        }
        const rolesHeader = request.headers.get("x-mm-roles")
        if (rolesHeader !== null) {
          const roles = rolesHeader.split(",").map((r) => r.trim())
          if (!roles.some((r) => (SEND_BACK_ROLES as readonly string[]).includes(r))) {
            return NextResponse.json(
              { error: "Only the accountant, the CEO or an admin can send a permit back to shipping.", errorAr: "إرجاع الإذن لفريق الشحن للمحاسب أو المدير التنفيذي أو المسؤول فقط.", code: "FORBIDDEN" },
              { status: 403 },
            )
          }
        }
        if (currentPermit.status === "REJECTED") {
          let invoiced: boolean
          try {
            invoiced = await permitInvoiced(supabase, currentPermit.permit_id)
          } catch (invoiceError: any) {
            console.error("Delivery Permits PUT - could not check the invoices:", invoiceError?.message)
            return NextResponse.json({ error: "Could not check whether this permit was invoiced. Nothing was changed.", errorAr: "تعذّر التحقق من فوترة الإذن. لم يتغيّر شيء." }, { status: 500 })
          }
          if (invoiced) {
            return NextResponse.json(
              {
                error: `${currentPermit.permit_no || "This permit"} is already on an invoice, so it cannot be sent back to shipping.`,
                errorAr: `${currentPermit.permit_no || "هذا الإذن"} عليه فاتورة بالفعل، فلا يمكن إرجاعه لفريق الشحن.`,
                code: "DP_INVOICED",
              },
              { status: 409 },
            )
          }
        }
        newStatus = "OUT_FOR_DELIVERY"
        updates.status = newStatus
        updates.rejection_reason = reason
        updates.submitted_signed_at = null
        if (currentPermit.sales_order_id) {
          const stillDelivered = await isSOFullyDelivered(supabase, currentPermit.sales_order_id, Number.parseInt(permitId), newStatus)
          if (!stillDelivered) {
            const { data: soRows } = await supabase.from("sales_orders").select("status").eq("so_id", currentPermit.sales_order_id).limit(1)
            if (soRows?.[0]?.status === "delivered") soUpdates.status = "ready_for_delivery"
            const { data: otherPermits } = await supabase.from("delivery_permits").select("permit_id, status").eq("sales_order_id", currentPermit.sales_order_id)
            const anyOtherDelivered = (otherPermits || []).some(
              (p: any) => p.permit_id !== Number.parseInt(permitId) && DP_DELIVERED_STATUSES.includes(p.status),
            )
            soUpdates.fulfillment_status = anyOtherDelivered ? "PARTIALLY_DELIVERED" : "OUT_FOR_DELIVERY"
          }
        }
        break
      }

      default:
        return NextResponse.json({ error: "Invalid action" }, { status: 400 })
    }

    // Update permit, only while it still has the status this request read (BIZ-S-001): an approve and a reject
    // that race end with exactly one of them applied.
    let updatedPermit: any
    let updateError: any
    try {
      const result = await withRetry(() =>
        supabase
          .from("delivery_permits")
          .update(updates)
          .eq("permit_id", Number.parseInt(permitId))
          .eq("status", currentPermit.status)
          .select(),
      )
      updatedPermit = Array.isArray(result.data) ? result.data[0] : result.data
      updateError = result.error
    } catch (thrown: any) {
      updateError = { message: thrown?.message || "Failed to update delivery permit" }
    }

    if (!updateError && !updatedPermit) {
      // 0 rows: someone else changed the permit since it was read. Nothing of this request is kept.
      const { data: latest } = await supabase.from("delivery_permits").select("status").eq("permit_id", Number.parseInt(permitId)).maybeSingle()
      const nowStatus = latest?.status ?? "deleted"
      const message = `This permit was changed by someone else (now ${nowStatus}). Reload.`
      if (approvalKey) await completeIdempotency("dp_approval", approvalKey, false, message)
      if (stockMoves.length > 0) {
        const restored = await abortDeduction(supabase, currentPermit, stockMoves, message)
        if (!restored) {
          return NextResponse.json(
            { error: `${message} The stock taken for this approval could not be fully put back: contact an administrator.`, code: "DP_STATUS_CHANGED" },
            { status: 409 },
          )
        }
      }
      return NextResponse.json({ error: message, code: "DP_STATUS_CHANGED", status: nowStatus }, { status: 409 })
    }

    if (updateError) {
      console.error("Delivery Permit update error:", updateError)
      if (approvalKey) await completeIdempotency("dp_approval", approvalKey, false, updateError.message)
      if (stockMoves.length > 0) {
        const restored = await abortDeduction(supabase, currentPermit, stockMoves, updateError.message)
        return NextResponse.json(
          {
            error: restored
              ? `${updateError.message}. The permit was not approved and the stock was put back.`
              : `${updateError.message}. The permit was not approved but the stock could not be fully put back: contact an administrator.`,
          },
          { status: 500 },
        )
      }
      return NextResponse.json({ error: updateError.message }, { status: 500 })
    }
    if (stockMoves.length > 0) await finishDeduction(supabase, currentPermit, stockMoves, userId)
    if (approvalKey) await completeIdempotency("dp_approval", approvalKey, true)
    // A signed permit took its stock when it was signed: rejecting it puts exactly that stock back.
    let stockPutBack: boolean | undefined
    if (action === "REJECT" && currentPermit.status === "SUBMITTED_SIGNED") {
      stockPutBack = await reverseDeduction(supabase, currentPermit, userId)
    }
    // Sent back to shipping: the permit is out for delivery again, so its stock is held, not out, until it is signed
    // again (the signing takes it once more). A permit sent back after a reject already had its stock put back.
    if (action === "SEND_BACK_TO_SHIPPING") {
      if (currentPermit.status === "SUBMITTED_SIGNED") {
        stockPutBack = await reverseDeduction(supabase, currentPermit, userId, "Signed upload sent back to shipping")
      }
      // optional columns (scripts/sql/2026-11-26-dp-not-received.sql): a missing column changes nothing
      const { error: flagError } = await supabase
        .from("delivery_permits")
        .update({ needs_reupload: true, reupload_reason: String(body.reason ?? rejectionReason ?? "").trim(), reupload_requested_at: new Date().toISOString() })
        .eq("permit_id", Number.parseInt(permitId))
      if (flagError) console.error("Delivery Permits PUT - re-upload flag not saved (column missing?):", flagError.message)
    }
    if (action === "MARK_SUBMITTED_SIGNED" && (currentPermit.rejection_reason || currentPermit.needs_reupload)) {
      const { error: flagError } = await supabase.from("delivery_permits").update({ needs_reupload: false }).eq("permit_id", Number.parseInt(permitId))
      if (flagError) console.error("Delivery Permits PUT - re-upload flag not cleared (column missing?):", flagError.message)
    }


    // Update sales order if needed
    if (Object.keys(soUpdates).length > 0 && currentPermit.sales_order_id) {
      const { error: soError } = await withRetry(() =>
        supabase.from("sales_orders").update(soUpdates).eq("so_id", currentPermit.sales_order_id),
      )
      if (soError) {
        console.error("Delivery Permits PUT - SO update error:", soError.message)
      } else {
      }
    }

    // Log workflow event
    await withRetry(() =>
      supabase.from("workflow_events").insert({
        entity_type: "DELIVERY_PERMIT",
        entity_id: Number.parseInt(permitId),
        event_type: action === "SEND_BACK_TO_SHIPPING" ? "SENT_BACK_TO_SHIPPING" : "STATUS_CHANGED",
        old_value: currentPermit.status,
        new_value: newStatus,
        performed_by: actorId,
        notes:
          action === "REJECT"
            ? `Rejected: ${rejectionReason}`
            : action === "SEND_BACK_TO_SHIPPING"
              ? `Sent back to shipping for a new signed upload: ${String(body.reason ?? rejectionReason ?? "").trim()}`
              : `Action: ${action}`,
      }),
    )

    return NextResponse.json({
      id: updatedPermit.permit_id.toString(),
      permitNo: updatedPermit.permit_no,
      status: updatedPermit.status,
      message:
        stockPutBack === false
          ? action === "SEND_BACK_TO_SHIPPING"
            ? "Permit sent back to shipping, but its stock could not be fully put back: contact an administrator."
            : "Permit rejected, but its stock could not be fully put back: contact an administrator."
          : action === "SEND_BACK_TO_SHIPPING"
            ? "Permit sent back to shipping for a new signed upload"
          : `Permit ${action.toLowerCase().replace(/_/g, " ")} successfully`,
      ...(stockPutBack === undefined ? {} : { stockPutBack }),
    })
  } catch (error) {
    console.error("Delivery Permit PUT exception:", error)
    return NextResponse.json({ error: "Failed to update delivery permit" }, { status: 500 })
  }
}
