"use client"

import { useEffect, useMemo, useState } from "react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { pageCss } from "@/lib/print/print-theme"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "@/components/ui/dialog"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { Badge } from "@/components/ui/badge"
import { AlertTriangle, Package, Printer, Trash2, UserPlus } from "lucide-react"
import { computeTotals } from "@/lib/print-totals"
import { escapeHtml, ltrText, moneyCell, renderTotalsBlock, TOTALS_BLOCK_CSS } from "@/lib/print-html"
import { COMPANY_SETTINGS } from "@/lib/company-settings"
import { useAppContext } from "@/lib/app-context"
import { LineMoveControls, LineSearchBox, lineRowDragClass, useLineOrdering } from "@/components/shared/line-order-controls"
import { cn } from "@/lib/utils"
import { lineKey } from "@/lib/return-lines"
import { isLineLocked } from "@/lib/so-edit-eligibility"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { ProductSearchCombobox } from "@/components/product-search-combobox"
import { DiscountFields, calculateDiscount, type DiscountType } from "@/components/discount"
import { DeliveryFields } from "@/components/delivery/delivery-fields"
import { NO_DELIVERY, basePrices, deliveryFields, pricesToSave, type DeliveryChoice } from "@/lib/delivery-cost"
import { PaymentTypeSelector, InstallmentFields } from "@/components/payment"
import { Checkbox } from "@/components/ui/checkbox"
import { isSinglePayment } from "@/lib/payment-type"
import type { SalesOrder, PaymentType, PaymentDetails, ItemCategory } from "@/lib/types"

interface EditItem {
  key: string
  id?: string
  itemType: "stock" | "outsourced"
  itemCategory: ItemCategory
  productId: string
  productName: string
  outsourcedUnit: string
  supplierId: string
  supplierName: string
  quantity: number
  unitPrice: number
  /** Batch 2: history of this line (set when the item is on a delivery permit) */
  onDeliveryPermit?: boolean
  deliveredQuantity?: number
  returnedQuantity?: number
  /** lowest quantity the order may be edited to: what the customer keeps (delivered - returned) */
  minQuantity?: number
  /** a new line taken from free stored stock (lib/outsourced-hold.ts): the inventory row picked */
  fromInventoryId?: string
}

interface EditApprovedOrderDialogProps {
  order: SalesOrder
  onOpenChange: (open: boolean) => void
  onSaved: () => void
}

let rowKeyCounter = 0
function nextRowKey() {
  rowKeyCounter += 1
  return `row-${Date.now()}-${rowKeyCounter}`
}

export function EditApprovedOrderDialog({ order, onOpenChange, onSaved }: EditApprovedOrderDialogProps) {
  const { customers, products, suppliers, inventory, updateSalesOrder } = useAppContext()
  const { formatCurrency, t } = useI18n()

  const [customerId, setCustomerId] = useState(order.customerId)
  const [deliveryAddress, setDeliveryAddress] = useState(order.deliveryAddress || "")
  const [deliveryContactName, setDeliveryContactName] = useState(order.deliveryContactName || "")
  const [deliveryContactPhone, setDeliveryContactPhone] = useState(order.deliveryContactPhone || "")
  const [notes, setNotes] = useState(order.notes || "")
  const [customerPo, setCustomerPo] = useState(String((order as any).customerPo || ""))
  const [isBlanket, setIsBlanket] = useState(order.isBlanket === true)
  // the single payment's due date as the window opened: sent only when changed (or the payment type changed)
  const [startDueDate] = useState(String((order.paymentDetails as any)?.dueDate || ""))

  // Delivery (lib/delivery-cost.ts): the window shows and edits prices without the delivery and spreads it in when saved
  // (pricesToSave). Once the order has delivery permits the prices are left exactly as saved and the delivery is locked
  // (the real cost goes on each permit).
  const [start] = useState(() => {
    const choice: DeliveryChoice = order.delivery ?? NO_DELIVERY
    const locked = (((order as any).deliveryPermits?.length as number) || 0) > 0
    const stored = (order.items || []).map((i: any) => ({ quantity: i.quantity || 0, unitPrice: i.unitPrice || 0 }))
    const base = locked ? stored.map((l) => l.unitPrice) : basePrices(stored, choice)
    return { choice, locked, stored: stored.map((l) => l.unitPrice), base: stored.map((l, k) => ({ quantity: l.quantity, unitPrice: base[k] })) }
  })
  const [items, setItems] = useState<EditItem[]>(() =>
    (order.items || []).map((item: any, k: number) => ({
      key: nextRowKey(),
      id: item.id,
      itemType: item.itemType === "outsourced" || item.item_type === "outsourced" ? "outsourced" : "stock",
      itemCategory: (item.itemCategory as ItemCategory) || "EQUIPMENT",
      productId: item.productId || "",
      productName: item.productName || item.outsourcedName || "",
      outsourcedUnit: item.outsourcedUnit || "unit",
      supplierId: item.supplierId || "",
      supplierName: item.supplierName || "",
      quantity: item.quantity || 0,
      unitPrice: start.base[k]?.unitPrice ?? (item.unitPrice || 0),
      onDeliveryPermit: !!item.onDeliveryPermit,
      deliveredQuantity: item.deliveredQuantity || 0,
      returnedQuantity: item.returnedQuantity || 0,
      minQuantity: item.minQuantity || 0,
    })),
  )
  // An order that already has delivery permits keeps its history: delivered items stay (a returned item is shown,
  // not erased) and the replacement is added as a new line.
  const hasDeliveryHistory = ((order as any).deliveryPermits?.length || 0) > 0

  const startDelivery = start.choice
  const [delivery, setDelivery] = useState<DeliveryChoice>(startDelivery)
  const changeDelivery = (next: DeliveryChoice) => {
    if (!hasDeliveryHistory) setDelivery(next)
  }
  // the price each line is saved (and printed) with
  const savedPrices = useMemo(
    () => (start.locked ? items.map((i) => i.unitPrice) : pricesToSave(items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice })), delivery, start)),
    [items, delivery, start],
  )
  const linePrice = (k: number) => savedPrices[k] ?? items[k]?.unitPrice ?? 0
  const [discountType, setDiscountType] = useState<DiscountType>((order.discountType as DiscountType) || "none")
  const [discountValue, setDiscountValue] = useState<number>(order.discountValue || 0)

  const isHybrid = order.paymentType === "hybrid"
  const [paymentType, setPaymentType] = useState<PaymentType>(order.paymentType || "cash")
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails>(
    order.paymentDetails || {
      paymentType: order.paymentType || "cash",
      installmentMonths: order.installments || 6,
      monthlyAmount: 0,
      chequeNumber: "",
      chequeBankName: "",
      chequeDueDate: "",
      chequeAmount: 0,
      chequeNotes: "",
      downPaymentType: "cash",
      downPaymentAmount: 0,
      downPaymentPercent: 50,
      remainingAmount: 0,
      remainingInstallmentMonths: 6,
      downPaymentChequeNumber: "",
      downPaymentChequeBank: "",
      downPaymentChequeDueDate: "",
      paymentStartDate: new Date().toISOString().split("T")[0],
      downPaymentDueDate: new Date().toISOString().split("T")[0],
    } as PaymentDetails,
  )

  const handlePaymentDetailChange = (field: string, value: string | number) => {
    setPaymentDetails((prev) => ({ ...prev, [field]: value }))
  }

  const [itemPoStatus, setItemPoStatus] = useState<Record<string, { poNumber: string; status: string }>>({})
  const [saving, setSaving] = useState(false)
  // Deleting a returned line asks: keep it on the order marked "returned" (quantity 0), or remove it completely.
  const [returnedToDelete, setReturnedToDelete] = useState<EditItem | null>(null)

  useEffect(() => {
    let cancelled = false
    async function loadPoStatus() {
      try {
        const res = await fetch(`/api/sales-orders/item-po-status?soId=${(order as any).soId ?? order.id}`)
        if (!res.ok) return
        const data = await res.json()
        if (!cancelled) setItemPoStatus(data.itemPoStatus || {})
      } catch {
        // Non-critical - just skip the "already ordered" warning if this fails
      }
    }
    loadPoStatus()
    return () => {
      cancelled = true
    }
  }, [order])

  const aggregatedInventory = useMemo(() => {
    const totals = new Map<string, number>()
    for (const inv of inventory) {
      if ((inv as any).isReturned) continue
      totals.set(inv.productId, (totals.get(inv.productId) || 0) + (inv.quantity || 0))
    }
    return Array.from(totals.entries()).map(([productId, quantity]) => ({ productId, quantity }))
  }, [inventory])

  const addItem = (itemType: "stock" | "outsourced") => {
    setItems((prev) => [
      ...prev,
      {
        key: nextRowKey(),
        itemType,
        itemCategory: "EQUIPMENT",
        productId: "",
        productName: "",
        outsourcedUnit: "unit",
        supplierId: "",
        supplierName: "",
        quantity: 1,
        unitPrice: 0,
      },
    ])
  }

  // What the customer keeps of each item (delivered - returned), summed over its lines: the API reports it on the
  // first line of the item only. A line on a delivery permit can be deleted only when this is 0.
  const keptByItem = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of items) {
      if (!item.onDeliveryPermit) continue
      const key = lineKey(Number(item.productId) || null, item.productName)
      map.set(key, (map.get(key) || 0) + (item.minQuantity || 0))
    }
    return map
  }, [items])
  const keptOf = (item: EditItem) => keptByItem.get(lineKey(Number(item.productId) || null, item.productName)) || 0
  const returnedByItem = useMemo(() => {
    const map = new Map<string, number>()
    for (const item of items) {
      const key = lineKey(Number(item.productId) || null, item.productName)
      map.set(key, (map.get(key) || 0) + (item.returnedQuantity || 0))
    }
    return map
  }, [items])
  const returnedOf = (item: EditItem) => returnedByItem.get(lineKey(Number(item.productId) || null, item.productName)) || 0

  const updateItem = (key: string, patch: Partial<EditItem>) => {
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }

  // The lines in the order's saved order; dragging or the up / down buttons change it and Save keeps it
  // (sales_order_items.line_order, once scripts/sql/2026-11-18-line-order.sql is applied).
  const lineOrdering = useLineOrdering(
    items,
    setItems,
    (item) => [item.productName, item.productId ? products.find((p) => String(p.id) === item.productId)?.sku : null, item.supplierName],
    (item) => item.key,
  )

  const removeItem = (row: EditItem, choiceMade = false) => {
    if (!choiceMade && row.onDeliveryPermit && returnedOf(row) > 0 && (row.quantity || 0) > 0) {
      setReturnedToDelete(row)
      return
    }
    if (row.id && itemPoStatus[row.id]) {
      const status = itemPoStatus[row.id]
      const confirmed = window.confirm(
        fill(t("so-edit.confirm-remove-sourced"), { po: status.poNumber, status: status.status }),
      )
      if (!confirmed) return
    }
    setItems((prev) => prev.filter((item) => item.key !== row.key))
  }

  // Free stored outsourced items in any warehouse (not held by an order line) can be taken like catalogue stock
  const freeStored = useMemo(
    () => (inventory || []).filter((inv: any) => inv.isOutsourced && !inv.productId && (Number(inv.available) || 0) > 0),
    [inventory],
  )
  const storedById = (id: string | undefined) => freeStored.find((inv: any) => String(inv.inventoryId ?? inv.id) === String(id))

  const handleSelectStockProduct = (key: string, productId: string) => {
    if (productId.startsWith("stored-")) {
      const stored: any = storedById(productId.slice("stored-".length))
      updateItem(key, {
        productId: "",
        fromInventoryId: productId.slice("stored-".length),
        productName: stored?.productName || "",
        unitPrice: Number(stored?.unitCost) || 0,
      })
      return
    }
    const product = products.find((p) => p.id === productId)
    updateItem(key, {
      productId,
      fromInventoryId: undefined,
      productName: product?.productName || "",
      unitPrice: product?.unitPrice || 0,
    })
  }

  // Matches the same 14% VAT applied when the order was first created (sales-order-module.tsx):
  // subtotal is post-discount/pre-VAT, and total/netTotal includes VAT on top of that.
  const VAT_RATE = 0.14
  const baseSubtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const subtotal = items.reduce((sum, item, k) => sum + item.quantity * linePrice(k), 0)
  const { discountAmount, netTotal: subtotalAfterDiscount } = calculateDiscount(subtotal, discountType, discountValue)
  const vatAmount = subtotalAfterDiscount * VAT_RATE
  const netTotal = subtotalAfterDiscount + vatAmount

  const getAvailableStock = (productId: string): number | null => {
    if (!productId) return null
    const entry = aggregatedInventory.find((inv) => inv.productId === productId)
    return entry ? entry.quantity : 0
  }

  // Validates the form and persists the edits. Returns true on success so callers
  // (Save, and Save & Print) can decide what to do next without duplicating this logic.
  const saveOrder = async (): Promise<boolean> => {
    if (!customerId) {
      alert(t("so-edit.select-customer-alert"))
      return false
    }
    if (items.length === 0) {
      alert(t("common.please-add-at-least-one"))
      return false
    }
    const invalidItem = items.find((item) => {
      // a delivered line whose goods were all returned may drop to 0 (it stays on the order as history)
      const minQty = item.onDeliveryPermit ? item.minQuantity || 0 : 1
      if (item.itemType === "stock") {
        const storedLimit = item.fromInventoryId ? Number((storedById(item.fromInventoryId) as any)?.available) || 0 : null
        return (!item.productId && !item.fromInventoryId) || item.quantity < minQty || item.unitPrice < 0 || (storedLimit !== null && item.quantity > storedLimit)
      }
      return !item.productName.trim() || item.quantity < minQty || item.unitPrice < 0
    })
    if (invalidItem) {
      alert(
        invalidItem.onDeliveryPermit && invalidItem.quantity < (invalidItem.minQuantity || 0)
          ? fill(t("so-edit.qty-below-kept"), {
              name: invalidItem.productName,
              kept: invalidItem.minQuantity ?? 0,
              delivered: invalidItem.deliveredQuantity ?? 0,
              returned: invalidItem.returnedQuantity ?? 0,
            })
          : t("so-edit.fill-item-details"),
      )
      return false
    }

    const finalPaymentTerms =
      paymentType === "installments" || paymentType === "hybrid"
        ? "installment"
        : "prepaid"

    // each saved line goes back with its so_item_id, so the server changes it in place (purchase orders point at it)
    const payloadItems = items.map((item, k) => ({
      id: item.id,
      so_item_id: item.id || undefined,
      productId: item.itemType === "stock" ? item.productId : "",
      productName: item.itemType === "stock" ? item.productName : item.productName,
      quantity: item.quantity,
      unitPrice: linePrice(k),
      total: item.quantity * linePrice(k),
      itemCategory: item.itemCategory,
      itemType: item.itemType,
      outsourced_unit: item.outsourcedUnit,
      supplierId: item.itemType === "outsourced" ? item.supplierId : "",
      supplierName: item.itemType === "outsourced" ? item.supplierName : "",
      // taken from stored stock: reserved by the server (app/api/sales-orders PUT)
      ...(item.itemType === "stock" && item.fromInventoryId ? { fromInventoryId: item.fromInventoryId, itemCategory: item.itemCategory } : {}),
    }))

    setSaving(true)
    try {
      await updateSalesOrder({
        id: order.id,
        status: order.status,
        notes,
        editCustomerPo: customerPo,
        ...(isBlanket !== (order.isBlanket === true) ? { editIsBlanket: isBlanket } : {}),
        ...(!hasDeliveryHistory && JSON.stringify(delivery) !== JSON.stringify(startDelivery) ? { editDelivery: deliveryFields(delivery) } : {}),
        ...(isSinglePayment(paymentType) && (String((paymentDetails as any).dueDate || "") !== startDueDate || paymentType !== order.paymentType)
          ? { editDueDate: (paymentDetails as any).dueDate || null }
          : {}),
        customerId,
        deliveryAddress,
        deliveryContactName,
        deliveryContactPhone,
        items: payloadItems,
        subtotal: subtotalAfterDiscount,
        discountType,
        discountValue,
        discountAmount,
        total: netTotal,
        paymentTerms: finalPaymentTerms,
        installments: isHybrid ? order.installments : paymentDetails.installmentMonths,
        paymentType,
        paymentDetails: isHybrid ? order.paymentDetails : paymentDetails,
      } as any)
      return true
    } catch (error: any) {
      console.error("Failed to save order edits:", error)
      alert(fill(t("so-edit.save-failed"), { error: error.message || t("approve-so.unknown-error") }))
      return false
    } finally {
      setSaving(false)
    }
  }

  const handleSave = async () => {
    if (await saveOrder()) {
      onSaved()
      onOpenChange(false)
    }
  }

  const getPaymentTypeAr = (type: PaymentType | undefined) => {
    switch (type) {
      case "cash":
        return "نقدي"
      case "installments":
        return "تقسيط"
      case "hybrid":
        return "دفعة مقدمة + أقساط"
      case "cheque":
        return "شيك"
      case "bank_transfer":
        return "تحويل بنكي"
      default:
        return "نقدي"
    }
  }

  const formatDateAr = (dateStr: string | null | undefined) => {
    if (!dateStr) return "-"
    const date = new Date(dateStr)
    if (Number.isNaN(date.getTime())) return "-"
    const day = String(date.getDate()).padStart(2, "0")
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const year = date.getFullYear()
    return `${day}/${month}/${year}`
  }

  // Prints the order using the current in-dialog state (post-edit values), so the
  // printed document always matches what was just saved via handleSaveAndPrint.
  const handlePrint = () => {
    const customer = customers.find((c) => c.id === customerId)

    const printTotals = computeTotals({ subtotal, discountType, discountValue })

    const itemsHtml = items
      .map((item, idx) => {
        const unitPrice = linePrice(idx)
        const itemTotal = item.quantity * unitPrice
        return `
        <tr>
          <td class="center">${idx + 1}</td>
          <td>${escapeHtml(item.productName)}</td>
          <td class="center">${item.quantity}</td>
          ${moneyCell(unitPrice)}
          ${moneyCell(itemTotal)}
        </tr>`
      })
      .join("")

    let paymentDetailsHtml = ""
    if (paymentType === "installments" && paymentDetails.installmentMonths) {
      paymentDetailsHtml = `
          <div style="margin-top: 8px; padding: 8px; border: 1px solid #000; background: #f9f9f9;">
            <strong>تفاصيل التقسيط:</strong><br/>
            <span>عدد الأشهر: ${paymentDetails.installmentMonths}</span><br/>
            <span>القسط الشهري: ${(paymentDetails.monthlyAmount || 0).toLocaleString("en-US")} جنيه</span>
            ${(paymentDetails as any).paymentStartDate ? `<br/><span>تاريخ أول قسط: ${formatDateAr((paymentDetails as any).paymentStartDate)}</span>` : ""}
          </div>`
    }
    if (paymentType === "hybrid") {
      paymentDetailsHtml = `
          <div style="margin-top: 8px; padding: 8px; border: 1px solid #000; background: #f9f9f9;">
            <strong>تفاصيل الدفع:</strong><br/>
            <span>الدفعة المقدمة: ${(paymentDetails.downPaymentAmount || 0).toLocaleString("en-US")} جنيه</span><br/>
            <span>المبلغ المتبقي: ${(paymentDetails.remainingAmount || 0).toLocaleString("en-US")} جنيه</span>
          </div>`
    }
    if (paymentType === "cheque") {
      paymentDetailsHtml = `
          <div style="margin-top: 8px; padding: 8px; border: 1px solid #000; background: #f9f9f9;">
            <strong>تفاصيل الشيك:</strong><br/>
            ${paymentDetails.chequeNumber ? `<span>رقم الشيك: ${escapeHtml(paymentDetails.chequeNumber)}</span><br/>` : ""}
            ${paymentDetails.chequeBankName ? `<span>البنك: ${escapeHtml(paymentDetails.chequeBankName)}</span><br/>` : ""}
            ${paymentDetails.chequeDueDate ? `<span>تاريخ الاستحقاق: ${formatDateAr(paymentDetails.chequeDueDate)}</span><br/>` : ""}
            ${paymentDetails.chequeAmount ? `<span>المبلغ: ${paymentDetails.chequeAmount.toLocaleString("en-US")} جنيه</span>` : ""}
          </div>`
    }

    const paymentTermsHtml = `
      <div style="margin-top: 10mm; border: 2px solid #000; padding: 10px;">
        <div style="font-size: 14pt; font-weight: 700; margin-bottom: 8px; text-decoration: underline;">شروط الدفع</div>
        <div style="margin-bottom: 8px;"><strong>طريقة الدفع:</strong> ${getPaymentTypeAr(paymentType)}</div>
        ${paymentDetailsHtml}
      </div>`

    const notesHtml = notes
      ? `
      <div style="margin-top: 8mm; border: 1px solid #999; padding: 8px;">
        <strong>ملاحظات إضافية:</strong><br/>
        <span style="font-size: 10pt;">${escapeHtml(notes)}</span>
      </div>`
      : ""

    const printWindow = window.open("", "_blank")
    if (!printWindow) return

    printWindow.document.write(`
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>أمر بيع - ${escapeHtml(order.soNumber)}</title>
  <style>
    @import url('https://fonts.googleapis.com/css2?family=Noto+Naskh+Arabic:wght@400;500;600;700&display=swap');
    * { margin: 0; padding: 0; box-sizing: border-box; }
    ${pageCss("A4", "15mm", "15mm")}
    body {
      font-family: 'Noto Naskh Arabic', 'Arial', sans-serif;
      font-size: 12pt;
      line-height: 1.4;
      color: #000;
      background: white;
      direction: rtl;
    }
    table { width: 100%; border-collapse: collapse; border: 2px solid #000; }
    th, td { border: 1px solid #000; padding: 8px; text-align: right; }
    th { background: #e8e8e8; font-weight: 700; }
    .company-header {
      text-align: center;
      border-bottom: 2px solid #000;
      padding: 10px;
      margin-bottom: 5mm;
      display: flex;
      flex-direction: column;
      align-items: center;
    }
    .company-logo { width: 110px; height: 110px; object-fit: contain; margin-bottom: 10px; }
    .company-name-ar { font-size: 18pt; font-weight: 700; margin-bottom: 3px; }
    .company-name-en { font-size: 14pt; font-weight: 600; margin-bottom: 8px; }
    .company-details { font-size: 10pt; line-height: 1.6; }
    .tax-info { font-size: 9pt; margin-top: 5px; border-top: 1px solid #ccc; padding-top: 5px; }
    .doc-title { text-align: center; font-size: 20pt; font-weight: 700; margin: 10mm 0; text-decoration: underline; }
    .header-table { width: 100%; border: 2px solid #000; margin-bottom: 10mm; }
    .header-table td { border: 1px solid #000; padding: 4px 8px; }
    .items-table { width: 100%; border: 2px solid #000; margin-bottom: 10mm; }
    .items-table th { background: #e8e8e8; font-weight: 700; text-align: center; padding: 8px 4px; }
    .items-table td { text-align: right; padding: 6px 4px; }
    .items-table .center { text-align: center; }
    .currency-col { text-align: center; }
    .subheader { font-size: 10pt; font-weight: 600; }
    .signatures { display: grid; grid-template-columns: repeat(2, 1fr); gap: 20mm; margin-top: 15mm; }
    .signature-box { text-align: center; }
    .signature-label { font-weight: 700; margin-bottom: 20mm; text-decoration: underline; }
    .signature-line { border-top: 1px solid #000; margin-top: 15mm; }
    @media print { body { margin: 0; padding: 0; } }${TOTALS_BLOCK_CSS}
  </style>
</head>
<body>
  <!-- Company Header -->
  <div class="company-header">
    <img src="/images/image.png" alt="Misr Motors Logo" class="company-logo" onerror="this.style.display='none'" />
    <div class="company-name-ar">شركة مصر للمحركات</div>
    <div class="company-name-en" dir="ltr">Misr Motors Co</div>
    <div class="company-details">
      <div>العنوان: 212 ش السودان - ميدان لبنان - المهندسين - الجيزة</div>
      <div>تليفون: ${ltrText(COMPANY_SETTINGS.phone)} | فاكس: ${ltrText(COMPANY_SETTINGS.fax)}</div>
      <div>البريد الإلكتروني: ${ltrText(COMPANY_SETTINGS.email)}</div>
    </div>
    <div class="tax-info">بطاقة ضريبية رقم: 2001 | ملف ضريبة: 10-191-343-5 | رقم التسجيل: 455-050-100</div>
  </div>

  <!-- Title -->
  <div class="doc-title">أمر بيع</div>

  <!-- Order Info -->
  <table class="header-table">
    <tr>
      <td style="width: 25%;"><strong>رقم أمر البيع:</strong></td>
      <td style="width: 25%;">${escapeHtml(order.soNumber)}</td>
      <td style="width: 25%;"><strong>التاريخ:</strong></td>
      <td style="width: 25%;">${formatDateAr(order.orderDate)}</td>
    </tr>
    <tr>
      <td colspan="4"><strong>السادة:</strong> ${escapeHtml(customer?.name || "-")}</td>
    </tr>
    ${
      customer?.phone
        ? `
    <tr>
      <td><strong>الهاتف:</strong></td>
      <td>${ltrText(customer.phone)}</td>
      <td><strong>البريد الإلكتروني:</strong></td>
      <td>${ltrText(customer.email || "-")}</td>
    </tr>`
        : ""
    }
    ${
      deliveryAddress
        ? `
    <tr>
      <td><strong>عنوان التسليم:</strong></td>
      <td colspan="3">${escapeHtml(deliveryAddress)}</td>
    </tr>`
        : ""
    }
    ${
      deliveryContactName
        ? `
    <tr>
      <td><strong>مسؤول الاستلام:</strong></td>
      <td>${escapeHtml(deliveryContactName)}</td>
      <td><strong>هاتف الاستلام:</strong></td>
      <td>${ltrText(deliveryContactPhone || "-")}</td>
    </tr>`
        : ""
    }
  </table>

  <!-- Items Table -->
  <table class="items-table">
    <thead>
      <tr>
        <th style="width: 6%;">م</th>
        <th style="width: 36%;">البيان</th>
        <th style="width: 8%;">الكمية</th>
        <th style="width: 25%; text-align: center;">سعر الوحدة (جنيه)</th>
        <th style="width: 25%; text-align: center;">القيمة (جنيه)</th>
      </tr>
    </thead>
    <tbody>
      ${itemsHtml}
    </tbody>
  </table>
${renderTotalsBlock(printTotals)}

  ${isHybrid ? "" : paymentTermsHtml}

  ${notesHtml}

  <!-- Signatures -->
  <div class="signatures">
    <div class="signature-box">
      <div class="signature-label">توقيع العميل</div>
      <div class="signature-line"></div>
    </div>
    <div class="signature-box">
      <div class="signature-label">التوقيع المعتمد</div>
      <div class="signature-line"></div>
    </div>
  </div>
</body>
</html>`)
    printWindow.document.close()
    printWindow.print()
  }

  const handleSaveAndPrint = async () => {
    if (await saveOrder()) {
      handlePrint()
      onSaved()
      onOpenChange(false)
    }
  }

  return (
    <>
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("so-edit.title")} {order.soNumber}</DialogTitle>
          <DialogDescription>
            {t("so-edit.approved-note")}
            {hasDeliveryHistory && <>{" "}{t("so-edit.delivery-started")}</>}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {/* Customer & delivery info */}
          <div className="border rounded-lg p-4 space-y-4">
            <h3 className="font-semibold text-sm">{t("so-edit.customer-delivery")}</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t("field.customer")}</Label>
                <Select value={customerId} onValueChange={setCustomerId} disabled={hasDeliveryHistory}>
                  <SelectTrigger className="w-full">
                    <SelectValue placeholder={t("so-edit.select-customer")} className="truncate" />
                  </SelectTrigger>
                  <SelectContent>
                    {customers.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label>{t("field.delivery-contact-name")}</Label>
                <Input value={deliveryContactName} onChange={(e) => setDeliveryContactName(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>{t("field.delivery-contact-phone")}</Label>
                <Input value={deliveryContactPhone} onChange={(e) => setDeliveryContactPhone(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label>{t("so.delivery-address")}</Label>
                <Input value={deliveryAddress} onChange={(e) => setDeliveryAddress(e.target.value)} />
              </div>
              <div className="space-y-2">
                <Label htmlFor="so-edit-customer-po">{t("so.customer-po")}</Label>
                <Input
                  id="so-edit-customer-po"
                  dir="ltr"
                  maxLength={100}
                  value={customerPo}
                  onChange={(e) => setCustomerPo(e.target.value)}
                  placeholder={t("so.customer-po-placeholder")}
                />
                <p className="text-xs text-muted-foreground">{t("so.customer-po-help")}</p>
              </div>
            </div>
            {/* owner 2026-12-30: label blanket orders (a label and a filter only) */}
            <div className="flex items-start gap-2">
              <Checkbox id="so-edit-blanket" checked={isBlanket} onCheckedChange={(v) => setIsBlanket(v === true)} />
              <div className="space-y-0.5">
                <Label htmlFor="so-edit-blanket">{t("so.blanket-order")}</Label>
                <p className="text-xs text-muted-foreground">{t("so.blanket-help")}</p>
              </div>
            </div>
            <div className="space-y-2">
              <Label>{t("notes")}</Label>
              <Textarea value={notes} onChange={(e) => setNotes(e.target.value)} rows={2} />
            </div>
          </div>

          {/* Items */}
          <div className="border rounded-lg p-4 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="font-semibold text-sm">{t("so.items")}</h3>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="outline" onClick={() => addItem("stock")}>
                  <Package className="h-4 w-4 mr-2" />
                  {t("common.add-from-inventory")}
                </Button>
                <Button size="sm" variant="outline" onClick={() => addItem("outsourced")}>
                  <UserPlus className="h-4 w-4 mr-2" />
                  {t("common.add-outsourced-item")}
                </Button>
              </div>
            </div>

            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">{t("so-edit.no-items")}</p>
            ) : (
              <div className="space-y-3">
                <LineSearchBox ordering={lineOrdering} inputId="so-edit-line-search" />
                {lineOrdering.visible.map((index) => {
                  const item = items[index]
                  const poStatus = item.id ? itemPoStatus[item.id] : undefined
                  const stockLimit =
                    item.itemType !== "stock"
                      ? null
                      : item.fromInventoryId
                      ? Number((storedById(item.fromInventoryId) as any)?.available) || 0
                      : getAvailableStock(item.productId)
                  // On a delivery permit (and no return): the line is locked; extra quantity goes on a new line.
                  const locked = isLineLocked(item)
                  // Everything that went out on a permit came back (returned / refused): the line is free again,
                  // like a line never delivered (owner request, 2026-11-11).
                  const held = item.onDeliveryPermit && !locked && keptOf(item) > 0
                  const fixedItem = locked || held
                  return (
                    <div
                      key={item.key}
                      {...lineOrdering.rowProps(index)}
                      className={cn("grid grid-cols-2 lg:grid-cols-12 gap-3 items-end p-3 border rounded-md", lineRowDragClass(lineOrdering, index))}
                    >
                      <div className="col-span-2 lg:col-span-12 flex items-center justify-between gap-2 text-xs text-muted-foreground">
                        <span>
                          <span className="font-semibold text-foreground me-2">{index + 1}</span>
                          {item.itemType === "stock" ? t("so-edit.stock") : t("common.outsourced-2")}
                        </span>
                        <LineMoveControls ordering={lineOrdering} index={index} />
                      </div>
                      {item.itemType === "stock" && fixedItem ? (
                        <div className="col-span-2 lg:col-span-6 space-y-1">
                          <Label className="text-xs">{t("field.product")}</Label>
                          <div className="text-sm font-medium pt-2">{item.productName}</div>
                        </div>
                      ) : item.itemType === "stock" ? (
                        <div className="col-span-2 lg:col-span-6 space-y-1">
                          <Label className="text-xs">{t("field.product")}</Label>
                          <ProductSearchCombobox
                            products={[
                              ...products.map((p) => ({ id: p.id, productName: p.productName, sku: p.sku })),
                              ...freeStored.map((inv: any) => ({
                                id: `stored-${inv.inventoryId ?? inv.id}`,
                                productName: fill(t("so.stored-item-label"), { name: inv.productName, cost: formatCurrency(Number(inv.unitCost) || 0) }),
                                sku: "",
                              })),
                            ]}
                            inventory={[
                              ...aggregatedInventory,
                              ...freeStored.map((inv: any) => ({ productId: `stored-${inv.inventoryId ?? inv.id}`, quantity: Number(inv.available) || 0 })),
                            ]}
                            warehouseId="all"
                            value={item.fromInventoryId ? `stored-${item.fromInventoryId}` : item.productId || undefined}
                            onSelect={(productId) => handleSelectStockProduct(item.key, productId)}
                          />
                          {stockLimit !== null && (
                            <p className="text-xs text-muted-foreground">{stockLimit} {t("common.in-stock")}</p>
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="col-span-2 lg:col-span-3 space-y-1">
                            <Label className="text-xs">{t("common.item-name")}</Label>
                            <Input
                              value={item.productName}
                              disabled={fixedItem}
                              onChange={(e) => updateItem(item.key, { productName: e.target.value })}
                            />
                          </div>
                          <div className="col-span-2 lg:col-span-3 space-y-1">
                            <Label className="text-xs">{t("field.supplier")}</Label>
                            <Select
                              value={item.supplierName || ""}
                              disabled={fixedItem}
                              onValueChange={(value) => {
                                const supplier = suppliers.find((s) => s.name === value)
                                updateItem(item.key, { supplierName: value, supplierId: supplier?.id || "" })
                              }}
                            >
                              <SelectTrigger className="w-full">
                                <SelectValue placeholder={t("common.select-supplier")} className="truncate" />
                              </SelectTrigger>
                              <SelectContent>
                                {suppliers.map((s) => (
                                  <SelectItem key={s.id} value={s.name}>
                                    {s.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                          </div>
                        </>
                      )}
                      <div className="col-span-1 lg:col-span-1 space-y-1">
                        <Label className="text-xs">{t("quantity")}</Label>
                        <Input
                          type="number"
                          min={item.onDeliveryPermit ? item.minQuantity || 0 : 1}
                          value={item.quantity}
                          disabled={locked}
                          onChange={(e) => updateItem(item.key, { quantity: Number(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="col-span-1 lg:col-span-2 space-y-1">
                        <Label className="text-xs">{t("field.unit-price")}</Label>
                        <Input
                          type="number"
                          min="0"
                          step="0.01"
                          value={item.unitPrice}
                          disabled={locked}
                          onChange={(e) => updateItem(item.key, { unitPrice: Number(e.target.value) || 0 })}
                        />
                      </div>
                      <div className="col-span-1 lg:col-span-2 space-y-1">
                        <Label className="text-xs">{t("total")}</Label>
                        <div className="text-sm font-medium pt-2 whitespace-nowrap">
                          {formatCurrency(item.quantity * item.unitPrice)}
                        </div>
                      </div>
                      <div className="col-span-1 lg:col-span-1 flex justify-end">
                        <Button
                          variant="destructive"
                          size="icon"
                          aria-label={t("action.remove-item")}
                          onClick={() => removeItem(item)}
                          disabled={locked || (item.onDeliveryPermit && keptOf(item) > 0)}
                          title={
                            locked
                              ? t("so-edit.line-locked")
                              : item.onDeliveryPermit
                              ? keptOf(item) > 0
                                ? fill(t("so-edit.customer-keeps-hint"), { n: keptOf(item) })
                                : t("so-edit.all-returned-hint")
                              : undefined
                          }
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      {item.onDeliveryPermit && fixedItem && (
                        <div className="col-span-2 lg:col-span-12">
                          <Badge variant="outline" className="gap-1 whitespace-normal h-auto text-start text-blue-700 border-blue-300 bg-blue-50">
                            {fill(t("so-edit.delivery-summary"), {
                              delivered: item.deliveredQuantity || 0,
                              returned: item.returnedQuantity || 0,
                              kept: item.minQuantity || 0,
                            })}
                            {locked && <>{" "}{t("so-edit.line-locked")}</>}
                          </Badge>
                        </div>
                      )}
                      {item.onDeliveryPermit && item.quantity === 0 && returnedOf(item) > 0 && (
                        <div className="col-span-2 lg:col-span-12">
                          <Badge variant="outline" className="whitespace-normal h-auto text-start text-red-700 border-red-300 bg-red-50">
                            {fill(t("so-edit.kept-as-returned"), { n: returnedOf(item) })}
                          </Badge>
                        </div>
                      )}
                      {poStatus && (
                        <div className="col-span-2 lg:col-span-12">
                          <Badge variant="outline" className="gap-1 whitespace-normal h-auto text-start text-amber-700 border-amber-300 bg-amber-50">
                            <AlertTriangle className="h-3 w-3" />
                            {fill(t("so-edit.already-sourced"), { po: poStatus.poNumber, status: poStatus.status })}
                          </Badge>
                        </div>
                      )}
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Delivery: zone, amount, «إضافة التوصيل إلى أسعار الأصناف» */}
          <div className="space-y-1">
            <DeliveryFields
              value={delivery}
              onChange={changeDelivery}
              itemsValue={baseSubtotal}
              disabled={hasDeliveryHistory}
            />
            {hasDeliveryHistory && <p className="text-xs text-muted-foreground">{t("delivery.locked-after-permit")}</p>}
          </div>

          {/* Discount */}
          <DiscountFields
            discountType={discountType}
            discountValue={discountValue}
            subtotal={subtotal}
            onDiscountTypeChange={setDiscountType}
            onDiscountValueChange={setDiscountValue}
          />

          {/* Payment terms */}
          <div className="border rounded-lg p-4 space-y-4">
            <h3 className="font-semibold text-sm">{t("field.payment-terms")}</h3>
            {isHybrid ? (
              <p className="text-sm text-muted-foreground">
                {t("so-edit.hybrid-note")}
              </p>
            ) : (
              <>
                <PaymentTypeSelector
                  value={paymentType}
                  onChange={setPaymentType}
                />
                {/* the agreed payment due date of a single payment: the order's invoices fall due on it */}
                {isSinglePayment(paymentType) && (
                  <div className="space-y-1">
                    <Label htmlFor="so-edit-due-date">{t("quote-convert.payment-due-date")}</Label>
                    <Input
                      id="so-edit-due-date"
                      type="date"
                      className="max-w-xs"
                      value={(paymentDetails as any).dueDate || ""}
                      onChange={(e) => handlePaymentDetailChange("dueDate", e.target.value)}
                    />
                    <p className="text-xs text-muted-foreground">{t("so-edit.payment-due-date-help")}</p>
                  </div>
                )}
                {paymentType === "installments" && (
                  <InstallmentFields
                    totalAmount={netTotal}
                    installmentMonths={paymentDetails.installmentMonths || 6}
                    paymentStartDate={(paymentDetails as any).paymentStartDate || ""}
                    onInstallmentMonthsChange={(months) => handlePaymentDetailChange("installmentMonths", months)}
                    onPaymentStartDateChange={(date) => handlePaymentDetailChange("paymentStartDate", date)}
                  />
                )}
              </>
            )}
          </div>

          <div className="flex flex-wrap justify-end gap-x-6 gap-y-1 text-sm border-t pt-4">
            <div>
              {t("common.subtotal")} <span className="font-medium">{formatCurrency(subtotal)}</span>
            </div>
            {discountAmount > 0 && (
              <div>
                {t("so-edit.discount-label")} <span className="font-medium">-{formatCurrency(discountAmount)}</span>
              </div>
            )}
            <div>
              {t("common.vat-14")} <span className="font-medium">{formatCurrency(vatAmount)}</span>
            </div>
            <div>
              {t("common.total")} <span className="font-semibold">{formatCurrency(netTotal)}</span>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving}>
            {t("cancel")}
          </Button>
          <Button variant="outline" onClick={handleSaveAndPrint} disabled={saving} className="gap-2">
            <Printer className="h-4 w-4" />
            {saving ? t("common.saving") : t("so-edit.save-print")}
          </Button>
          <Button onClick={handleSave} disabled={saving}>
            {saving ? t("common.saving") : t("common.save-changes")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
    <AlertDialog open={!!returnedToDelete} onOpenChange={(open) => !open && setReturnedToDelete(null)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t("so-edit.delete-returned-title")}</AlertDialogTitle>
          <AlertDialogDescription>
            {fill(t("so-edit.delete-returned-text"), { name: returnedToDelete?.productName || "", n: returnedToDelete ? returnedOf(returnedToDelete) : 0 })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="flex-col gap-2 sm:flex-row">
          <AlertDialogCancel>{t("action.cancel")}</AlertDialogCancel>
          <Button
            variant="outline"
            onClick={() => {
              if (returnedToDelete) updateItem(returnedToDelete.key, { quantity: 0 })
              setReturnedToDelete(null)
            }}
          >
            {t("so-edit.keep-as-returned")}
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              const row = returnedToDelete
              setReturnedToDelete(null)
              if (row) removeItem(row, true)
            }}
          >
            {t("so-edit.remove-completely")}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
    </>
  )
}
