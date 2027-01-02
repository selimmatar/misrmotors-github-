"use client"

import { useEffect, useMemo, useRef, useState } from "react"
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
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { Loader2, Package, Printer, Trash2, UserPlus, Upload } from "lucide-react"
import { computeTotals } from "@/lib/print-totals"
import { escapeHtml, ltrText, moneyCell, renderTotalsBlock, TOTALS_BLOCK_CSS } from "@/lib/print-html"
import { COMPANY_SETTINGS } from "@/lib/company-settings"
import { useAppContext } from "@/lib/app-context"
import { ProductSearchCombobox } from "@/components/product-search-combobox"
import { DiscountFields, calculateDiscount, type DiscountType } from "@/components/discount"
import { DeliveryFields } from "@/components/delivery/delivery-fields"
import { basePrices, choiceFromRow, pricesToSave, type DeliveryChoice } from "@/lib/delivery-cost"
import { PaymentTypeSelector, InstallmentFields } from "@/components/payment"
import { Checkbox } from "@/components/ui/checkbox"
import type { PaymentType, PaymentDetails, ItemCategory } from "@/lib/types"
import { getPaymentKind, normalizeQuotationPaymentDetails } from "@/lib/payment-type"
import { isNewQuotationWorkflow } from "@/lib/workflow-switch"
import { StockShortfallNote } from "@/components/sales-quotation/stock-shortfall-note"
import { RequestPriceDialog } from "@/components/sales-quotation/request-price-dialog"
import { applyChosenCost, markupFrom, priceWithMarkup, sameItemName, supplierOffers, type SupplierOffer } from "@/lib/po-requests/apply-costs"
import { stockShortfall } from "@/lib/quotation-shortfall"
import { ChainLine } from "@/components/shared/chain-line"
import { DocNumberField, manualNumberValue } from "@/components/erp/doc-number-field"
import { LineMoveControls, LineSearchBox, lineRowDragClass, useLineOrdering } from "@/components/shared/line-order-controls"
import { cn } from "@/lib/utils"
import { quoteAddressee } from "@/lib/quotations/addressed-to"
import { hasPictureColumn, pictureCellHtml, pictureHeadHtml, printWhenPicturesLoaded, QUOTE_PICTURE_CSS } from "@/lib/quotations/line-picture"
import { LinePictureControl, useProductPictures } from "@/components/sales-quotation/line-picture-control"

interface QuotationItemInput {
  id?: number
  item_type?: string
  product_id?: number | null
  product_name: string
  quantity: number
  unit_price: number
  unit_cost?: number | null
  supplier_name?: string | null
  from_inventory_id?: number | null
  /** the line's picture (lib/quotations/line-picture.ts) */
  image_url?: string | null
}

interface QuotationInput {
  id: number
  quotation_number: string
  quotation_request_number?: string | null
  customer_id?: number | null
  customer_name: string
  /** "Quote addressed to" (optional; lib/quotations/addressed-to.ts) */
  addressed_to?: string | null
  customer_phone?: string | null
  customer_email?: string | null
  notes?: string | null
  delivery_address?: string | null
  delivery_contact_name?: string | null
  delivery_contact_phone?: string | null
  discount_type?: string | null
  discount_value?: number | null
  discount_amount?: number | null
  /** delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف» (lib/delivery-cost.ts) */
  delivery_zone_id?: number | null
  delivery_cost?: number | null
  delivery_in_prices?: boolean | null
  payment_type?: string | null
  payment_details?: any
  so_type?: string | null
  validity_days?: number | null
  quotation_date?: string | null
  created_at?: string | null
  items?: QuotationItemInput[]
}

interface EditItem {
  key: string
  id?: number
  itemType: "stock" | "outsourced"
  itemCategory: ItemCategory
  productId: string
  productName: string
  outsourcedUnit: string
  supplierId: string
  supplierName: string
  quantity: number
  unitPrice: number
  unitCost?: number | null
  // Outsourced lines: selling price = cost + markup %. Not stored; worked out from cost and price on load.
  markup: number
  /** a line taken from free stored stock: the picked inventory row (lib/quotations/from-stock.ts), kept on save */
  fromInventoryId?: number | null
  /** the line's picture (kept on save) and whether it is the product's saved one ("With picture") */
  imageUrl?: string | null
  withProductPicture?: boolean
}

interface ApproveConvertQuotationDialogProps {
  quotation: QuotationInput
  /** the CEO / admin may change the delivery zones and their amounts from here */
  canEditZones?: boolean
  onOpenChange: (open: boolean) => void
  onApproved: (soNumber: string) => void
  // Called after the quotation was saved successfully (so the parent can refresh its list).
  onSaved?: () => void
}

let rowKeyCounter = 0
function nextRowKey() {
  rowKeyCounter += 1
  return `approve-row-${Date.now()}-${rowKeyCounter}`
}

const formatCurrency = (amount: number) => `${(amount || 0).toFixed(2)} EGP`

export function ApproveConvertQuotationDialog({ quotation, canEditZones = false, onOpenChange, onApproved, onSaved }: ApproveConvertQuotationDialogProps) {
  const { customers, products, suppliers, inventory } = useAppContext()
  const { t } = useI18n()

  const [customerId, setCustomerId] = useState(quotation.customer_id ? String(quotation.customer_id) : "")
  const [deliveryAddress, setDeliveryAddress] = useState(quotation.delivery_address || "")
  const [deliveryContactName, setDeliveryContactName] = useState(quotation.delivery_contact_name || "")
  const [deliveryContactPhone, setDeliveryContactPhone] = useState(quotation.delivery_contact_phone || "")
  const [notes, setNotes] = useState(quotation.notes || "")
  const [addressedTo, setAddressedTo] = useState(quotation.addressed_to || "")

  // Delivery (lib/delivery-cost.ts): the window shows and edits prices without the delivery; the amount is spread into
  // them when saved (pricesToSave), so removing a line or changing a quantity keeps the whole amount in the prices.
  const [start] = useState(() => {
    const choice = choiceFromRow(quotation)
    const stored = (quotation.items || []).map((i) => ({ quantity: i.quantity || 0, unitPrice: i.unit_price || 0 }))
    const base = basePrices(stored, choice)
    return { choice, stored: stored.map((l) => l.unitPrice), base: stored.map((l, k) => ({ quantity: l.quantity, unitPrice: base[k] })) }
  })
  const [items, setItems] = useState<EditItem[]>(() =>
    (quotation.items || []).map((item, k) => ({
      key: nextRowKey(),
      id: item.id,
      itemType: item.item_type === "outsourced" ? "outsourced" : "stock",
      itemCategory: (quotation.so_type === "MAINTENANCE_PARTS" ? "MAINTENANCE_PARTS" : "EQUIPMENT") as ItemCategory,
      productId: item.product_id ? String(item.product_id) : "",
      productName: item.product_name || "",
      outsourcedUnit: "unit",
      supplierId: suppliers.find((s) => s.name === item.supplier_name)?.id || "",
      supplierName: item.supplier_name || "",
      quantity: item.quantity || 0,
      unitPrice: start.base[k]?.unitPrice ?? (item.unit_price || 0),
      unitCost: item.unit_cost ?? null,
      markup: markupFrom(item.unit_cost, start.base[k]?.unitPrice ?? item.unit_price),
      fromInventoryId: item.from_inventory_id ?? null,
      imageUrl: item.image_url ?? null,
      withProductPicture: false,
    })),
  )
  // Each stock line's product picture, for the "With picture" tick box (lib/quotations/line-picture.ts)
  const productPictures = useProductPictures(items.map((item) => (item.itemType === "stock" ? item.productId : null)))

  const [delivery, setDelivery] = useState<DeliveryChoice>(start.choice)
  // the price each line is saved (and printed) with
  const savedPrices = useMemo(
    () => pricesToSave(items.map((i) => ({ quantity: i.quantity, unitPrice: i.unitPrice })), delivery, start),
    [items, delivery, start],
  )
  const linePrice = (k: number) => savedPrices[k] ?? items[k]?.unitPrice ?? 0
  const [discountType, setDiscountType] = useState<DiscountType>((quotation.discount_type as DiscountType) || "none")
  const [discountValue, setDiscountValue] = useState<number>(quotation.discount_value || 0)

  const isHybrid = quotation.payment_type === "hybrid"
  const [paymentType, setPaymentType] = useState<PaymentType>((quotation.payment_type as PaymentType) || "cash")
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails>(
    quotation.payment_details || {
      paymentType: (quotation.payment_type as PaymentType) || "cash",
      installmentMonths: 6,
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
    },
  )

  const handlePaymentDetailChange = (field: string, value: string | number) => {
    setPaymentDetails((prev) => ({ ...prev, [field]: value }))
  }

  const [approvalDocument, setApprovalDocument] = useState<File | null>(null)
  // The new sales order's number: empty = the next automatic one
  const [soManualNumber, setSoManualNumber] = useState("")
  // the customer's PO number (optional; sent to the tax portal on the invoice when given)
  const [customerPo, setCustomerPo] = useState("")
  const [isBlanket, setIsBlanket] = useState(false)
  const [saving, setSaving] = useState(false)
  const [printing, setPrinting] = useState(false)
  const [uploadingDocument, setUploadingDocument] = useState(false)
  const approveInFlight = useRef(false)

  // Approve & Convert uses the values stored on the quotation, so any edit made in this
  // dialog has to be saved first. The signature below describes everything the user can
  // edit; the form is "dirty" while it differs from the last saved (or initially loaded) state.
  const currentSignature = JSON.stringify({
    customerId,
    deliveryAddress,
    deliveryContactName,
    deliveryContactPhone,
    notes,
    addressedTo,
    items: items.map(({ key: _key, ...rest }) => rest),
    discountType,
    discountValue,
    paymentType,
    paymentDetails,
    delivery,
  })
  const [savedSignature, setSavedSignature] = useState(() => currentSignature)
  const hasUnsavedChanges = currentSignature !== savedSignature

  const aggregatedInventory = useMemo(() => {
    const totals = new Map<string, number>()
    for (const inv of inventory) {
      if ((inv as any).isReturned) continue
      totals.set(inv.productId, (totals.get(inv.productId) || 0) + (inv.quantity || 0))
    }
    return Array.from(totals.entries()).map(([productId, quantity]) => ({ productId, quantity }))
  }, [inventory])

  // New quotation workflow: free stock for this quotation (on hand minus what orders and other waiting quotations
  // hold, this quotation's own hold left out), from the server, so "N missing" matches what conversion will say.
  const newWorkflow = isNewQuotationWorkflow()
  const [freeForQuotation, setFreeForQuotation] = useState<Record<string, number>>({})
  const stockProductKey = [...new Set(items.filter((i) => i.itemType === "stock" && i.productId).map((i) => i.productId))].sort().join(",")
  useEffect(() => {
    if (!newWorkflow || !stockProductKey) return
    let cancelled = false
    fetch(`/api/sales-quotations/availability?quotation_id=${quotation.id}&product_ids=${stockProductKey}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((body) => {
        if (!cancelled && body?.availability) setFreeForQuotation(body.availability)
      })
      .catch(() => {})
    return () => {
      cancelled = true
    }
  }, [newWorkflow, stockProductKey, quotation.id])

  // Price requests (PRs) made for this quotation, often to several suppliers. "Choose supplier costs" lists every
  // price offered for each outsourced line; the person picks one per line.
  const [requestPriceOpen, setRequestPriceOpen] = useState(false)
  const [priceRequests, setPriceRequests] = useState<any[]>([])
  const loadPriceRequests = () =>
    fetch(`/api/po-requests?sales_quotation_id=${quotation.id}`)
      .then((r) => (r.ok ? r.json() : []))
      .then((rows) => setPriceRequests(Array.isArray(rows) ? rows : []))
      .catch(() => {})
  useEffect(() => {
    loadPriceRequests()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [quotation.id])
  const numberedLines = items.map((item, index) => ({ ...item, lineNo: index + 1, outsourced: item.itemType === "outsourced" }))
  const offers = supplierOffers(numberedLines, priceRequests)
  const hasOffers = Object.keys(offers).length > 0
  const [chooseCostsOpen, setChooseCostsOpen] = useState(false)
  // line number -> chosen offer (key "requestId") while the chooser is open
  const [chosen, setChosen] = useState<Record<number, string>>({})
  const offerKey = (o: SupplierOffer) => String(o.requestId)
  const openChooseCosts = () => {
    const initial: Record<number, string> = {}
    for (const line of numberedLines) {
      const current = (offers[line.lineNo] || []).find((o) => o.price === line.unitCost && (!line.supplierName || o.supplierName === line.supplierName))
      if (current) initial[line.lineNo] = offerKey(current)
    }
    setChosen(initial)
    setChooseCostsOpen(true)
  }
  const handleApplyChosenCosts = () => {
    setItems((prev) =>
      prev.map((item, index) => {
        const offer = (offers[index + 1] || []).find((o) => offerKey(o) === chosen[index + 1])
        return offer ? applyChosenCost({ ...item, lineNo: index + 1, outsourced: true }, offer) : item
      }).map(({ lineNo: _lineNo, outsourced: _outsourced, ...item }: any) => item as EditItem),
    )
    setChooseCostsOpen(false)
  }

  // Cost / markup / price of an outsourced line move together: cost or markup sets the price; a typed price sets the markup.
  const updateCost = (key: string, unitCost: number | null) =>
    setItems((prev) =>
      prev.map((item) =>
        item.key !== key ? item : { ...item, unitCost, unitPrice: unitCost ? priceWithMarkup(unitCost, item.markup) : item.unitPrice },
      ),
    )
  const updateMarkup = (key: string, markup: number) =>
    setItems((prev) =>
      prev.map((item) =>
        item.key !== key ? item : { ...item, markup, unitPrice: item.unitCost ? priceWithMarkup(item.unitCost, markup) : item.unitPrice },
      ),
    )
  const updatePrice = (key: string, unitPrice: number) =>
    setItems((prev) =>
      prev.map((item) =>
        item.key !== key
          ? item
          : { ...item, unitPrice, markup: item.itemType === "outsourced" && item.unitCost ? markupFrom(item.unitCost, unitPrice) : item.markup },
      ),
    )
  const [markupForAll, setMarkupForAll] = useState("")
  const handleMarkupForAll = () => {
    const markup = Number(markupForAll)
    if (!Number.isFinite(markup) || markupForAll.trim() === "") return
    setItems((prev) =>
      prev.map((item) =>
        item.itemType !== "outsourced"
          ? item
          : { ...item, markup, unitPrice: item.unitCost ? priceWithMarkup(item.unitCost, markup) : item.unitPrice },
      ),
    )
  }

  const handleRequestPrice = () => {
    if (hasUnsavedChanges) {
      alert(fill(t("chain.save-first"), { button: t("quote-convert.save-print") }))
      return
    }
    setRequestPriceOpen(true)
  }

  const getAvailableStock = (productId: string): number | null => {
    if (!productId) return null
    if (newWorkflow) return productId in freeForQuotation ? freeForQuotation[productId] : null
    const entry = aggregatedInventory.find((inv) => inv.productId === productId)
    return entry ? entry.quantity : 0
  }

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
        markup: 0,
      },
    ])
  }

  const updateItem = (key: string, patch: Partial<EditItem>) => {
    setItems((prev) => prev.map((item) => (item.key === key ? { ...item, ...patch } : item)))
  }

  // The lines in the quotation's order (line_no); dragging or the up / down buttons change it, and Save writes it.
  const lineOrdering = useLineOrdering(
    items,
    setItems,
    (item) => [item.productName, item.productId ? products.find((p) => String(p.id) === item.productId)?.sku : null, item.supplierName],
    (item) => item.key,
  )

  const removeItem = (key: string) => {
    setItems((prev) => prev.filter((item) => item.key !== key))
  }

  const handleSelectStockProduct = (key: string, productId: string) => {
    const product = products.find((p) => p.id === productId)
    const previous = items.find((item) => item.key === key)
    updateItem(key, {
      productId,
      productName: product?.productName || "",
      unitPrice: product?.unitPrice || 0,
      // the previous product's picture does not belong to this one; an uploaded picture stays
      ...(previous?.withProductPicture ? { imageUrl: null, withProductPicture: false } : {}),
    })
  }

  // Matches the 14% VAT applied everywhere else in the app.
  const VAT_RATE = 0.14
  const baseSubtotal = items.reduce((sum, item) => sum + item.quantity * item.unitPrice, 0)
  const subtotal = items.reduce((sum, item, k) => sum + item.quantity * linePrice(k), 0)
  const { discountAmount, netTotal: subtotalAfterDiscount } = calculateDiscount(subtotal, discountType, discountValue)
  const vatAmount = subtotalAfterDiscount * VAT_RATE
  const netTotal = subtotalAfterDiscount + vatAmount

  const formatDateAr = (dateStr: string | null | undefined) => {
    if (!dateStr) return "-"
    const date = new Date(dateStr)
    if (Number.isNaN(date.getTime())) return "-"
    const day = String(date.getDate()).padStart(2, "0")
    const month = String(date.getMonth() + 1).padStart(2, "0")
    const year = date.getFullYear()
    return `${day}/${month}/${year}`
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

  // Prints the quotation using the current in-dialog (post-edit) state, so the customer
  // can be shown the updated terms before the quotation is actually converted to an SO.
  // Saves the current in-dialog edits back to the quotation (without approving or
  // converting it) and then opens the print-ready copy, so the printed document always
  // matches what's stored.
  const handleSaveAndPrintQuotation = async () => {
    if (items.length === 0) {
      alert(t("common.please-add-at-least-one"))
      return
    }
    const invalidItem = items.find((item) => {
      if (item.itemType === "stock") return !item.productId || item.quantity <= 0 || item.unitPrice < 0
      return !item.productName.trim() || item.quantity <= 0 || item.unitPrice < 0
    })
    if (invalidItem) {
      alert(t("so-edit.fill-item-details"))
      return
    }

    const customer = customers.find((c) => c.id === customerId)
    const customerName = customer?.name || quotation.customer_name
    const customerPhone = customer?.phone || quotation.customer_phone
    const customerEmail = customer?.email || quotation.customer_email

    const signatureAtSave = currentSignature
    setPrinting(true)
    try {
      const payloadItems = items.map((item, k) => ({
        product_id: item.itemType === "stock" ? item.productId || null : null,
        product_name: item.productName,
        quantity: item.quantity,
        unit_price: linePrice(k),
        unit_cost: item.itemType === "outsourced" ? item.unitCost ?? null : null,
        item_type: item.itemType === "stock" ? "inventory" : "outsourced",
        supplier_name: item.itemType === "outsourced" ? item.supplierName : null,
        from_inventory_id: item.itemType === "outsourced" ? item.fromInventoryId ?? null : null,
        image_url: item.imageUrl || null,
        with_product_picture: Boolean(item.withProductPicture && item.itemType === "stock" && item.productId),
      }))

      const saveResponse = await fetch("/api/sales-quotations", {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quotation_id: quotation.id,
          customer_id: customerId ? Number(customerId) : null,
          customer_name: customerName,
          addressed_to: addressedTo,
          customer_phone: customerPhone,
          customer_email: customerEmail,
          delivery_address: deliveryAddress,
          delivery_contact_name: deliveryContactName,
          delivery_contact_phone: deliveryContactPhone,
          notes,
          discount_type: discountType,
          discount_value: discountValue,
          discount_amount: discountAmount,
          delivery_zone_id: delivery.zoneId,
          delivery_cost: delivery.zoneId === null ? null : delivery.amount ?? 0,
          delivery_in_prices: delivery.zoneId !== null && delivery.inPrices,
          subtotal: subtotalAfterDiscount,
          tax: vatAmount,
          total: netTotal,
          net_total: netTotal,
          payment_type: paymentType,
          payment_details: isHybrid
            ? quotation.payment_details
            : normalizeQuotationPaymentDetails(paymentType, paymentDetails),
          items: payloadItems,
        }),
      })

      if (!saveResponse.ok) {
        const error = await saveResponse.json()
        throw new Error(error.error || "Failed to save quotation changes")
      }
      // The pictures column is not in the database yet (scripts/sql/2026-11-25-quote-pictures.sql): say so plainly
      const saved = await saveResponse.json().catch(() => ({}))
      if (saved?.pictures_not_saved) alert(t("sq.pictures-not-saved"))

      // Confirm what was stored: re-read the quotation and compare the item count with what was sent,
      // so a save that silently lost lines is reported instead of looking successful.
      const verifyResponse = await fetch(`/api/sales-quotations?id=${quotation.id}`)
      if (!verifyResponse.ok) {
        throw new Error("The quotation was saved but could not be re-read to verify it. Please reopen it and check the items.")
      }
      const verifyData = await verifyResponse.json()
      const storedItemCount = (verifyData.quotation?.items || []).length
      if (storedItemCount !== payloadItems.length) {
        throw new Error(
          `Saved items do not match: sent ${payloadItems.length} item(s) but ${storedItemCount} are stored. Please reopen the quotation and check it.`,
        )
      }
      setSavedSignature(signatureAtSave)
      onSaved?.()

    const printTotals = computeTotals({ subtotal, discountType, discountValue })

    // a thumbnail column only when a line has a picture (lib/quotations/line-picture.ts)
    const showPictures = hasPictureColumn(items.map((item) => ({ image_url: item.imageUrl })))
    const itemsHtml = items
      .map((item, idx) => {
        const unitPrice = linePrice(idx)
        const itemTotal = item.quantity * unitPrice
        return `
        <tr>
          <td class="center">${idx + 1}</td>${pictureCellHtml(showPictures, item.imageUrl)}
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

    const quotationDateStr = quotation.quotation_date || quotation.created_at || new Date().toISOString()
    const validityDays = quotation.validity_days || 30
    const validUntil = new Date(new Date(quotationDateStr).getTime() + validityDays * 24 * 60 * 60 * 1000)

    const printWindow = window.open("", "_blank")
    if (!printWindow) return

    printWindow.document.write(`
<!DOCTYPE html>
<html dir="rtl" lang="ar">
<head>
  <meta charset="UTF-8">
  <title>عرض سعر - ${escapeHtml(quotation.quotation_number)}</title>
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
    .terms-section { margin-top: 8mm; font-size: 10pt; }
    .terms-section li { margin-bottom: 3px; }
    @media print { body { margin: 0; padding: 0; } }${TOTALS_BLOCK_CSS}${showPictures ? QUOTE_PICTURE_CSS : ""}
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
  <div class="doc-title">عرض سعر</div>

  <!-- Quotation Info -->
  <table class="header-table">
    <tr>
      <td style="width: 25%;"><strong>رقم العرض:</strong></td>
      <td style="width: 25%;">${escapeHtml(quotation.quotation_number)}</td>
      <td style="width: 25%;"><strong>التاريخ:</strong></td>
      <td style="width: 25%;">${formatDateAr(quotationDateStr)}</td>
    </tr>
    ${
      quotation.quotation_request_number
        ? `
    <tr>
      <td><strong>رقم طلب التسعير:</strong></td>
      <td colspan="3">${escapeHtml(quotation.quotation_request_number)}</td>
    </tr>`
        : ""
    }
    <tr>
      <td><strong>صالح حتى:</strong></td>
      <td>${formatDateAr(validUntil.toISOString())}</td>
      <td><strong>مدة الصلاحية:</strong></td>
      <td>${validityDays} يوم</td>
    </tr>
    <tr>
      <td colspan="4"><strong>السادة:</strong> ${escapeHtml(quoteAddressee({ addressed_to: addressedTo, customer_name: customerName }))}</td>
    </tr>
    ${
      customerPhone
        ? `
    <tr>
      <td><strong>الهاتف:</strong></td>
      <td>${ltrText(customerPhone)}</td>
      <td><strong>البريد الإلكتروني:</strong></td>
      <td>${ltrText(customerEmail || "-")}</td>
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
        <th style="width: 6%;">م</th>${pictureHeadHtml(showPictures)}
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
${renderTotalsBlock(printTotals, { total: "إجمالي العرض" })}

  ${isHybrid ? "" : paymentTermsHtml}

  <!-- General Terms -->
  <div class="terms-section">
    <div style="font-weight: 700; margin-bottom: 5px;">الشروط والأحكام:</div>
    <ul style="padding-right: 20px;">
      <li>هذا العرض صالح لمدة ${validityDays} يوم من تاريخ الإصدار</li>
      <li>الأسعار قابلة للتغيير بعد انتهاء فترة الصلاحية</li>
      <li>مواعيد التسليم تقديرية وتخضع للتوافر</li>
      <li>جميع المدفوعات يجب أن تتم وفقاً للجدول المتفق عليه</li>
    </ul>
  </div>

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
      if (showPictures) printWhenPicturesLoaded(printWindow)
      else printWindow.print()
    } catch (error) {
      console.error("Error saving quotation before printing:", error)
      alert(error instanceof Error ? error.message : t("quote-convert.save-failed"))
    } finally {
      setPrinting(false)
    }
  }

  const handleApproveAndConvert = async () => {
    if (approveInFlight.current) return
    if (hasUnsavedChanges) {
      alert(fill(t("quote-convert.unsaved-changes"), { button: `"${t("quote-convert.save-print")}"` }))
      return
    }
    if (!approvalDocument) {
      alert(t("quote-convert.upload-required"))
      return
    }
    if (!isHybrid && getPaymentKind(paymentType) === "single" && !/^\d{4}-\d{2}-\d{2}$/.test(String((paymentDetails as any).dueDate || ""))) {
      alert(t("quote-convert.payment-due-date-required"))
      return
    }
    if (items.length === 0) {
      alert(t("common.please-add-at-least-one"))
      return
    }
    const invalidItem = items.find((item) => {
      if (item.itemType === "stock") return !item.productId || item.quantity <= 0 || item.unitPrice < 0
      return !item.productName.trim() || item.quantity <= 0 || item.unitPrice < 0
    })
    if (invalidItem) {
      alert(t("so-edit.fill-item-details"))
      return
    }

    approveInFlight.current = true
    setSaving(true)
    setUploadingDocument(true)
    try {
      const formData = new FormData()
      formData.append("file", approvalDocument)
      formData.append("quotation_id", String(quotation.id))
      formData.append("document_type", "approval")

      const uploadResponse = await fetch("/api/documents/upload", {
        method: "POST",
        body: formData,
      })

      // The approval document is required: if it could not be stored, stop before creating the sales order.
      const uploadResult = uploadResponse.ok ? await uploadResponse.json().catch(() => null) : null
      const documentUrl: string = uploadResult?.url || ""
      if (!documentUrl) {
        throw new Error(t("error.upload-failed"))
      }
      setUploadingDocument(false)

      // The server converts the stored quotation; only the quotation id and the approval document are sent.
      const response = await fetch("/api/sales-quotations/approve", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          quotation_id: quotation.id,
          approval_document_url: documentUrl,
          manualNumber: manualNumberValue(soManualNumber),
          customerPo: customerPo.trim() || null,
          ...(isBlanket ? { isBlanket: true } : {}),
        }),
      })

      if (!response.ok) {
        const error = await response.json()
        throw new Error(error.error || "Failed to approve quotation")
      }

      const { sales_order, missing } = await response.json()
      // New workflow: a short order is still created; say what it waits for (it shows in Missing Items).
      if (Array.isArray(missing) && missing.length > 0) {
        const lines = missing.map((m: { name: string; missing: number }) => `${m.name}: ${m.missing}`).join("\n")
        alert(fill(t("quote-convert.converted-with-missing"), { number: sales_order.so_number, lines }))
      }
      onApproved(sales_order.so_number)
    } catch (error) {
      console.error("Error approving quotation:", error)
      alert(error instanceof Error ? error.message : t("common.failed-to-approve-quotation"))
    } finally {
      approveInFlight.current = false
      setSaving(false)
      setUploadingDocument(false)
    }
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
        <DialogContent className="sm:max-w-4xl max-h-[90vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("quote-convert.title")} {quotation.quotation_number}</DialogTitle>
          <ChainLine quotationId={quotation.id} />
          <DialogDescription>
            {t("quote-convert.description")}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-6 py-2">
          {/* Customer & delivery info */}
          <div className="border rounded-lg p-4 space-y-4">
            <h3 className="font-semibold text-sm">{t("so-edit.customer-delivery")}</h3>
            <p className="text-xs text-muted-foreground">
              {t("quote-convert.quoted-to")} {quotation.customer_name}
              {quotation.customer_phone ? <> • <bdi dir="ltr">{quotation.customer_phone}</bdi></> : ""}
              {quotation.customer_email ? <> • <bdi dir="ltr">{quotation.customer_email}</bdi></> : ""}
            </p>
            {quotation.addressed_to ? (
              <p className="text-xs text-muted-foreground">
                {t("sq.addressed-to")}: <span className="font-medium text-foreground">{quotation.addressed_to}</span>
              </p>
            ) : null}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label>{t("so.customer")}</Label>
                <Select value={customerId} onValueChange={setCustomerId}>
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
                <Label htmlFor="approve-addressed-to">{t("sq.addressed-to")}</Label>
                <Input
                  id="approve-addressed-to"
                  value={addressedTo}
                  maxLength={200}
                  placeholder={t("sq.addressed-to-placeholder")}
                  onChange={(e) => setAddressedTo(e.target.value)}
                />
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
                <Button size="sm" variant="outline" onClick={handleRequestPrice}>
                  {t("chain.request-price")}
                </Button>
                {hasOffers && (
                  <Button size="sm" variant="outline" onClick={openChooseCosts}>
                    {t("chain.choose-costs")}
                  </Button>
                )}
              </div>
            </div>
            {items.some((item) => item.itemType === "outsourced") && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="space-y-1">
                  <Label className="text-xs" htmlFor="markup-for-all">{t("chain.markup-all")}</Label>
                  <Input
                    id="markup-for-all"
                    type="number"
                    step="0.1"
                    className="w-28"
                    value={markupForAll}
                    onChange={(e) => setMarkupForAll(e.target.value)}
                  />
                </div>
                <Button size="sm" variant="outline" onClick={handleMarkupForAll} disabled={markupForAll.trim() === ""}>
                  {t("chain.markup-apply")}
                </Button>
              </div>
            )}

            {items.length === 0 ? (
              <p className="text-sm text-muted-foreground text-center py-6">
                {t("quote-convert.no-items")}
              </p>
            ) : (
              <div className="space-y-3">
                <LineSearchBox ordering={lineOrdering} inputId="approve-line-search" />
                {lineOrdering.visible.map((index) => {
                  const item = items[index]
                  const stockLimit = item.itemType === "stock" ? getAvailableStock(item.productId) : null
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
                      {item.itemType === "stock" ? (
                        <div className="col-span-2 lg:col-span-6 space-y-1">
                          <Label className="text-xs">{t("field.product")}</Label>
                          <ProductSearchCombobox
                            products={products.map((p) => ({ id: p.id, productName: p.productName, sku: p.sku }))}
                            inventory={aggregatedInventory}
                            warehouseId="all"
                            value={item.productId || undefined}
                            onSelect={(productId) => handleSelectStockProduct(item.key, productId)}
                          />
                          {newWorkflow ? (
                            <StockShortfallNote free={stockLimit} requested={item.quantity} />
                          ) : (
                            stockLimit !== null && (
                              <p className="text-xs text-muted-foreground">{stockLimit} {t("common.in-stock")}</p>
                            )
                          )}
                        </div>
                      ) : (
                        <>
                          <div className="col-span-2 lg:col-span-3 space-y-1">
                            <Label className="text-xs">{t("common.item-name")}</Label>
                            <Input
                              value={item.productName}
                              onChange={(e) => updateItem(item.key, { productName: e.target.value })}
                            />
                          </div>
                          <div className="col-span-2 lg:col-span-3 space-y-1">
                            <Label className="text-xs">{t("field.supplier")}</Label>
                            <Select
                              value={item.supplierName || ""}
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
                      {item.itemType === "outsourced" && (
                        <>
                          <div className="col-span-1 lg:col-span-2 space-y-1">
                            <Label className="text-xs">{t("chain.cost")}</Label>
                            <Input
                              type="number"
                              min="0"
                              step="0.01"
                              value={item.unitCost ?? ""}
                              onChange={(e) => updateCost(item.key, e.target.value === "" ? null : Number(e.target.value) || 0)}
                            />
                          </div>
                          <div className="col-span-1 lg:col-span-1 space-y-1">
                            <Label className="text-xs">{t("so.markup")}</Label>
                            <Input
                              type="number"
                              step="0.1"
                              value={item.markup}
                              onChange={(e) => updateMarkup(item.key, Number(e.target.value) || 0)}
                            />
                          </div>
                        </>
                      )}
                      <div className="col-span-1 lg:col-span-1 space-y-1">
                        <Label className="text-xs">{t("quantity")}</Label>
                        <Input
                          type="number"
                          min="1"
                          value={item.quantity}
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
                          onChange={(e) => updatePrice(item.key, Number(e.target.value) || 0)}
                        />
                      </div>
                      <div className="col-span-1 lg:col-span-2 space-y-1">
                        <Label className="text-xs">{t("total")}</Label>
                        <div className="text-sm font-medium pt-2 whitespace-nowrap">
                          {formatCurrency(item.quantity * item.unitPrice)}
                        </div>
                      </div>
                      <div className="col-span-1 lg:col-span-1 flex justify-end">
                        <Button variant="destructive" size="icon" aria-label={t("action.remove-item")} onClick={() => removeItem(item.key)}>
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                      <div className="col-span-2 lg:col-span-12">
                        <LinePictureControl
                          id={item.key}
                          value={{ image_url: item.imageUrl, with_product_picture: item.withProductPicture }}
                          onChange={(next) => updateItem(item.key, { imageUrl: next.image_url ?? null, withProductPicture: Boolean(next.with_product_picture) })}
                          isProductLine={item.itemType === "stock" && Boolean(item.productId)}
                          productPicture={item.productId ? productPictures[Number(item.productId)] : undefined}
                        />
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
          </div>

          {/* Delivery: zone, amount, «إضافة التوصيل إلى أسعار الأصناف» */}
          <DeliveryFields
            value={delivery}
            onChange={setDelivery}
            itemsValue={baseSubtotal}
            canEditZones={canEditZones}
          />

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
                {t("quote-convert.hybrid-note")}
              </p>
            ) : (
              <>
                <PaymentTypeSelector value={paymentType} onChange={setPaymentType} />
                {/* owner 2026-12-30: "when making a sales order a date should be chosen"; the invoices fall due on it */}
                {getPaymentKind(paymentType) === "single" && (
                  <div className="space-y-1">
                    <Label htmlFor="so-payment-due-date">{t("quote-convert.payment-due-date")} *</Label>
                    <Input
                      id="so-payment-due-date"
                      type="date"
                      value={(paymentDetails as any).dueDate || ""}
                      onChange={(e) => handlePaymentDetailChange("dueDate", e.target.value)}
                      disabled={saving}
                      className="max-w-xs"
                    />
                    <p className="text-xs text-muted-foreground">{t("quote-convert.payment-due-date-help")}</p>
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

          {/* The sales order number (optional) */}
          <DocNumberField id="so-manual-number" value={soManualNumber} onChange={setSoManualNumber} disabled={saving} />

          {/* The customer's purchase order number (optional) */}
          <div className="space-y-1">
            <Label htmlFor="so-customer-po">{t("so.customer-po")}</Label>
            <Input id="so-customer-po" value={customerPo} maxLength={100} onChange={(e) => setCustomerPo(e.target.value)} disabled={saving} placeholder={t("so.customer-po-placeholder")} />
            <p className="text-xs text-muted-foreground">{t("so.customer-po-help")}</p>
          </div>

          {/* owner 2026-12-30: label blanket orders (a label and a filter only) */}
          <div className="flex items-start gap-2">
            <Checkbox id="so-blanket" checked={isBlanket} onCheckedChange={(v) => setIsBlanket(v === true)} disabled={saving} />
            <div className="space-y-0.5">
              <Label htmlFor="so-blanket">{t("so.blanket-order")}</Label>
              <p className="text-xs text-muted-foreground">{t("so.blanket-help")}</p>
            </div>
          </div>

          {/* Approval document */}
          <div className="border rounded-lg p-4 space-y-2">
            <Label htmlFor="approval-document">{t("quote-convert.approval-document")}</Label>
            <Input
              id="approval-document"
              type="file"
              accept=".pdf,.jpg,.jpeg,.png,.doc,.docx"
              onChange={(e) => {
                const file = e.target.files?.[0]
                if (file) setApprovalDocument(file)
              }}
            />
            {approvalDocument && <p className="text-sm text-muted-foreground">{t("quote-convert.selected")} {approvalDocument.name}</p>}
            <p className="text-xs text-muted-foreground">
              {t("quote-convert.upload-hint")}
            </p>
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
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={saving || printing}>
            {t("cancel")}
          </Button>
          <Button
            variant="outline"
            onClick={handleSaveAndPrintQuotation}
            disabled={saving || printing}
            className="gap-2"
          >
            {printing ? <Loader2 className="h-4 w-4 animate-spin" /> : <Printer className="h-4 w-4" />}
            {t("quote-convert.save-print")}
          </Button>
          {hasUnsavedChanges && (
            <span className="self-center text-sm text-amber-700 me-auto">{t("quote-convert.save-before-approving")}</span>
          )}
          <Button onClick={handleApproveAndConvert} disabled={saving || printing || !approvalDocument || hasUnsavedChanges}>
            {saving ? <Loader2 className="w-4 h-4 animate-spin me-2" /> : <Upload className="w-4 h-4 me-2" />}
            {saving ? (uploadingDocument ? t("common.uploading") : t("quote-convert.approving")) : t("common.approve-convert-to-so")}
          </Button>
        </DialogFooter>
        {requestPriceOpen && (
          <RequestPriceDialog
            open={requestPriceOpen}
            onOpenChange={setRequestPriceOpen}
            quotation={{ id: quotation.id, quotation_number: quotation.quotation_number }}
            lines={items.map((item, index) => ({
              lineNo: index + 1,
              productId: item.productId ? Number(item.productId) : null,
              productName: item.productName,
              quantity: item.quantity,
              outsourced: item.itemType === "outsourced",
              missing: item.itemType === "stock" ? stockShortfall(item.quantity, getAvailableStock(item.productId)) : 0,
            }))}
            suppliers={suppliers}
            onCreated={loadPriceRequests}
          />
        )}
        {chooseCostsOpen && (
          <Dialog open={chooseCostsOpen} onOpenChange={setChooseCostsOpen}>
            <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
              <DialogHeader>
                <DialogTitle>{t("chain.choose-costs")}</DialogTitle>
                <DialogDescription>{t("chain.choose-costs-help")}</DialogDescription>
              </DialogHeader>
              <div className="space-y-3">
                {numberedLines
                  .filter((line) => offers[line.lineNo])
                  .map((line) => (
                    <div key={line.key} className="border rounded-md p-3 space-y-2">
                      <div className="text-sm font-medium">
                        {line.lineNo}. {line.productName} <span className="text-muted-foreground">× {line.quantity}</span>
                      </div>
                      <div className="flex flex-wrap gap-2">
                        {offers[line.lineNo].map((offer) => {
                          const selected = chosen[line.lineNo] === offerKey(offer)
                          return (
                            <Button
                              key={offerKey(offer)}
                              size="sm"
                              variant={selected ? "default" : "outline"}
                              aria-pressed={selected}
                              onClick={() =>
                                setChosen((prev) => {
                                  const next = { ...prev }
                                  if (selected) delete next[line.lineNo]
                                  else next[line.lineNo] = offerKey(offer)
                                  return next
                                })
                              }
                              className="h-auto py-1.5 flex-col items-start"
                            >
                              <span className="font-semibold">{formatCurrency(offer.price)}</span>
                              <span className="text-xs opacity-80">
                                {offer.supplierName || "-"} · {offer.requestNumber}
                              </span>
                              {offer.productName && !sameItemName(offer.productName, line.productName) && (
                                <span className="text-xs opacity-80">{offer.productName}</span>
                              )}
                            </Button>
                          )
                        })}
                      </div>
                    </div>
                  ))}
              </div>
              <DialogFooter>
                <Button variant="outline" onClick={() => setChooseCostsOpen(false)}>
                  {t("cancel")}
                </Button>
                <Button onClick={handleApplyChosenCosts} disabled={Object.keys(chosen).length === 0}>
                  {t("chain.choose-costs-apply")}
                </Button>
              </DialogFooter>
            </DialogContent>
          </Dialog>
        )}
      </DialogContent>
    </Dialog>
  )
}
