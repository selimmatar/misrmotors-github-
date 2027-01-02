import { createAdminClient } from "@/lib/supabase/admin"
import { parsePositiveId } from "@/lib/parse-id"
import { cleanCustomerPo, orderPoLocked } from "@/lib/eta/customer-po"
import { withRetry } from "@/lib/supabase/rate-limit-handler"
import { NextResponse } from "next/server"
import { isCalendarDay, isSinglePayment, resolveInstallmentCount, toSalesOrderPaymentTerms } from "@/lib/payment-type"
import { DELIVERED_PERMIT_STATUSES, lineKey, loadReturnLines, returnedByKey, returnedTotalsByPermit } from "@/lib/return-lines"
import { checkSoStock, loadAvailability } from "@/lib/stock-hold"
import {
  applyTopUps,
  checkStoredPicks,
  fromStockLineFields,
  loadStoredRows,
  planEditPicks,
  reserveStoredPicks,
  type Reservation,
  type StoredPick,
  type TopUp,
} from "@/lib/outsourced-hold"
import { parseFromStock } from "@/lib/from-stock-line"
import { DP_DELIVERED_STATUSES, lineDeliveryStates } from "@/lib/delivery-status"
import {
  correctionPermitUpdates,
  markDeliveredIfComplete,
  reopenIfNotFullyDelivered,
  saveSoEditLines,
  syncSalesOrderNetTotal,
  validateSoEdit,
  withSoLineIds,
  type PermitLineUpdate,
} from "@/lib/so-edit"
import { refreshSoFulfilment } from "@/lib/goods-receiving"
import { badNumberResponse, cleanManualNumber, isUniqueViolation, numberTakenResponse } from "@/lib/doc-number"
import { orderCorrectionScope } from "@/lib/eta/correction"
import { hasLineOrderColumn, sortSoLines } from "@/lib/line-order"
import { choiceFromRow, cleanDelivery } from "@/lib/delivery-cost"


export const dynamic = "force-dynamic"

export async function GET() {
  try {

    const result = await withRetry(async () => {
      const supabase = createAdminClient()

      const { data: ordersData, error: ordersError } = await supabase
        .from("sales_orders")
        .select(`
          *,
          customers:customer_id (customer_name, phone, email),
          sales_order_items (
            *,
            products:product_id (product_name, sku),
            suppliers:supplier_id (supplier_id, supplier_name)
          ),
          delivery_permits (
            permit_id,
            permit_no,
            status,
            created_at
          )
        `)
        .order("created_at", { ascending: false })

      if (ordersError) {
        throw ordersError
      }

      if (!ordersData) {
        return []
      }
      // Each order's lines in their saved order (line_order, else so_item_id): an embedded select has no set order.
      for (const order of ordersData as any[]) order.sales_order_items = sortSoLines(order.sales_order_items)


      // Batch 2: per-line delivery / return history, so the order can be edited safely after a return.
      const allPermits: any[] = ordersData.flatMap((o: any) => (o.delivery_permits || []).map((dp: any) => ({ ...dp, so_id: o.so_id })))
      let returnedByPermitId = new Map<number, number>() // valid returned quantity per delivery permit
      const historyByOrder = new Map<number, { delivered: Map<string, number>; confirmed: Map<string, number>; onPermit: Set<string>; returned: Map<string, number>; permitted: Map<string, number> }>()
      if (allPermits.length > 0) {
        try {
          const permitIds = allPermits.map((p) => p.permit_id)
          const { data: dpItems, error: dpItemsError } = await supabase
            .from("delivery_permit_items")
            .select("permit_id, product_id, item_name_snapshot, quantity")
            .in("permit_id", permitIds)
          if (dpItemsError) throw dpItemsError
          const returnLines = await loadReturnLines(supabase, permitIds)
          returnedByPermitId = returnedTotalsByPermit(returnLines)
          for (const permit of allPermits) {
            const entry = historyByOrder.get(permit.so_id) || { delivered: new Map(), confirmed: new Map(), onPermit: new Set(), returned: new Map(), permitted: new Map() }
            historyByOrder.set(permit.so_id, entry)
            // A rejected permit never ships: its items are free again (owner request, 2026-11-11).
            if (permit.status === "REJECTED") continue
            for (const item of (dpItems || []).filter((i: any) => i.permit_id === permit.permit_id)) {
              const key = lineKey(item.product_id, item.item_name_snapshot)
              entry.onPermit.add(key)
              entry.permitted.set(key, (entry.permitted.get(key) || 0) + (Number(item.quantity) || 0))
              if (DELIVERED_PERMIT_STATUSES.includes(permit.status)) entry.delivered.set(key, (entry.delivered.get(key) || 0) + (Number(item.quantity) || 0))
              // same permit statuses as isSOFullyDelivered; returns are taken off below
              if (DP_DELIVERED_STATUSES.includes(permit.status)) entry.confirmed.set(key, (entry.confirmed.get(key) || 0) + (Number(item.quantity) || 0))
            }
            for (const [key, qty] of returnedByKey(returnLines, { permitId: permit.permit_id })) {
              entry.returned.set(key, (entry.returned.get(key) || 0) + qty)
              if (DP_DELIVERED_STATUSES.includes(permit.status)) entry.confirmed.set(key, (entry.confirmed.get(key) || 0) - qty)
            }
          }
        } catch (historyError: any) {
          console.error("Sales Orders GET: could not load delivery/return history (editing stays restricted):", historyError?.message)
        }
      }

      // Received so far per outsourced order line (its linked PO lines' goods receipts): an outsourced item can be
      // delivered up to what has arrived, even before all of it is in (owner rule, 2026-11-12).
      const receivedBySoItem = new Map<number, number>()
      try {
        const outsourcedIds = ordersData.flatMap((o: any) => (o.sales_order_items || []).filter((i: any) => !i.product_id).map((i: any) => i.so_item_id))
        for (let i = 0; i < outsourcedIds.length; i += 200) {
          const chunk = outsourcedIds.slice(i, i + 200)
          const { data: poLines } = await supabase.from("purchase_order_items").select("po_item_id, source_so_item_id").in("source_so_item_id", chunk)
          const poItemIds = (poLines || []).map((l: any) => l.po_item_id)
          if (poItemIds.length === 0) continue
          const { data: received } = await supabase.from("goods_receipt_lines").select("po_item_id, quantity_received").in("po_item_id", poItemIds)
          const soItemOf = new Map<number, number>((poLines || []).map((l: any) => [l.po_item_id, l.source_so_item_id]))
          for (const r of received || []) {
            const soItemId = soItemOf.get(r.po_item_id)
            if (soItemId) receivedBySoItem.set(soItemId, (receivedBySoItem.get(soItemId) || 0) + (Number(r.quantity_received) || 0))
          }
        }
      } catch (receivedError: any) {
        console.error("Sales Orders GET: could not read received quantities:", receivedError?.message)
      }

      const ordersWithItems = ordersData.map((order: any) => ({
        id: order.so_id.toString(),
        soId: order.so_id,
        soNumber: order.so_number,
        customerId: order.customer_id?.toString() || "",
        customerName: order.customers?.customer_name || "",
        customerPhone: order.customers?.phone || "",
        customerEmail: order.customers?.email || "",
        orderDate: order.order_date,
        deliveryDate: order.delivery_date,
        status: order.status,
        paymentTerms: order.payment_terms,
        installments: order.installments,
        subtotal: order.subtotal || order.total,
        discountType: order.discount_type || "none",
        discountValue: order.discount_value || 0,
        discountAmount: order.discount_amount || 0,
        // current (return-aware) total; `grossTotal` is the ordered value of the lines
        total: order.net_total ?? order.total,
        grossTotal: order.total,
        notes: order.notes,
        invoiceFileUrl: order.invoice_file_url,
        approvalDocumentUrl: order.approval_document_url || null,
        customerPo: order.customer_po || null,
        // a blanket order (owner 2026-12-30): a label and a filter, nothing else
        isBlanket: order.is_blanket === true,
        // delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف» (lib/delivery-cost.ts)
        delivery: choiceFromRow(order),
        createdAt: order.created_at,
        paymentType: order.payment_type || (order.payment_terms === "prepaid" ? "cash" : "installments"),
        scheduleEntries: order.schedule_entries
          ? typeof order.schedule_entries === "string"
            ? JSON.parse(order.schedule_entries)
            : order.schedule_entries
          : null,
        scheduleMode: order.schedule_mode || "AUTO",
        downPaymentDueDate: order.down_payment_due_date,
        paymentDetails: {
          paymentType: order.payment_type || (order.payment_terms === "prepaid" ? "cash" : "installments"),
          installmentMonths: order.installments,
          monthlyAmount: order.monthly_amount,
          chequeNumber: order.cheque_number,
          chequeBankName: order.cheque_bank_name,
          chequeDueDate: order.cheque_due_date,
          chequeAmount: order.cheque_amount,
          chequeNotes: order.cheque_notes,
          downPaymentType: order.down_payment_type,
          downPaymentAmount: order.down_payment_amount,
          downPaymentPercent: order.down_payment_percent,
          remainingAmount: order.remaining_amount,
          remainingInstallmentMonths: order.remaining_installment_months,
          downPaymentChequeNumber: order.down_payment_cheque_number,
          downPaymentChequeBank: order.down_payment_cheque_bank,
          downPaymentChequeDueDate: order.down_payment_cheque_due_date,
          downPaymentDueDate: order.down_payment_due_date,
          paymentStartDate: order.payment_start_date,
          // a single payment's agreed due date (Approve & Convert / the chat): the edit window shows and changes it
          dueDate: order.payment_start_date || (order.payment_type === "cheque" ? order.cheque_due_date : null) || null,
        },
        returnedQuantity: [...(historyByOrder.get(order.so_id)?.returned.values() || [])].reduce((a: number, b: number) => a + b, 0),
        items: (order.sales_order_items || []).map((item: any, index: number, all: any[]) => {
          const lineStates = lineDeliveryStates(
            all.map((l: any) => ({ key: lineKey(l.product_id, l.outsourced_name), quantity: Number(l.quantity) || 0 })),
            historyByOrder.get(order.so_id)?.confirmed || new Map(),
          )
          // key-level history is shown on the first line of that item
          const history = historyByOrder.get(order.so_id)
          const key = lineKey(item.product_id, item.outsourced_name)
          const firstOfKey = all.findIndex((other: any) => lineKey(other.product_id, other.outsourced_name) === key) === index
          const deliveredQuantity = firstOfKey ? history?.delivered.get(key) || 0 : 0
          const returnedQuantity = firstOfKey ? history?.returned.get(key) || 0 : 0
          return {
          deliveredQuantity,
          confirmedDeliveredQuantity: lineStates[index].deliveredQuantity,
          deliveryState: lineStates[index].state,
          returnedQuantity,
          // what is still with the customer or on its way (on live permits, less returns): the line cannot go below it;
          // a returned or refused quantity is free again, to edit or to put on a new delivery permit
          minQuantity: firstOfKey ? Math.max(0, (history?.permitted.get(key) || 0) - returnedQuantity) : 0,
          onDeliveryPermit: !!history?.onPermit.has(key),
          id: item.so_item_id?.toString() || "",
          productId: item.product_id?.toString() || "",
          productName: item.products?.product_name || item.outsourced_name || "",
          outsourcedName: item.outsourced_name || "",
          outsourcedDescription: item.outsourced_description || "",
          outsourcedUnit: item.outsourced_unit || "",
          sku: item.products?.sku || "",
          quantity: item.quantity,
          unitPrice: item.unit_price,
          costEstimate: item.cost_estimate === null || item.cost_estimate === undefined ? null : Number(item.cost_estimate),
          total: item.total,
          itemType: item.item_type || "stock",
          item_type: item.item_type || "stock",
          itemCategory: item.item_category || "EQUIPMENT",
          supplierId: item.supplier_id?.toString() || "",
          supplierName: item.suppliers?.supplier_name || "",
          fulfilledAt: item.fulfilled_at || null,
          receivedQuantity: receivedBySoItem.get(item.so_item_id) || 0,
          }
        }),
        deliveryPermits: (order.delivery_permits || []).map((dp: any) => ({
          permitId: dp.permit_id,
          permitNumber: dp.permit_no,
          permit_number: dp.permit_no,
          status: dp.status,
          createdAt: dp.created_at,
          // returns raised against this permit only (the order-level figure is `returnedQuantity` on the order)
          returnedQuantity: returnedByPermitId.get(dp.permit_id) || 0,
        })),
        deliveryAddress: order.delivery_address,
        deliveryContactName: order.delivery_contact_name,
        deliveryContactPhone: order.delivery_contact_phone,
        quotationRequests: order.quotation_requests || [],
        quotationRequestNumber: order.quotation_request_number,
        quotationRequestFileName: order.quotation_request_file_name,
        quotationRequestFilePath: order.quotation_request_file_path,
        quotationRequestUploadedAt: order.quotation_request_uploaded_at,
      }))

      return ordersWithItems
    })

    return NextResponse.json(result)
  } catch (error) {
    console.error("Sales Orders GET: Failed after all retries", error)
    return NextResponse.json({ error: "Failed to fetch sales orders" }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const supabase = createAdminClient()

    const body = await request.json()

    const {
      items,
      orderDate,
      deliveryDate,
      soNumber: soNumberCamel,
      so_number: soNumberSnake,
      customerId,
      customer_id,
      warehouseId,
      warehouse_id,
      order_date,
      delivery_date,
      paymentTerms,
      installments,
      total,
      status,
      notes,
      invoiceFileUrl,
      paymentType,
      payment_type,
      paymentDetails,
      subtotal,
      discountType,
      discount_type,
      discountValue,
      discount_value,
      discountAmount,
      discount_amount,
      deliveryAddress,
      delivery_address,
      deliveryContactName,
      delivery_contact_name,
      deliveryContactPhone,
      delivery_contact_phone,
      schedule_entries,
      schedule_mode,
      down_payment_due_date,
      down_payment_amount,
      down_payment_percent,
      down_payment_type,
      down_payment_cheque_bank,
      down_payment_cheque_number,
      down_payment_cheque_due_date,
      remaining_amount,
      remaining_installment_months,
      monthly_amount,
      payment_start_date,
      quotationRequests,
      quotation_request_number,
      quotation_request_file_name,
      quotation_request_file_path,
      quotation_request_uploaded_at,
      ...rest
    } = body

    // Always generate the SO number server-side (obfuscated, atomic) — never trust a
    // client-supplied value, which was previously a predictable, guessable counter.
    // The one exception is `manualNumber`: a number the person typed on purpose (lib/doc-number.ts).
    const manual = cleanManualNumber(body.manualNumber)
    if (!manual.ok) return badNumberResponse(manual.error)
    const newSoNumber = async () => {
      const { data: generatedSoNumber, error: soNumberError } = await supabase.rpc("generate_so_number")
      if (soNumberError || !generatedSoNumber) {
        console.error("Sales Orders POST: Failed to generate SO number", soNumberError)
        return null
      }
      return generatedSoNumber as string
    }
    const soNumber = manual.value ?? (await newSoNumber())
    if (!soNumber) return Response.json({ error: "Failed to generate sales order number" }, { status: 500 })
    void soNumberCamel
    void soNumberSnake
    const finalCustomerId = customerId || customer_id
    const rawOrderDate = orderDate || order_date
    // Ensure order_date is never null, undefined, or "unknown" - default to today
    const finalOrderDate = rawOrderDate && rawOrderDate !== "unknown" ? rawOrderDate : new Date().toISOString().split("T")[0]
    const finalDeliveryDate = deliveryDate || delivery_date
    const finalPaymentType = paymentType || payment_type
    const finalDeliveryAddress = deliveryAddress || delivery_address
    const finalDeliveryContactName = deliveryContactName || delivery_contact_name
    const finalDeliveryContactPhone = deliveryContactPhone || delivery_contact_phone

    if (items && items.length > 0) {
      // Filter out items without productId (custom/outsourced items) for inventory validation
      const inventoryItems = items.filter((item: any) => item.productId && item.productId !== "")
      
      if (inventoryItems.length > 0) {
        // Batch 4E-stock: available = on-hand (non-returned stock, all warehouses) - stock held by other approved
        // sales orders that is not yet deducted by an approved delivery permit (lib/stock-hold.ts).
        let availability: Awaited<ReturnType<typeof loadAvailability>>
        try {
          availability = await loadAvailability(
            supabase,
            inventoryItems.map((item: any) => Number(item.productId)),
          )
        } catch (inventoryError) {
          console.error("Sales Orders POST: Error fetching inventory", inventoryError)
          return Response.json({ error: "Failed to validate inventory" }, { status: 500 })
        }

        for (const item of inventoryItems) {
          const availableQty = availability.get(Number(item.productId))?.available || 0
          if (item.quantity > availableQty) {
            console.error(
              `Sales Orders POST: Insufficient inventory for product ${item.productId}. Requested: ${item.quantity}, Available: ${availableQty}`,
            )
            return Response.json(
              {
                error: `Insufficient inventory for ${item.productName || "product"}. Requested: ${item.quantity}, Available: ${availableQty}`,
              },
              { status: 400 },
            )
          }
        }
      } else {
      }
    }


    // Lines taken from a free stored outsourced item (owner, 2026-11-17; lib/outsourced-hold.ts): checked before the
    // order is written, reserved for the order right after its lines are written.
    const storedPicks: StoredPick[] = (items || [])
      .filter((item: any) => item.fromInventoryId !== undefined && item.fromInventoryId !== null && item.fromInventoryId !== "")
      .map((item: any) => ({ inventoryId: Number(item.fromInventoryId), quantity: Number(item.quantity) }))
    const storedCheck = await checkStoredPicks(supabase, storedPicks)
    if (!storedCheck.ok) return Response.json({ error: storedCheck.error, code: storedCheck.code }, { status: storedCheck.status })

    // payment_terms only allows 'prepaid' | 'installment' (DB CHECK); cheque is a single payment -> 'prepaid'.
    const finalPaymentTerms = paymentTerms || toSalesOrderPaymentTerms(finalPaymentType)

    const finalWarehouseId = warehouseId || warehouse_id || null
    
    const orderData: any = {
      so_number: soNumber,
      customer_id: finalCustomerId,
      warehouse_id: finalWarehouseId,
      order_date: finalOrderDate,
      delivery_date: finalDeliveryDate,
      delivery_address: finalDeliveryAddress || "",
      delivery_contact_name: finalDeliveryContactName || "",
      delivery_contact_phone: finalDeliveryContactPhone || "",
      payment_terms: finalPaymentTerms,
      // Single-payment types (cash / bank transfer / cheque) always have exactly 1 installment.
      installments: resolveInstallmentCount(finalPaymentType || "cash", installments),
      total: total,
      status: status || "draft",
      notes: notes || "",
      invoice_file_url: invoiceFileUrl || "",
      payment_type: finalPaymentType || "cash",
      subtotal: subtotal || total,
      discount_type: discountType || "none",
      discount_value: discountValue || 0,
      discount_amount: discountAmount || 0,
      net_total: total,
      schedule_entries: schedule_entries
        ? typeof schedule_entries === "string"
          ? schedule_entries
          : JSON.stringify(schedule_entries)
        : null,
      schedule_mode: schedule_mode || "AUTO",
      down_payment_due_date: down_payment_due_date || null,
      quotation_request_number: quotation_request_number || null,
      quotation_request_file_name: quotation_request_file_name || null,
      quotation_request_file_path: quotation_request_file_path || null,
      quotation_request_uploaded_at: quotation_request_uploaded_at || null,
      department_name: body.department_name || null,
      receiver_name: body.receiver_name || null,
    }
    // delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف» (lib/delivery-cost.ts), when sent
    const delivery = cleanDelivery(body)
    if (!delivery.ok) return NextResponse.json({ error: delivery.error }, { status: 400 })
    if (delivery.fields) Object.assign(orderData, delivery.fields)
    
    if (finalPaymentType === "installments") {
      orderData.installments = paymentDetails?.installmentMonths || installments || 6
      orderData.monthly_amount = paymentDetails?.monthlyAmount || total / (paymentDetails?.installmentMonths || 6)
    } else if (finalPaymentType === "cheque") {
      orderData.cheque_number = paymentDetails?.chequeNumber || ""
      orderData.cheque_bank_name = paymentDetails?.chequeBankName || ""
      orderData.cheque_due_date = paymentDetails?.chequeDueDate || null
      orderData.cheque_amount = paymentDetails?.chequeAmount || total
      orderData.cheque_notes = paymentDetails?.chequeNotes || ""
    } else if (finalPaymentType === "hybrid") {
      orderData.down_payment_type = down_payment_type || paymentDetails?.downPaymentType || "cash"
      orderData.down_payment_amount = down_payment_amount || paymentDetails?.downPaymentAmount || 0
      orderData.down_payment_percent = down_payment_percent || paymentDetails?.downPaymentPercent || 0
      orderData.remaining_amount = remaining_amount || paymentDetails?.remainingAmount || total
      orderData.remaining_installment_months =
        remaining_installment_months || paymentDetails?.remainingInstallmentMonths || 6
      orderData.monthly_amount =
        monthly_amount ||
        paymentDetails?.monthlyAmount ||
        (remaining_amount || paymentDetails?.remainingAmount || total) /
          (remaining_installment_months || paymentDetails?.remainingInstallmentMonths || 6)
      orderData.installments = remaining_installment_months || paymentDetails?.remainingInstallmentMonths || 6
      orderData.down_payment_due_date = down_payment_due_date || paymentDetails?.downPaymentDueDate || null
      orderData.payment_start_date = payment_start_date || paymentDetails?.paymentStartDate || null

      const dpType = down_payment_type || paymentDetails?.downPaymentType
      if (dpType === "cheque") {
        orderData.down_payment_cheque_number =
          down_payment_cheque_number || paymentDetails?.downPaymentChequeNumber || ""
        orderData.down_payment_cheque_bank = down_payment_cheque_bank || paymentDetails?.downPaymentChequeBank || ""
        orderData.down_payment_cheque_due_date =
          down_payment_cheque_due_date || paymentDetails?.downPaymentChequeDueDate || null
      }
    }

    if (paymentDetails && !finalPaymentType) {
      if (paymentDetails.monthlyAmount) orderData.monthly_amount = paymentDetails.monthlyAmount
      if (paymentDetails.chequeNumber) orderData.cheque_number = paymentDetails.chequeNumber
      if (paymentDetails.chequeBankName) orderData.cheque_bank_name = paymentDetails.chequeBankName
      if (paymentDetails.chequeDueDate) orderData.cheque_due_date = paymentDetails.chequeDueDate
      if (paymentDetails.chequeAmount) orderData.cheque_amount = paymentDetails.chequeAmount
      if (paymentDetails.chequeNotes) orderData.cheque_notes = paymentDetails.chequeNotes
      if (paymentDetails.downPaymentType) orderData.down_payment_type = paymentDetails.downPaymentType
      if (paymentDetails.downPaymentAmount) orderData.down_payment_amount = paymentDetails.downPaymentAmount
      if (paymentDetails.downPaymentPercent) orderData.down_payment_percent = paymentDetails.downPaymentPercent
      if (paymentDetails.remainingAmount) orderData.remaining_amount = paymentDetails.remainingAmount
      if (paymentDetails.remainingInstallmentMonths)
        orderData.remaining_installment_months = paymentDetails.remainingInstallmentMonths
      if (paymentDetails.downPaymentChequeNumber)
        orderData.down_payment_cheque_number = paymentDetails.downPaymentChequeNumber
      if (paymentDetails.downPaymentChequeBank)
        orderData.down_payment_cheque_bank = paymentDetails.downPaymentChequeBank
      if (paymentDetails.downPaymentChequeDueDate)
        orderData.down_payment_cheque_due_date = paymentDetails.downPaymentChequeDueDate
    }


    let { data: order, error: orderError } = await supabase.from("sales_orders").insert(orderData).select().single()
    if (orderError && isUniqueViolation(orderError)) {
      if (manual.value) return numberTakenResponse(manual.value)
      // A typed number happened to match the next automatic one: take the following number.
      const retryNumber = await newSoNumber()
      if (retryNumber) {
        orderData.so_number = retryNumber
        ;({ data: order, error: orderError } = await supabase.from("sales_orders").insert(orderData).select().single())
      }
    }

    if (orderError) {
      console.error("Sales Orders POST: Error inserting order", orderError)
      throw orderError
    }


    if (items && items.length > 0) {
      // Reserve the stored items first (a whole row moves to the order, a part is split off), so each line can name
      // the row reserved for it; undone (with the order) when the reservation or the lines fail.
      let reservation: Reservation | null = null
      if (storedPicks.length > 0) {
        try {
          reservation = await reserveStoredPicks(supabase, order.so_number, storedPicks, storedCheck.rows)
        } catch (reserveError: any) {
          console.error("Sales Orders POST: could not reserve stored items", reserveError?.message || reserveError)
          await supabase.from("sales_orders").delete().eq("so_id", order.so_id)
          return Response.json(
            { error: "A stored item on this order was changed by someone else. Nothing was saved; please try again.", code: "STORED_ITEM_CHANGED" },
            { status: 409 },
          )
        }
      }
      // The lines are inserted in the form's order (so_item_id order); line_order too once the column exists.
      const withLineOrder = await hasLineOrderColumn(supabase)
      const itemsWithSoId = items.map((item: any, index: number) => {
        const hasProductId = item.productId && item.productId !== ""
        const isOutsourced = item.itemCategory === "OUTSOURCED" || !hasProductId
        
        // Map item categories - OUTSOURCED is treated as EQUIPMENT
        let validItemCategory = "EQUIPMENT"
        if (item.itemCategory === "MAINTENANCE_PARTS") {
          validItemCategory = "MAINTENANCE_PARTS"
        }
        
        // For outsourced items, combine description with supplier name for internal tracking
        const outsourcedDesc = isOutsourced 
          ? [item.outsourced_description, item.supplier_name ? `Supplier: ${item.supplier_name}` : null]
              .filter(Boolean)
              .join(" | ")
          : null
        
        const row: any = {
          ...(withLineOrder ? { line_order: index + 1 } : {}),
          so_id: order.so_id,
          product_id: hasProductId ? item.productId : null,
          quantity: item.quantity,
          unit_price: item.unitPrice,
          total: item.total,
          item_type: isOutsourced ? "outsourced" : "stock",
          item_category: validItemCategory,
          outsourced_name: isOutsourced ? item.productName : null,
          outsourced_unit: isOutsourced ? (item.outsourced_unit || "unit") : null,
          outsourced_description: outsourcedDesc,
          supplier_id: item.supplierId ? Number(item.supplierId) : null,
          cost_estimate: isOutsourced ? item.costEstimate ?? null : null,
        }
        const picked = item.fromInventoryId !== undefined && item.fromInventoryId !== null && item.fromInventoryId !== "" ? Number(item.fromInventoryId) : null
        const stored = picked !== null ? storedCheck.rows.get(picked) : undefined
        if (stored && reservation) {
          // Taken from stored stock: named like the item (the delivery permit matches by name), already in hand,
          // costed at the item's cost, and pointing at the row reserved for it (lib/from-stock-line.ts).
          Object.assign(row, fromStockLineFields(stored, reservation.reserved.get(picked!) ?? picked!))
        }
        return row
      })


      const { error: itemsError } = await supabase.from("sales_order_items").insert(itemsWithSoId)

      if (itemsError) {
        if (reservation) {
          await reservation.undo()
          await supabase.from("sales_orders").delete().eq("so_id", order.so_id)
        }
        throw itemsError
      }
    }

    if (quotationRequests && quotationRequests.length > 0) {
      const requestsWithOrderId = quotationRequests.map((request: any) => ({
        so_id: order.so_id,
        quotation_request_id: request.quotation_request_id,
        request_date: request.request_date,
        status: request.status,
        requested_by: request.requested_by,
      }))


      const { error: requestsError } = await supabase.from("quotation_requests").insert(requestsWithOrderId)

      if (requestsError) {
        console.error("Sales Orders POST: Error inserting quotation requests", requestsError)
        throw requestsError
      }

    }

    return NextResponse.json({ ...order, items, quotationRequests })
  } catch (error: any) {
    console.error("Sales Orders POST: Error", error)
    return NextResponse.json({ error: error.message || "Failed to create sales order" }, { status: 500 })
  }
}

export async function PUT(request: Request) {
  try {
    const supabase = createAdminClient()

    const body = await request.json()

    const {
      id,
      so_id,
      items: sentItems,
      status,
      paymentType,
      payment_type,
      paymentDetails,
      subtotal,
      discountType,
      discount_type,
      discountValue,
      discount_value,
      discountAmount,
      discount_amount,
      deliveryAddress,
      delivery_address,
      deliveryContactName,
      delivery_contact_name,
      deliveryContactPhone,
      delivery_contact_phone,
      schedule_entries,
      schedule_mode,
      down_payment_due_date,
      down_payment_amount,
      down_payment_percent,
      down_payment_type,
      down_payment_cheque_bank,
      down_payment_cheque_number,
      down_payment_cheque_due_date,
      remaining_amount,
      remaining_installment_months,
      monthly_amount,
      payment_start_date,
      quotationRequests,
      quotation_request_number,
      quotation_request_file_name,
      quotation_request_file_path,
      quotation_request_uploaded_at,
      invoiceFileUrl,
      invoice_file_url,
      notes,
      ...updates
    } = body
    
    const finalId = so_id || id
    const finalInvoiceFileUrl = invoiceFileUrl || invoice_file_url
    

    const finalPaymentType = paymentType || payment_type
    const finalDeliveryAddress = deliveryAddress || delivery_address
    const finalDeliveryContactName = deliveryContactName || delivery_contact_name
    const finalDeliveryContactPhone = deliveryContactPhone || delivery_contact_phone
    const finalDiscountType = discountType || discount_type
    // ?? not ||: a discount edited back to 0 must be saved as 0, not skipped (it would keep the old discount)
    const finalDiscountValue = discountValue ?? discount_value
    const finalDiscountAmount = discountAmount ?? discount_amount

    const dbUpdates: any = {}
    if (updates.soNumber || updates.so_number) dbUpdates.so_number = updates.soNumber || updates.so_number
    if (updates.customerId || updates.customer_id) dbUpdates.customer_id = updates.customerId || updates.customer_id
    if (updates.orderDate || updates.order_date) dbUpdates.order_date = updates.orderDate || updates.order_date
    if (updates.deliveryDate || updates.delivery_date)
      dbUpdates.delivery_date = updates.deliveryDate || updates.delivery_date
    if (finalDeliveryAddress) dbUpdates.delivery_address = finalDeliveryAddress
    if (finalDeliveryContactName) dbUpdates.delivery_contact_name = finalDeliveryContactName
    if (finalDeliveryContactPhone) dbUpdates.delivery_contact_phone = finalDeliveryContactPhone
    if (updates.paymentTerms) dbUpdates.payment_terms = updates.paymentTerms
    if (updates.installments !== undefined) dbUpdates.installments = updates.installments
    // A single-payment type (cash / bank transfer / cheque) is always 1 installment, even if the editing
    // form sent its stale default (6).
    if (isSinglePayment(finalPaymentType)) dbUpdates.installments = 1
    if (updates.total !== undefined) dbUpdates.total = updates.total
    if (status) dbUpdates.status = status
    // notes is destructured separately from ...updates, so check the standalone variable
    if (notes !== undefined) dbUpdates.notes = notes
    if (finalInvoiceFileUrl !== undefined) dbUpdates.invoice_file_url = finalInvoiceFileUrl
    if (subtotal !== undefined) dbUpdates.subtotal = subtotal
    if (finalDiscountType) dbUpdates.discount_type = finalDiscountType
    if (finalDiscountValue !== undefined && finalDiscountValue !== null) dbUpdates.discount_value = finalDiscountValue
    if (finalDiscountAmount !== undefined && finalDiscountAmount !== null) dbUpdates.discount_amount = finalDiscountAmount
    if (updates.total !== undefined) dbUpdates.net_total = updates.total

    if (finalPaymentType) dbUpdates.payment_type = finalPaymentType

    if (paymentDetails) {
      if (paymentDetails.monthlyAmount !== undefined) dbUpdates.monthly_amount = paymentDetails.monthlyAmount
      if (paymentDetails.chequeNumber !== undefined) dbUpdates.cheque_number = paymentDetails.chequeNumber
      if (paymentDetails.chequeBankName !== undefined) dbUpdates.cheque_bank_name = paymentDetails.chequeBankName
      if (paymentDetails.chequeDueDate !== undefined) dbUpdates.cheque_due_date = paymentDetails.chequeDueDate
      if (paymentDetails.chequeAmount !== undefined) dbUpdates.cheque_amount = paymentDetails.chequeAmount
      if (paymentDetails.chequeNotes !== undefined) dbUpdates.cheque_notes = paymentDetails.chequeNotes
      if (paymentDetails.downPaymentType !== undefined) dbUpdates.down_payment_type = paymentDetails.downPaymentType
      if (paymentDetails.downPaymentAmount !== undefined)
        dbUpdates.down_payment_amount = paymentDetails.downPaymentAmount
      if (paymentDetails.downPaymentPercent !== undefined)
        dbUpdates.down_payment_percent = paymentDetails.downPaymentPercent
      if (paymentDetails.remainingAmount !== undefined) dbUpdates.remaining_amount = paymentDetails.remainingAmount
      if (paymentDetails.remainingInstallmentMonths !== undefined)
        dbUpdates.remaining_installment_months = paymentDetails.remainingInstallmentMonths
      if (paymentDetails.downPaymentChequeNumber !== undefined)
        dbUpdates.down_payment_cheque_number = paymentDetails.downPaymentChequeNumber
      if (paymentDetails.downPaymentChequeBank !== undefined)
        dbUpdates.down_payment_cheque_bank = paymentDetails.downPaymentChequeBank
      if (paymentDetails.downPaymentChequeDueDate !== undefined)
        dbUpdates.down_payment_cheque_due_date = paymentDetails.downPaymentChequeDueDate
      if (paymentDetails.installmentMonths !== undefined && !isSinglePayment(finalPaymentType))
        dbUpdates.installments = paymentDetails.installmentMonths
    }

    if (schedule_entries) {
      dbUpdates.schedule_entries =
        typeof schedule_entries === "string" ? schedule_entries : JSON.stringify(schedule_entries)
    }
    if (schedule_mode) {
      dbUpdates.schedule_mode = schedule_mode
    }
    if (down_payment_due_date && !dbUpdates.down_payment_due_date) {
      dbUpdates.down_payment_due_date = down_payment_due_date
    }

    // Only update quotation fields if explicitly provided (don't overwrite with null)
    if (quotation_request_number !== undefined) {
      dbUpdates.quotation_request_number = quotation_request_number || null
    }
    if (quotation_request_file_name !== undefined) {
      dbUpdates.quotation_request_file_name = quotation_request_file_name || null
    }
    if (quotation_request_file_path !== undefined) {
      dbUpdates.quotation_request_file_path = quotation_request_file_path || null
    }
    if (quotation_request_uploaded_at !== undefined) {
      dbUpdates.quotation_request_uploaded_at = quotation_request_uploaded_at || null
    }
    
    if (body.department_name !== undefined) {
      dbUpdates.department_name = body.department_name || null
    }
    if (body.receiver_name !== undefined) {
      dbUpdates.receiver_name = body.receiver_name || null
    }

    // The customer's PO number, from the edit window (lib/eta/customer-po.ts). Locked once an invoice of this order is
    // on the tax portal, as in the e-invoice window. Checked before anything is written.
    const rawPo = updates.customerPo !== undefined ? updates.customerPo : updates.customer_po
    if (rawPo !== undefined) {
      const po = cleanCustomerPo(rawPo)
      if (!po.ok) return NextResponse.json({ error: po.error, code: "INVALID_CUSTOMER_PO" }, { status: 400 })
      const poId = typeof finalId === "string" ? parseInt(finalId, 10) : finalId
      const cur = await supabase.from("sales_orders").select("customer_po").eq("so_id", poId).maybeSingle()
      if (cur.error) throw cur.error
      if (String(cur.data?.customer_po ?? "").trim() !== po.value) {
        if (await orderPoLocked(supabase, poId))
          return NextResponse.json(
            { error: "This order's invoice is already on the tax portal; its PO number can't change.", code: "ETA_LIVE" },
            { status: 409 },
          )
        dbUpdates.customer_po = po.value || null
      }
    }

    // Blanket order tick (owner 2026-12-30), from the edit window: a label only
    const rawBlanket = updates.isBlanket !== undefined ? updates.isBlanket : updates.is_blanket
    if (rawBlanket !== undefined) dbUpdates.is_blanket = rawBlanket === true

    // Delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف», from the edit window (own keys; a save that sends none
    // of them leaves the saved ones alone). The prices the window sends already carry the amount when it goes into them.
    const delivery = cleanDelivery(updates)
    if (!delivery.ok) return NextResponse.json({ error: delivery.error }, { status: 400 })
    if (delivery.fields) {
      // locked once the order has delivery permits (the real cost goes on each permit): an unchanged choice is fine
      const deliverySoId = typeof finalId === "string" ? parseInt(finalId, 10) : finalId
      const { data: permitRows } = await supabase.from("delivery_permits").select("permit_id").eq("sales_order_id", deliverySoId).limit(1)
      if ((permitRows || []).length > 0) {
        const { data: current } = await supabase.from("sales_orders").select("delivery_zone_id, delivery_cost, delivery_in_prices").eq("so_id", deliverySoId).maybeSingle()
        const now = choiceFromRow(current)
        const asked = choiceFromRow(delivery.fields)
        if (now.zoneId !== asked.zoneId || (now.amount ?? 0) !== (asked.amount ?? 0) || now.inPrices !== asked.inPrices)
          return NextResponse.json(
            { error: "This order already has delivery permits, so its delivery can't change. Enter the real cost on each permit.", code: "DELIVERY_LOCKED" },
            { status: 409 },
          )
      }
      Object.assign(dbUpdates, delivery.fields)
    }

    // The payment due date of a single-payment order (cash / bank transfer / cheque), from the edit window when it was
    // changed there (its own key, never read from a copy of the order): invoices made later fall due on it
    // (lib/payment-type.ts soInvoiceDueDate).
    if (updates.editDueDate !== undefined && isSinglePayment(finalPaymentType)) {
      const due = updates.editDueDate ? String(updates.editDueDate) : null
      if (due !== null && !isCalendarDay(due)) return NextResponse.json({ error: "The payment due date is not a real date.", code: "BAD_DUE_DATE" }, { status: 400 })
      dbUpdates.payment_start_date = due
      if (finalPaymentType === "cheque") dbUpdates.cheque_due_date = due
    }

    // Ensure we have something to update
    if (Object.keys(dbUpdates).length === 0) {
      console.error("Sales Orders PUT: No updates to apply for ID:", finalId)
      return NextResponse.json({ error: "No fields to update" }, { status: 400 })
    }

    // Ensure so_id is a number for the query
    const numericId = typeof finalId === "string" ? parseInt(finalId, 10) : finalId

    // Batch 2: once delivery permits exist (and especially after a return) the order's history must stay intact.
    // Checked BEFORE anything is written so a refused edit changes nothing.
    // The accountant "reject" button sends "rejected", which the status CHECK does not allow: a quotation-type order
    // becomes rejected_quotation, a normal order becomes cancelled (the only red/terminal status the order UI knows).
    if (dbUpdates.status === "rejected") {
      const { data: current } = await supabase.from("sales_orders").select("entity_type").eq("so_id", numericId).limit(1)
      dbUpdates.status = current?.[0]?.entity_type === "quotation" ? "rejected_quotation" : "cancelled"
    }

    // An order whose invoice was reversed on the portal and is being corrected (spec §6.5a, P15) may change the price /
    // quantity of lines that sit only on the correction's permits, and its customer when no other invoice of the order
    // still counts, until the new invoice exists; otherwise the usual locks apply.
    // The order's saved lines. Each edited line is matched to the saved line it is (by the id the form sends; for an
    // older client, by item) so it keeps its so_item_id: purchase-order lines, receipts and stock holds point at it
    // (lib/so-edit.ts matchSoEditLines). Everything below sees the matched ids.
    let savedLines: any[] = []
    let items: any[] | undefined = Array.isArray(sentItems) ? sentItems : undefined
    if (items) {
      const { data: savedRows, error: savedError } = await supabase
        .from("sales_order_items")
        .select("so_item_id, product_id, quantity, outsourced_name, outsourced_description")
        .eq("so_id", numericId)
      if (savedError) return NextResponse.json({ error: "Could not read the order lines. Nothing was changed." }, { status: 500 })
      savedLines = savedRows || []
      items = withSoLineIds(savedLines, items)
    }

    const correction = await orderCorrectionScope(supabase, numericId)
    const correcting = correction !== null
    const editVerdict = await validateSoEdit(supabase, numericId, { customerId: updates.customerId ?? updates.customer_id, items, correction })
    if (!editVerdict.ok) {
      return NextResponse.json({ error: editVerdict.error }, { status: editVerdict.status })
    }
    // P11: a price or item name corrected on the order is copied onto the correction's delivery-permit lines (planned
    // here, before anything is written; applied after the order lines are saved).
    let permitLineUpdates: PermitLineUpdate[] = []
    if (correcting && items) {
      const plan = await correctionPermitUpdates(supabase, numericId, items, correction.permitIds)
      if (!plan.ok) return NextResponse.json({ error: plan.error }, { status: plan.status })
      permitLineUpdates = plan.updates
    }

    // The accountant's approval puts the order's stock on hold, and a bigger quantity on a held order holds more:
    // both must fit in the stock other orders leave free, or two orders get sold the same units.
    const shortages = await checkSoStock(supabase, numericId, { status: dbUpdates.status, items })
    if (shortages.length > 0) {
      const list = shortages.map((s) => `${s.name}: needs ${s.needed}, free ${s.available}`).join("; ")
      return NextResponse.json({ error: `Not enough stock. ${list}`, code: "INSUFFICIENT_STOCK", shortages }, { status: 409 })
    }

    // Lines taken from stored stock on an edit (owner, 2026-11-17; lib/outsourced-hold.ts planEditPicks): checked here,
    // before anything is written; reserved right before the order is saved and undone if it is not.
    let editPicks: StoredPick[] = []
    let editReuse = new Map<number, string>()
    let editTopUps: TopUp[] = []
    let editCheckRows = new Map<number, any>()
    let pickedRows = new Map<number, any>()
    if (items) {
      const plan = planEditPicks(savedLines, items)
      if (!plan.ok) return NextResponse.json({ error: plan.error, code: plan.code }, { status: plan.status })
      const check = await checkStoredPicks(supabase, plan.picks)
      if (!check.ok) return NextResponse.json({ error: check.error, code: check.code }, { status: check.status })
      editPicks = plan.picks
      editReuse = plan.reuse
      editTopUps = plan.topUps
      editCheckRows = check.rows
      pickedRows = await loadStoredRows(
        supabase,
        items.map((i: any) => (i.fromInventoryId === undefined || i.fromInventoryId === null || i.fromInventoryId === "" ? 0 : Number(i.fromInventoryId))),
      )
    }


    // A customer corrected during an open correction (P15): the order's delivery permits follow it, so the records
    // agree. Written BEFORE the order: if the permits can't move, nothing is changed; if the order then fails, they move back.
    let movedPermits: { permit_id: number; customer_id: number | null }[] = []
    const putPermitsBack = async () => {
      const failed: number[] = []
      for (const p of movedPermits) {
        const { error: backError } = await supabase.from("delivery_permits").update({ customer_id: p.customer_id }).eq("permit_id", p.permit_id)
        if (backError) failed.push(p.permit_id)
      }
      if (failed.length) console.error("Sales Orders PUT: could not put the delivery permits back on their customer:", failed)
      return failed
    }
    if (correcting && dbUpdates.customer_id !== undefined) {
      const { data: current } = await supabase.from("sales_orders").select("customer_id").eq("so_id", numericId).maybeSingle()
      if (current && Number(current.customer_id) !== Number(dbUpdates.customer_id)) {
        const { data: permitRows, error: permitReadError } = await supabase.from("delivery_permits").select("permit_id, customer_id").eq("sales_order_id", numericId)
        if (permitReadError) return NextResponse.json({ error: "Could not read the delivery permits of the order. Nothing was changed." }, { status: 500 })
        const { data: moved, error: moveError } = await supabase
          .from("delivery_permits")
          .update({ customer_id: Number(dbUpdates.customer_id) })
          .eq("sales_order_id", numericId)
          .select("permit_id")
        // one statement: when it errors nothing moved; when it moved only some, those are put back
        if (moveError) {
          return NextResponse.json({ error: "The delivery permits could not follow the new customer. Nothing was changed.", code: "PERMIT_CUSTOMER_NOT_MOVED" }, { status: 500 })
        }
        movedPermits = (permitRows || []).map((p: any) => ({ permit_id: p.permit_id, customer_id: p.customer_id ?? null }))
        if (!moved || moved.length !== movedPermits.length) {
          const failed = await putPermitsBack()
          return NextResponse.json(
            {
              error: failed.length
                ? "The delivery permits could not follow the new customer and could not all be put back. Contact an administrator."
                : "The delivery permits could not follow the new customer. Nothing was changed.",
              code: "PERMIT_CUSTOMER_NOT_MOVED",
            },
            { status: 500 },
          )
        }
      }
    }

    let editReservation: Reservation | null = null
    let topUpUndo: (() => Promise<void>) | null = null
    if (editPicks.length > 0) {
      const { data: soRow } = await supabase.from("sales_orders").select("so_number").eq("so_id", numericId).maybeSingle()
      try {
        if (!soRow?.so_number) throw new Error("order not found")
        editReservation = await reserveStoredPicks(supabase, soRow.so_number, editPicks, editCheckRows)
      } catch (reserveError: any) {
        console.error("Sales Orders PUT: could not reserve stored items", reserveError?.message || reserveError)
        const notBack = await putPermitsBack()
        return NextResponse.json(
          {
            error: notBack.length
              ? "A stored item on this order was changed by someone else, and the delivery permits could not all be put back. Contact an administrator."
              : "A stored item on this order was changed by someone else. Nothing was saved; please try again.",
            code: "STORED_ITEM_CHANGED",
          },
          { status: 409 },
        )
      }
    }

    // A raised from-stock line takes the extra from free stock (lib/outsourced-hold.ts applyTopUps)
    if (editTopUps.length > 0) {
      let topUp: Awaited<ReturnType<typeof applyTopUps>>
      try {
        topUp = await applyTopUps(supabase, editTopUps)
      } catch (topUpError: any) {
        console.error("Sales Orders PUT: could not reserve more stored stock", topUpError?.message || topUpError)
        topUp = { ok: false, status: 500, error: "Could not reserve the extra stored stock. Nothing was saved; please try again.", code: "STORED_ITEM_CHANGED" }
      }
      if (!topUp.ok) {
        if (editReservation) await editReservation.undo()
        const notBack = await putPermitsBack()
        if (notBack.length) console.error("Sales Orders PUT: delivery permits not put back after a refused top-up:", notBack)
        return NextResponse.json({ error: topUp.error, code: topUp.code }, { status: topUp.status })
      }
      topUpUndo = topUp.undo
    }

    // What the order's own fields were, to put back if its lines then cannot be saved.
    let headerBefore: any = null
    if (items) {
      const { data: before } = await supabase.from("sales_orders").select(Object.keys(dbUpdates).join(", ")).eq("so_id", numericId).maybeSingle()
      headerBefore = before || null
    }

    const { data: order, error: orderError } = await supabase
      .from("sales_orders")
      .update(dbUpdates)
      .eq("so_id", numericId)
      .select()
      .maybeSingle()
    if (orderError || !order || !order.so_id) {
      if (topUpUndo) await topUpUndo()
      if (editReservation) await editReservation.undo()
    }

    // the order was not saved: a permit that could not move back leaves the edit only partly undone - say so
    const partlyUndone = (failed: number[]) =>
      NextResponse.json(
        {
          error: `The order could not be saved, and ${failed.length} delivery permit(s) could not be moved back to the old customer: the edit was only partly undone. Contact an administrator.`,
          errorAr: `تعذّر حفظ أمر البيع، وتعذّر إرجاع ${failed.length} من أذون التسليم إلى العميل السابق: تم التراجع عن التعديل جزئياً فقط. تواصل مع المسؤول.`,
          code: "PARTIALLY_UNDONE",
          partialFailure: true,
          permitIds: failed,
        },
        { status: 500 },
      )
    if (orderError) {
      const notBack = await putPermitsBack()
      if (notBack.length) return partlyUndone(notBack)
      console.error("Sales Orders PUT: Error updating order", JSON.stringify(orderError), "ID:", numericId, "Updates:", JSON.stringify(dbUpdates))
      return NextResponse.json({ error: `Database error: ${orderError.message || orderError.code || "Unknown"}` }, { status: 500 })
    }

    if (!order || !order.so_id) {
      const notBack = await putPermitsBack()
      if (notBack.length) return partlyUndone(notBack)
      console.error("Sales Orders PUT: No order data returned for ID:", numericId)
      return NextResponse.json({ error: `Sales order ${numericId} not found or update blocked by RLS policy` }, { status: 404 })
    }


    if (items) {
      // Lines change in place: a line still on the order keeps its so_item_id (purchase-order lines, receipts and stock
      // holds point at it), only new lines are inserted and only removed lines deleted (lib/so-edit.ts saveSoEditLines).
      // A purchase-order line of a removed line is left as it is.
      const numericSoId = numericId
      const savedIds = new Set(savedLines.map((row: any) => Number(row.so_item_id)))

      // The order of `items` is the order the person chose (drag / move up-down): saved as line_order once
      // scripts/sql/2026-11-18-line-order.sql is applied; silently skipped before that.
      const withLineOrder = await hasLineOrderColumn(supabase)
      const lineWrites: { id: number | null; row: Record<string, any> }[] = []
      for (let itemIndex = 0; itemIndex < items.length; itemIndex++) {
        const item = items[itemIndex]
        const hasProductId = (item.productId || item.product_id) && (item.productId || item.product_id) !== ""
        const isOutsourced =
          item.itemCategory === "OUTSOURCED" ||
          item.itemType === "outsourced" ||
          item.item_type === "outsourced" ||
          !hasProductId

        let validItemCategory = "EQUIPMENT"
        if (item.itemCategory === "MAINTENANCE_PARTS" || item.item_category === "MAINTENANCE_PARTS") {
          validItemCategory = "MAINTENANCE_PARTS"
        }

        const supplierName = item.supplierName || item.supplier_name
        const outsourcedDesc = isOutsourced
          ? [item.outsourcedDescription || item.outsourced_description, supplierName ? `Supplier: ${supplierName}` : null]
              .filter(Boolean)
              .join(" | ") || null
          : null

        const itemRow: any = {
          so_id: numericSoId,
          product_id: hasProductId ? Number.parseInt(item.productId || item.product_id) : null,
          quantity: item.quantity,
          unit_price: item.unitPrice ?? item.unit_price,
          total: item.total,
          item_type: isOutsourced ? "outsourced" : "stock",
          item_category: validItemCategory,
          outsourced_name: isOutsourced ? item.productName || item.outsourcedName || item.outsourced_name || null : null,
          outsourced_unit: isOutsourced ? item.outsourcedUnit || item.outsourced_unit || "unit" : null,
          outsourced_description: outsourcedDesc,
          supplier_id: item.supplierId || item.supplier_id ? Number(item.supplierId || item.supplier_id) : null,
        }
        // Keep the saved cost unless the caller sends one (the edit screen does not show it)
        if (item.costEstimate !== undefined) itemRow.cost_estimate = isOutsourced ? item.costEstimate : null
        if (withLineOrder) itemRow.line_order = itemIndex + 1

        const existingId = item.id ?? item.so_item_id ?? item.soItemId
        // A saved line taken from stock keeps its name and marker (the reservation follows the line); a new one names
        // the row reserved for it now, or the one its re-sent twin had (lib/outsourced-hold.ts planEditPicks).
        const savedLine = savedLines.find((l: any) => Number(l.so_item_id) === Number(existingId))
        if (savedLine && parseFromStock(savedLine.outsourced_description)) {
          Object.assign(itemRow, {
            product_id: null,
            item_type: "outsourced",
            outsourced_name: savedLine.outsourced_name,
            outsourced_description: savedLine.outsourced_description,
          })
          delete itemRow.cost_estimate
        } else if (!savedLine && item.fromInventoryId !== undefined && item.fromInventoryId !== null && item.fromInventoryId !== "") {
          const picked = Number(item.fromInventoryId)
          const reusedMarker = editReuse.get(itemIndex)
          const reservedId = reusedMarker ? parseFromStock(reusedMarker)!.reservedId : editReservation?.reserved.get(picked)
          const row = pickedRows.get(picked) || editCheckRows.get(picked)
          if (reservedId !== undefined && row) Object.assign(itemRow, fromStockLineFields(row, reservedId))
        }
        const keptId = existingId !== undefined && existingId !== null && existingId !== "" && savedIds.has(Number(existingId)) ? Number(existingId) : null
        lineWrites.push({ id: keptId, row: itemRow })
      }

      let saved: Awaited<ReturnType<typeof saveSoEditLines>>
      try {
        saved = await saveSoEditLines(supabase, numericSoId, lineWrites)
      } catch (linesError: any) {
        saved = { ok: false, error: linesError?.message || String(linesError), undone: false }
      }
      if (!saved.ok) {
        console.error("Sales Orders PUT: could not save the order lines:", saved.error)
        if (topUpUndo) await topUpUndo()
        if (editReservation) await editReservation.undo()
        let headerBack = true
        if (headerBefore) {
          const { error: backError } = await supabase.from("sales_orders").update(headerBefore).eq("so_id", numericId)
          if (backError) headerBack = false
        }
        const notBack = await putPermitsBack()
        if (notBack.length) return partlyUndone(notBack)
        return NextResponse.json(
          {
            error: saved.undone && headerBack
              ? "The order lines could not be saved. Nothing was changed; please try again."
              : "The order lines could not be saved and the edit could not be fully undone. Contact an administrator.",
            code: "ORDER_LINES_NOT_SAVED",
          },
          { status: 500 },
        )
      }
    }


    // P11: the correction's permit lines follow the corrected price / name, so the new invoice bills them.
    const permitLineFailures: number[] = []
    for (const update of permitLineUpdates) {
      const { error: lineError } = await supabase.from("delivery_permit_items").update(update.patch).eq("item_id", update.itemId)
      if (lineError) {
        console.error("Sales Orders PUT: could not copy the corrected price / name onto permit line", update.itemId, lineError.message)
        permitLineFailures.push(update.itemId)
      }
    }
    if (permitLineFailures.length > 0) {
      return NextResponse.json(
        {
          error: `The order was saved, but ${permitLineFailures.length} delivery permit line(s) could not take the corrected price or name. Save the order again before creating the new invoice.`,
          code: "PERMIT_LINES_NOT_UPDATED",
          permitItemIds: permitLineFailures,
        },
        { status: 500 },
      )
    }

    // An outsourced line lowered to what was already received now counts as received (it can go on a DP).
    if (items) {
      try {
        await refreshSoFulfilment(supabase, numericId)
      } catch (fulfilError: any) {
        console.error("Sales Orders PUT: could not re-check received items after the edit:", fulfilError?.message)
      }
    }

    // A replacement line (or a quantity still owed after a return) re-opens an order that was marked delivered.
    if (items) {
      try {
        await reopenIfNotFullyDelivered(supabase, numericId)
        // ...and an order that now matches what the customer kept moves forward to "delivered".
        await markDeliveredIfComplete(supabase, numericId)
      } catch (reopenError: any) {
        console.error("Sales Orders PUT: could not update the delivery status after the edit:", reopenError?.message)
      }
    }

    // Keep the current total return-aware after an edit that touched the lines or the total.
    if (items || updates.total !== undefined) {
      try {
        await syncSalesOrderNetTotal(supabase, numericId)
      } catch (syncError: any) {
        console.error("Sales Orders PUT: could not refresh the net total:", syncError?.message)
      }
    }

    if (updates.status === "accountant_approved") {
      const { data: currentOrder } = await supabase.from("sales_orders").select("*").eq("so_id", finalId).single()

      if (currentOrder) {

        // NOTE: Auto-invoice creation removed.
        // Accountant must manually create invoices through the Accounts Receivable module
        // after delivery permits are approved using "Create from DPs" button.

        const invoiceData: any = {}

        if (paymentType === "cash" || paymentType === "prepaid" || paymentType === "bank_transfer") {
          invoiceData.installment_months = 1
          invoiceData.months_paid = 0
          invoiceData.due_date = new Date().toISOString().split("T")[0]
        } else if (paymentType === "installments") {
          invoiceData.installment_months = currentOrder.installments || 6
          invoiceData.months_paid = 0
          const dueDate = new Date()
          dueDate.setMonth(dueDate.getMonth() + 1)
          invoiceData.due_date = dueDate.toISOString().split("T")[0]
        } else if (paymentType === "hybrid") {
          const downPaymentAmount = currentOrder.down_payment_amount || 0
          const remainingAmount = currentOrder.remaining_amount || currentOrder.net_total - downPaymentAmount
          invoiceData.amount = remainingAmount
          invoiceData.installment_months = currentOrder.remaining_installment_months || 6
          invoiceData.months_paid = 0
          const dueDate = new Date()
          dueDate.setMonth(dueDate.getMonth() + 1)
          invoiceData.due_date = dueDate.toISOString().split("T")[0]

          if (downPaymentAmount > 0) {
            const downPaymentInvoiceData = {
              invoice_number: `INV-${currentOrder.so_number}-DP`,
              customer_id: currentOrder.customer_id,
              so_id: currentOrder.so_id,
              invoice_date: new Date().toISOString().split("T")[0],
              due_date: new Date().toISOString().split("T")[0],
              amount: downPaymentAmount,
              collected_amount: 0,
              status: "pending",
              installment_months: 1,
              months_paid: 0,
              payment_terms: "down_payment",
            }

            const { data: dpInvoice, error: dpError } = await supabase
              .from("accounts_receivable")
              .insert(downPaymentInvoiceData)
              .select()
              .single()

            if (dpError) {
              console.error("Sales Orders PUT: Error creating down payment invoice", dpError)
            } else {
            }
          }
        } else if (paymentType === "cheque") {
          invoiceData.installment_months = 1
          invoiceData.months_paid = 0
          invoiceData.due_date = currentOrder.cheque_due_date || new Date().toISOString().split("T")[0]
        }

        const { data: newInvoice, error: invoiceError } = await supabase
          .from("accounts_receivable")
          .insert(invoiceData)
          .select()
          .single()

        if (invoiceError) {
          console.error("Sales Orders PUT: Error creating AR invoice", invoiceError)
        } else {
        }
      }
    }

    // Return success response
    return NextResponse.json({ success: true, order })
  } catch (error: any) {
    console.error("Sales Orders PUT: Error", error)
    return NextResponse.json({ error: error.message || "Failed to update sales order" }, { status: 500 })
  }
}

export async function DELETE(request: Request) {
  try {
    const supabase = createAdminClient()

    const { searchParams } = new URL(request.url)
    const soId = parsePositiveId(searchParams.get("id"))

    if (soId === null) {
      return NextResponse.json({ error: "A valid numeric id is required" }, { status: 400 })
    }

    const { data: existing, error: lookupError } = await supabase
      .from("sales_orders")
      .select("so_id")
      .eq("so_id", soId)
      .limit(1)
    if (lookupError) throw lookupError
    if (!existing || existing.length === 0) {
      return NextResponse.json({ error: "Sales order not found" }, { status: 404 })
    }

    // Never delete an order that other records point at (permits, invoices, purchase lines): refuse before touching anything.
    const dependents = await Promise.all([
      supabase.from("delivery_permits").select("permit_id").eq("sales_order_id", soId).limit(1),
      supabase.from("accounts_receivable").select("invoice_id").eq("so_id", soId).limit(1),
      supabase.from("purchase_order_items").select("po_item_id").eq("source_so_id", soId).limit(1),
    ])
    for (const d of dependents) if (d.error) throw d.error
    if (dependents.some((d) => (d.data || []).length > 0)) {
      return NextResponse.json(
        { error: "This sales order has delivery permits, invoices or purchase orders and cannot be deleted" },
        { status: 409 },
      )
    }

    const { error: itemsError } = await supabase.from("sales_order_items").delete().eq("so_id", soId)
    if (itemsError) throw itemsError
    const { error } = await supabase.from("sales_orders").delete().eq("so_id", soId)
    if (error) throw error

    return NextResponse.json({ success: true })
  } catch (error) {
    console.error("Error deleting sales orders:", error)
    return NextResponse.json({ error: "Failed to delete sales orders" }, { status: 500 })
  }
}
