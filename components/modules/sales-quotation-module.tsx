"use client"

import { useState, useRef, useEffect, useMemo } from "react"
import { amountInPrices, NO_DELIVERY, spreadPrices, type DeliveryChoice } from "@/lib/delivery-cost"
import { DeliveryFields } from "@/components/delivery/delivery-fields"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Textarea } from "@/components/ui/textarea"
import { Badge } from "@/components/ui/badge"
import { Trash2, FileText, Printer, Package, Upload, UserPlus, FileClock, Plus, Camera, ChevronDown } from "lucide-react"
import { useAppContext } from "@/lib/app-context"
import { cn } from "@/lib/utils"
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import type { UserRole, Customer, PaymentType, PaymentDetails } from "@/lib/types"
import { SupplierQuoteComparison } from "@/components/sales-quotation/supplier-quote-comparison"
import { RequestPriceButton } from "@/components/sales-quotation/request-price-button"
import { ProductSearchCombobox } from "@/components/product-search-combobox"
import { getCitiesForCountry } from "@/lib/countries-data"
import {
  PaymentTypeSelector,
  InstallmentFields,
  HybridFields,
  PaymentScheduleEditor,
  type PaymentScheduleEntry,
} from "@/components/payment"
import { DiscountFields, calculateDiscount, type DiscountType } from "@/components/discount"
import { OrderSummaryCard } from "@/components/order-summary-card"
import { getOrCreateClientId } from "@/lib/client-id"
import * as XLSX from "xlsx"
import { normalizeQuotationPaymentDetails } from "@/lib/payment-type"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { formatMoney } from "@/lib/format"
import { STORED_PREFIX, freeStockChoices, productFreeStock, storedAvailable, storedIdOf } from "@/lib/free-stock"
import { formatDate } from "@/lib/format"
import { PageHeader } from "@/components/erp/page-header"
import { Money } from "@/components/erp/money"
import { DocNumberField, manualNumberValue } from "@/components/erp/doc-number-field"
import { openPendingWindow } from "@/lib/print/pending-window"
import { isNewQuotationWorkflow, isMaintenanceLive } from "@/lib/workflow-switch"
import { readItemRows } from "@/lib/excel/read-item-rows"
import { shrinkPhoto } from "@/lib/shrink-photo"
import type { PhotoItem } from "@/lib/quotations/read-items"
import { photoNumbers, postPhotoRead } from "@/lib/photo-retry"
import { StockShortfallNote } from "@/components/sales-quotation/stock-shortfall-note"
import { LinePictureControl, useProductPictures } from "@/components/sales-quotation/line-picture-control"
import { LineMoveControls, LineSearchBox, lineRowDragClass, useLineOrdering } from "@/components/shared/line-order-controls"
import { SendToCustomerButton } from "@/components/email/send-to-customer-dialog"

interface QuotationItem {
  id: string
  item_type: "inventory" | "outsourced"
  product_id?: number
  product_name: string
  quantity: number
  unit_price: number
  markup: number
  supplier_name?: string
  /** "Add from inventory" picked a free stored outsourced item: its inventory row (saved as an outsourced line) */
  from_inventory_id?: string
  /** that item's stock cost per unit */
  stored_cost?: number
  /** the line's picture (lib/quotations/line-picture.ts): an uploaded one, or the product's when with_product_picture */
  image_url?: string | null
  /** "With picture": use the catalogue product's saved picture */
  with_product_picture?: boolean
}

interface SalesQuotationModuleProps {
  userRole: UserRole
  embedded?: boolean
}

/** A typed quotation number the server refused; its message is shown as is. */
class NumberError extends Error {}

export function SalesQuotationModule({ userRole, embedded = false }: SalesQuotationModuleProps) {
  const { t, language } = useI18n()
  const { products, customers, addCustomer, suppliers, inventory } = useAppContext()

  // Aggregate available (non-returned) stock per product across all warehouses
  const aggregatedInventory = useMemo(() => {
    const totals = new Map<string, number>()
    for (const inv of inventory) {
      if ((inv as any).isReturned) continue
      totals.set(inv.productId, (totals.get(inv.productId) || 0) + (inv.quantity || 0))
    }
    return Array.from(totals.entries()).map(([productId, quantity]) => ({ productId, quantity }))
  }, [inventory])

  const newWorkflow = isNewQuotationWorkflow()
  const getAvailableStock = (productId?: number | null): number | null => {
    if (productId === undefined || productId === null) return null
    // New quotation workflow: free stock = on hand minus what orders and other waiting quotations hold (read from a
    // non-returned row of the product: a returned row's `available` is always 0, lib/free-stock.ts).
    if (newWorkflow) return productFreeStock(inventory as any[], productId)
    const entry = aggregatedInventory.find((inv) => inv.productId === productId.toString())
    return entry ? entry.quantity : 0
  }
  // "Add from inventory" (owner, 2026-11-18): every item free to sell, the same list the sales order form offers:
  // catalogue products with free stock, then free stored outsourced items by name with their cost (lib/free-stock.ts),
  // then the catalogue products without free stock (a quotation may ask for more than is free).
  const inventoryChoices = useMemo(() => freeStockChoices(products as any[], inventory as any[], { includeOutOfStock: true }), [products, inventory])
  const storedRowOf = (inventoryId?: string) =>
    inventoryId ? (inventory as any[]).find((inv) => !inv.productId && String(inv.inventoryId ?? inv.id) === String(inventoryId)) : undefined
  const lineStock = (item: QuotationItem): number | null =>
    item.from_inventory_id ? storedAvailable(storedRowOf(item.from_inventory_id)) : getAvailableStock(item.product_id)

  // Draft persistence: lets the user save multiple in-progress quotations and pick which one to
  // resume, e.g. when juggling several quotes at once or logging out mid-creation.
  // There are no real accounts here (see login-page.tsx), so drafts are keyed by a stable
  // per-browser id rather than the per-login User.id, which is regenerated on every login and
  // would never match across a logout/login cycle.
  const [draftOwnerKey, setDraftOwnerKey] = useState<string | null>(null)
  const [drafts, setDrafts] = useState<{ id: string; form_data: any; updated_at: string }[]>([])
  const [activeDraftId, setActiveDraftId] = useState<string | null>(null)
  const [isDraftsLoaded, setIsDraftsLoaded] = useState(false)
  const [isSavingDraft, setIsSavingDraft] = useState(false)
  const [showDraftsPanel, setShowDraftsPanel] = useState(false)
  const draftSaveTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Customer selection
  const [selectedCustomerId, setSelectedCustomerId] = useState("")

  const [customerName, setCustomerName] = useState("")
  // Optional name the quotation is made out to (printed instead of the customer name; lib/quotations/addressed-to.ts)
  const [addressedTo, setAddressedTo] = useState("")
  const [customerPhone, setCustomerPhone] = useState("")
  const [customerEmail, setCustomerEmail] = useState("")
  const [customerAddress, setCustomerAddress] = useState("")
  const [validityDays, setValidityDays] = useState(30)
  const [savedQuotation, setSavedQuotation] = useState<any>(null)
  // the lines as saved (line_no = index + 1), for "Request price from supplier"
  const [savedLines, setSavedLines] = useState<{ lineNo: number; productId: number | null; productName: string; quantity: number; outsourced: boolean }[]>([])
  const [savedPdfUrl, setSavedPdfUrl] = useState<string | null>(null)
  const [isCreatingQuotation, setIsCreatingQuotation] = useState(false)
  const [items, setItems] = useState<QuotationItem[]>([])
  // Each catalogue line's product picture, for the "With picture" tick box (lib/quotations/line-picture.ts)
  const productPictures = useProductPictures(items.map((item) => (item.item_type === "inventory" && !item.from_inventory_id ? item.product_id : null)))
  const [notes, setNotes] = useState("")
  const fileInputRef = useRef<HTMLInputElement>(null)
  const photoInputRef = useRef<HTMLInputElement>(null)
  const [readingPhoto, setReadingPhoto] = useState(false)

  // Additional fields from sales order form
  const [quotationRequestNumber, setQuotationRequestNumber] = useState("")
  const [manualNumber, setManualNumber] = useState("")
  const [departmentName, setDepartmentName] = useState("")
  const [receiverName, setReceiverName] = useState("")
  const [deliveryDate, setDeliveryDate] = useState("")
  const [deliveryAddress, setDeliveryAddress] = useState("")
  const [deliveryContactName, setDeliveryContactName] = useState("")
  const [deliveryContactPhone, setDeliveryContactPhone] = useState("")
  const [soType, setSoType] = useState("EQUIPMENT")
  const [orderDate, setOrderDate] = useState(new Date().toISOString().split("T")[0])
  const [showMoreDetails, setShowMoreDetails] = useState(false)
  // the order date the form starts with (today): a different one counts as filled under "More details"
  const [startOrderDate] = useState(orderDate)

  // Payment fields
  const [paymentType, setPaymentType] = useState<PaymentType>("cash")
  const [paymentDetails, setPaymentDetails] = useState<PaymentDetails>({
    paymentType: "cash",
    installmentMonths: 6,
    monthlyAmount: 0,
    installmentMonthlyAmount: 0,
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
  })

  // Discount fields
  const [discountType, setDiscountType] = useState<DiscountType>("none")
  const [discountValue, setDiscountValue] = useState<number>(0)

  // VAT settings (always 14%)
  const VAT_RATE = 0.14

  // Selling price per unit = cost + markup%
  const getItemFinalPrice = (item: QuotationItem) => item.unit_price * (1 + (item.markup || 0) / 100)
  // delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف» (lib/delivery-cost.ts)
  const [delivery, setDelivery] = useState<DeliveryChoice>(NO_DELIVERY)
  // the price each line is saved with: its price, plus its share of the delivery when it goes into the item prices
  const linePrices = useMemo(
    () => spreadPrices(items.map((i) => ({ quantity: i.quantity, unitPrice: Number(getItemFinalPrice(i).toFixed(2)) })), amountInPrices(delivery)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, delivery],
  )
  const linePrice = (index: number) => linePrices[index] ?? Number(getItemFinalPrice(items[index]).toFixed(2))
  const pricedSubtotal = () => items.reduce((sum, item, index) => sum + item.quantity * linePrice(index), 0)

  // Payment schedule
  const [paymentSchedule, setPaymentSchedule] = useState<PaymentScheduleEntry[]>([])

  // Snapshot of every field that should survive a logout / accidental navigation mid-creation
  const buildDraftSnapshot = () => ({
    selectedCustomerId,
    customerName,
    addressedTo,
    customerPhone,
    customerEmail,
    customerAddress,
    validityDays,
    items,
    notes,
    quotationRequestNumber,
    departmentName,
    receiverName,
    deliveryDate,
    deliveryAddress,
    deliveryContactName,
    deliveryContactPhone,
    soType,
    orderDate,
    paymentType,
    paymentDetails,
    discountType,
    discountValue,
    paymentSchedule,
    delivery,
  })

  const applyDraftSnapshot = (draft: ReturnType<typeof buildDraftSnapshot>) => {
    setSelectedCustomerId(draft.selectedCustomerId ?? "")
    setCustomerName(draft.customerName ?? "")
    setAddressedTo(draft.addressedTo ?? "")
    setCustomerPhone(draft.customerPhone ?? "")
    setCustomerEmail(draft.customerEmail ?? "")
    setCustomerAddress(draft.customerAddress ?? "")
    setValidityDays(draft.validityDays ?? 30)
    setItems(draft.items ?? [])
    setNotes(draft.notes ?? "")
    setQuotationRequestNumber(draft.quotationRequestNumber ?? "")
    setDepartmentName(draft.departmentName ?? "")
    setReceiverName(draft.receiverName ?? "")
    setDeliveryDate(draft.deliveryDate ?? "")
    setDeliveryAddress(draft.deliveryAddress ?? "")
    setDeliveryContactName(draft.deliveryContactName ?? "")
    setDeliveryContactPhone(draft.deliveryContactPhone ?? "")
    setSoType(draft.soType ?? "EQUIPMENT")
    setOrderDate(draft.orderDate ?? new Date().toISOString().split("T")[0])
    setPaymentType(draft.paymentType ?? "cash")
    if (draft.paymentDetails) setPaymentDetails(draft.paymentDetails)
    setDiscountType(draft.discountType ?? "none")
    setDiscountValue(draft.discountValue ?? 0)
    setPaymentSchedule(draft.paymentSchedule ?? [])
    setDelivery(draft.delivery ?? NO_DELIVERY)
  }

  const isDraftWorthKeeping = (draft: ReturnType<typeof buildDraftSnapshot>) =>
    Boolean(draft.customerName?.trim()) || draft.items.length > 0

  const resetFormFields = () => {
    setSavedPdfUrl(null)
    setSelectedCustomerId("")
    setCustomerName("")
    setAddressedTo("")
    setCustomerPhone("")
    setCustomerEmail("")
    setCustomerAddress("")
    setValidityDays(30)
    setItems([])
    setNotes("")
    setQuotationRequestNumber("")
    setManualNumber("")
    setDepartmentName("")
    setReceiverName("")
    setDeliveryDate("")
    setDeliveryAddress("")
    setDeliveryContactName("")
    setDeliveryContactPhone("")
    setSoType("EQUIPMENT")
    setOrderDate(new Date().toISOString().split("T")[0])
    setPaymentType("cash")
    setDiscountType("none")
    setDiscountValue(0)
    setPaymentSchedule([])
    setDelivery(NO_DELIVERY)
  }

  // Derive the stable per-browser draft key, then load the list of saved drafts so the user
  // can pick which one (if any) to resume
  useEffect(() => {
    const clientId = getOrCreateClientId()
    if (!clientId) {
      setIsDraftsLoaded(true)
      return
    }

    const key = `${userRole}:${clientId}`
    setDraftOwnerKey(key)

    let isMounted = true

    fetch(`/api/quotation-drafts?owner_key=${encodeURIComponent(key)}`)
      .then((res) => (res.ok ? res.json() : null))
      .then((result) => {
        if (!isMounted) return
        setDrafts(result?.drafts ?? [])
      })
      .catch((error) => {
        console.error("Failed to load quotation drafts:", error)
      })
      .finally(() => {
        if (isMounted) setIsDraftsLoaded(true)
      })

    return () => {
      isMounted = false
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userRole])

  // Create-or-update the currently active draft with the given snapshot
  const persistDraftSnapshot = async (snapshot: ReturnType<typeof buildDraftSnapshot>) => {
    if (!draftOwnerKey) return
    setIsSavingDraft(true)
    try {
      const res = await fetch("/api/quotation-drafts", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: activeDraftId, owner_key: draftOwnerKey, form_data: snapshot }),
      })
      if (!res.ok) return
      const result = await res.json()
      const savedId: string | undefined = result?.id ?? activeDraftId ?? undefined
      if (!savedId) return
      if (savedId !== activeDraftId) setActiveDraftId(savedId)
      const updatedAt = new Date().toISOString()
      setDrafts((prev) => [
        { id: savedId, form_data: snapshot, updated_at: updatedAt },
        ...prev.filter((d) => d.id !== savedId),
      ])
    } catch (error) {
      console.error("Failed to save quotation draft:", error)
    } finally {
      setIsSavingDraft(false)
    }
  }

  // Autosave the currently active in-progress quotation so it can be resumed later
  useEffect(() => {
    if (!draftOwnerKey || !isDraftsLoaded) return

    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current)
    }

    const snapshot = buildDraftSnapshot()

    draftSaveTimeoutRef.current = setTimeout(() => {
      if (!isDraftWorthKeeping(snapshot)) return
      persistDraftSnapshot(snapshot)
    }, 1000)

    return () => {
      if (draftSaveTimeoutRef.current) clearTimeout(draftSaveTimeoutRef.current)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [
    isDraftsLoaded,
    draftOwnerKey,
    activeDraftId,
    selectedCustomerId,
    customerName,
    addressedTo,
    customerPhone,
    customerEmail,
    customerAddress,
    validityDays,
    items,
    notes,
    quotationRequestNumber,
    departmentName,
    receiverName,
    deliveryDate,
    deliveryAddress,
    deliveryContactName,
    deliveryContactPhone,
    soType,
    orderDate,
    paymentType,
    paymentDetails,
    discountType,
    discountValue,
    paymentSchedule,
  ])

  // Flush any pending autosave for whatever draft is currently open, before switching away from it
  const flushActiveDraftSave = async () => {
    if (draftSaveTimeoutRef.current) {
      clearTimeout(draftSaveTimeoutRef.current)
      draftSaveTimeoutRef.current = null
    }
    const snapshot = buildDraftSnapshot()
    if (isDraftWorthKeeping(snapshot)) {
      await persistDraftSnapshot(snapshot)
    }
  }

  const resumeDraft = async (draft: { id: string; form_data: any }) => {
    if (draft.id !== activeDraftId) {
      await flushActiveDraftSave()
    }
    applyDraftSnapshot(draft.form_data)
    setActiveDraftId(draft.id)
    setShowDraftsPanel(false)
  }

  const startNewDraft = async () => {
    await flushActiveDraftSave()
    resetFormFields()
    setActiveDraftId(null)
    setShowDraftsPanel(false)
  }

  const deleteDraft = async (id: string) => {
    setDrafts((prev) => prev.filter((d) => d.id !== id))
    if (id === activeDraftId) {
      resetFormFields()
      setActiveDraftId(null)
    }
    try {
      await fetch(`/api/quotation-drafts?id=${encodeURIComponent(id)}`, { method: "DELETE" })
    } catch (error) {
      console.error("Failed to delete quotation draft:", error)
    }
  }

  const formatDraftLabel = (formData: any) => {
    const name = formData?.customerName?.trim()
    const itemCount = Array.isArray(formData?.items) ? formData.items.length : 0
    const itemsLabel = itemCount === 1 ? "1 item" : `${itemCount} items`
    return name ? `${name} — ${itemsLabel}` : `Untitled quotation — ${itemsLabel}`
  }

  const formatDraftTimestamp = (isoString: string) => {
    const date = new Date(isoString)
    const diffMs = Date.now() - date.getTime()
    const diffMinutes = Math.round(diffMs / 60000)
    if (diffMinutes < 1) return "Just now"
    if (diffMinutes < 60) return `${diffMinutes}m ago`
    const diffHours = Math.round(diffMinutes / 60)
    if (diffHours < 24) return `${diffHours}h ago`
    return formatDate(isoString, language)
  }

  const handlePaymentDetailChange = (field: string, value: string | number) => {
    setPaymentDetails((prev) => {
      const updated = { ...prev, [field]: value }
      
      // Recalculate dependent values when key fields change
      const currentSubtotal = pricedSubtotal()
      // Calculate total with 14% tax
      const totalWithTax = currentSubtotal * 1.14
      
      if (field === 'downPaymentAmount' || field === 'downPaymentPercent' || field === 'remainingInstallmentMonths') {
        // Recalculate for hybrid payment
        if (field === 'downPaymentAmount') {
          // When amount changes, recalculate the percent
          const newAmount = value as number
          const newPercent = totalWithTax > 0 ? (newAmount / totalWithTax) * 100 : 0
          updated.downPaymentAmount = newAmount
          updated.downPaymentPercent = Math.round(newPercent * 100) / 100 // Round to 2 decimals
          updated.remainingAmount = totalWithTax - newAmount
          updated.monthlyAmount = updated.remainingAmount / (prev.remainingInstallmentMonths || 6)
        } else if (field === 'downPaymentPercent') {
          // When percent changes, recalculate the amount
          const newPercent = value as number
          const newAmount = (totalWithTax * newPercent) / 100
          updated.downPaymentPercent = newPercent
          updated.downPaymentAmount = Math.round(newAmount * 100) / 100 // Round to 2 decimals
          updated.remainingAmount = totalWithTax - newAmount
          updated.monthlyAmount = updated.remainingAmount / (prev.remainingInstallmentMonths || 6)
        } else if (field === 'remainingInstallmentMonths') {
          updated.monthlyAmount = (prev.remainingAmount || totalWithTax - (prev.downPaymentAmount || 0)) / (value as number)
        }
      } else if (field === 'installmentMonths') {
        // Recalculate for regular installments with tax included
        updated.monthlyAmount = totalWithTax / (value as number)
      }
      
      return updated
    })
  }

  // Recalculate payment amounts when items change (not payment details to avoid loops)
  useEffect(() => {
    const currentSubtotal = pricedSubtotal()
    // Calculate total with 14% tax
    const totalWithTax = currentSubtotal * 1.14
    
    setPaymentDetails((prev) => {
      // For installments and hybrid
      const installmentMonths = prev.installmentMonths || 6
      
      // For hybrid - calculate down payment and remaining (using total with tax)
      const downPaymentPercent = prev.downPaymentPercent || 50
      let downPaymentAmount = prev.downPaymentAmount || 0
      let remainingAmount = totalWithTax
      
      // If no downPaymentAmount set, calculate from percent
      if (downPaymentAmount === 0 && downPaymentPercent > 0) {
        downPaymentAmount = (totalWithTax * downPaymentPercent) / 100
      }
      
      remainingAmount = totalWithTax - downPaymentAmount
      
      const remainingInstallmentMonths = prev.remainingInstallmentMonths || 6
      const monthlyAmount = remainingAmount > 0 ? remainingAmount / remainingInstallmentMonths : 0
      
      return {
        ...prev,
        installmentMonthlyAmount: totalWithTax / installmentMonths,
        monthlyAmount: monthlyAmount,
        downPaymentAmount: downPaymentAmount,
        remainingAmount: remainingAmount,
        chequeAmount: totalWithTax,
      }
    })
  }, [items, linePrices])

  // New customer form states
  const [showCustomerForm, setShowCustomerForm] = useState(false)
  const [customerFormData, setCustomerFormData] = useState({
    name: "",
    email: "",
    countryCode: "+20",
    phone: "",
    address: "",
    country: "Egypt",
    city: "",
  })
  const [availableCities, setAvailableCities] = useState<string[]>(getCitiesForCountry("Egypt"))

  const handleCountryChange = (country: string) => {
    setCustomerFormData({ ...customerFormData, country, city: "" })
    setAvailableCities(getCitiesForCountry(country))
  }

  const handleCreateCustomer = async () => {
    if (!customerFormData.name || !customerFormData.email || !customerFormData.phone) {
      alert(t("common.please-fill-in-all-required"))
      return
    }

    const newCustomer: Customer = {
      id: Date.now().toString(),
      name: customerFormData.name,
      email: customerFormData.email,
      countryCode: customerFormData.countryCode,
      phone: customerFormData.phone,
      address: customerFormData.address,
      country: customerFormData.country,
      city: customerFormData.city,
      createdDate: new Date().toISOString().split("T")[0],
      status: "active",
    }

    try {
      await addCustomer(newCustomer)
      setCustomerFormData({
        name: "",
        email: "",
        countryCode: "+20",
        phone: "",
        address: "",
        country: "Egypt",
        city: "",
      })
      setShowCustomerForm(false)
      alert(t("so.customer-created-successfully"))
    } catch (error) {
      console.error("Error creating customer:", error)
      alert(t("so.failed-to-create-customer-please"))
    }
  }

  const handleCustomerChange = (customerId: string) => {
    setSelectedCustomerId(customerId)
    const customer = customers.find((c) => c.id === customerId)
    if (customer) {
      setCustomerName(customer.name || "")
      setCustomerPhone(customer.phone || "")
      setCustomerEmail(customer.email || "")
      setCustomerAddress(customer.address || "")
      setDeliveryAddress(customer.address || "")
      setDeliveryContactName(customer.name || "")
      setDeliveryContactPhone(customer.phone || "")
    }
  }

  const handleExcelUpload = (event: React.ChangeEvent<HTMLInputElement>) => {
    const file = event.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (e) => {
      try {
        const data = new Uint8Array(e.target?.result as ArrayBuffer)
        const workbook = XLSX.read(data, { type: "array" })
        const sheetName = workbook.SheetNames[0]
        const worksheet = workbook.Sheets[sheetName]
        const jsonData = XLSX.utils.sheet_to_json(worksheet) as any[]

        // Log the column names from Excel to help debug
        if (jsonData.length > 0) {
        }

        // Map Excel rows to quotation items
        // Expected columns: Product Name, Quantity, Unit Price, Outsourced (yes/no), Supplier Name
        const newItems: QuotationItem[] = readItemRows(jsonData).map((row, index) => {
          const productName = row.productName
          const quantity = row.quantity
          const unitPrice = row.unitPrice ?? 0
          const supplierName = row.supplierName

          // Check if outsourced - if supplier name is provided, it's outsourced
          const outsourcedValue = row.outsourcedValue
          const hasSupplier = supplierName && String(supplierName).trim() !== ""
          const isOutsourced = hasSupplier || 
            String(outsourcedValue).toLowerCase() === "yes" || 
            String(outsourcedValue).toLowerCase() === "true" || 
            outsourcedValue === 1

          if (isOutsourced) {
            // Outsourced item - use supplier name
            return {
              id: `excel-${Date.now()}-${index}`,
              item_type: "outsourced" as const,
              product_id: undefined,
              product_name: String(productName),
              quantity: isNaN(quantity) ? 1 : quantity,
              unit_price: isNaN(unitPrice) ? 0 : unitPrice,
              markup: 0,
              supplier_name: String(supplierName) || undefined,
            }
          } else {
            // Inventory item - try to find matching product
            const name = String(productName).trim().toLowerCase()
            const matchedProduct = products.find((p) => p.productName?.trim().toLowerCase() === name || p.sku?.trim().toLowerCase() === name)
            
            if (matchedProduct) {
              return {
                id: `excel-${Date.now()}-${index}`,
                item_type: "inventory" as const,
                product_id: Number(matchedProduct.id),
                product_name: matchedProduct.productName || "",
                quantity: isNaN(quantity) ? 1 : quantity,
                // No price in the sheet: take the stock item's selling price
                unit_price: isNaN(unitPrice) || unitPrice <= 0 ? matchedProduct.unitPrice || 0 : unitPrice,
                markup: 0,
              }
            } else {
              // Product not found in inventory - mark as outsourced without supplier
              return {
                id: `excel-${Date.now()}-${index}`,
                item_type: "outsourced" as const,
                product_id: undefined,
                product_name: String(productName),
                quantity: isNaN(quantity) ? 1 : quantity,
                unit_price: isNaN(unitPrice) ? 0 : unitPrice,
                markup: 0,
                supplier_name: undefined,
              }
            }
          }
        }).filter(item => item.product_name && item.product_name.trim() !== "") // Filter out empty rows

        if (newItems.length === 0) {
          alert(t("sq.no-valid-items-found-in"))
          return
        }

        // Count matched vs unmatched items
        const inventoryItems = newItems.filter(i => i.item_type === "inventory").length
        const outsourcedItems = newItems.filter(i => i.item_type === "outsourced").length

        // Add the imported items to existing items
        setItems(prev => [...prev, ...newItems])
        alert(fill(t("sq.successfully-imported-items-matched-from"), { count: newItems.length, matched: inventoryItems, outsourced: outsourcedItems }))
      } catch (error) {
        console.error("Excel parse error:", error)
        alert(t("sq.failed-to-parse-excel-file"))
      }
    }
    reader.readAsArrayBuffer(file)
    
    // Reset file input so the same file can be uploaded again
    if (fileInputRef.current) {
      fileInputRef.current.value = ""
    }
  }

  // A photo of a printed item list (table or plain lines): each row's name and quantity are read and added like
  // the Excel import: a name matching a stock product exactly becomes a stock line, any other an outsourced line.
  // Several photos can be picked at once (a list on more than one page): each is read in turn and their items are
  // added together. A photo that fails is skipped and counted.
  const handleItemsPhoto = async (event: React.ChangeEvent<HTMLInputElement>) => {
    const picked = Array.from(event.target.files || [])
    event.target.value = ""
    if (picked.length === 0) return
    setReadingPhoto(true)
    try {
      const read: PhotoItem[] = []
      let skipped = 0
      const failedPhotos: number[] = []
      let lastError = ""
      for (const [index, one] of picked.entries()) {
        try {
          const photo = await shrinkPhoto(one, "items-photo")
          const response = await postPhotoRead("/api/quotations/read-items", { image: photo.base64, media_type: "image/jpeg" })
          const body = await response.json().catch(() => ({}))
          if (!response.ok) throw new Error(body.error || t("sq.items-photo-failed"))
          if (Array.isArray(body.items)) read.push(...body.items)
          skipped += Number(body.skipped) || 0
        } catch (error) {
          failedPhotos.push(index)
          lastError = error instanceof Error ? error.message : t("sq.items-photo-failed")
        }
      }
      if (failedPhotos.length === picked.length) throw new Error(lastError)
      if (read.length === 0) {
        alert(t("sq.items-photo-none"))
        return
      }
      const stamp = Date.now()
      const newItems: QuotationItem[] = read.map((row, index) => {
        const name = row.productName.toLowerCase()
        const matched = products.find((p) => p.productName?.toLowerCase() === name || p.sku?.toLowerCase() === name)
        return matched
          ? {
              id: `photo-${stamp}-${index}`,
              item_type: "inventory" as const,
              product_id: Number(matched.id),
              product_name: matched.productName || "",
              quantity: row.quantity,
              unit_price: matched.unitPrice || 0,
              markup: 0,
            }
          : {
              id: `photo-${stamp}-${index}`,
              item_type: "outsourced" as const,
              product_id: undefined,
              product_name: row.productName,
              quantity: row.quantity,
              unit_price: 0,
              markup: 0,
              supplier_name: undefined,
            }
      })
      setItems((prev) => [...prev, ...newItems])
      const matchedCount = newItems.filter((i) => i.item_type === "inventory").length
      let note = fill(t("sq.items-photo-result"), { count: newItems.length, matched: matchedCount, outsourced: newItems.length - matchedCount })
      if (skipped > 0) note += " " + fill(t("sq.items-photo-skipped"), { skipped })
      if (failedPhotos.length > 0) note += " " + fill(t("chain.photos-failed-which"), { which: photoNumbers(failedPhotos), total: picked.length })
      alert(note)
    } catch (error) {
      alert(error instanceof Error ? error.message : t("sq.items-photo-failed"))
    } finally {
      setReadingPhoto(false)
    }
  }

  const addItem = (itemType: "inventory" | "outsourced") => {
    setItems([
      ...items,
      {
        id: `item-${Date.now()}`,
        item_type: itemType,
        product_id: undefined,
        product_name: "",
        quantity: 1,
        unit_price: 0,
        markup: 0,
        supplier_name: itemType === "outsourced" ? "" : undefined,
      },
    ])
  }

  const removeItem = (id: string) => {
    setItems(items.filter((item) => item.id !== id))
  }

  const updateItem = (id: string, field: keyof QuotationItem, value: any) => {
    setItems(items.map((item) => (item.id === id ? { ...item, [field]: value } : item)))
  }

  // The lines keep the order they were entered in; the person can drag them or move them up / down, and search them
  // by item name or SKU without changing that order (saved as line_no, 1..n, in this order).
  const lineOrdering = useLineOrdering(
    items,
    setItems,
    (item) => [
      item.product_name,
      item.product_id ? products.find((p) => String(p.id) === String(item.product_id))?.sku : null,
      item.supplier_name,
    ],
    (item) => item.id,
  )

  const handleInventorySelection = (itemId: string, productId: string) => {
    const storedId = storedIdOf(productId)
    if (storedId) {
      // a free stored outsourced item: by name, priced at its stock cost (markup on top), its supplier kept
      const stored = storedRowOf(storedId)
      if (!stored) return
      const cost = Number(stored.unitCost) || 0
      setItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? {
                ...item,
                product_id: undefined,
                from_inventory_id: storedId,
                stored_cost: cost,
                // the product's picture belonged to the previous choice; an uploaded one stays
                ...(item.with_product_picture ? { image_url: null, with_product_picture: false } : {}),
                product_name: stored.productName || stored.outsourcedName || "",
                unit_price: cost,
                supplier_name: stored.supplierName || undefined,
              }
            : item,
        ),
      )
      return
    }
    const product = products.find((p) => p.id?.toString() === productId)
    if (product) {
      setItems((prevItems) =>
        prevItems.map((item) =>
          item.id === itemId
            ? {
                ...item,
                product_id: Number(productId),
                from_inventory_id: undefined,
                stored_cost: undefined,
                ...(item.with_product_picture ? { image_url: null, with_product_picture: false } : {}),
                supplier_name: undefined,
                product_name: product.productName || product.product_name || "",
                unit_price: product.unitPrice || product.unit_price || 0,
              }
            : item,
        ),
      )
    }
  }

  const calculateTotal = () => {
    const subtotal = pricedSubtotal()
    const tax = subtotal * 0.14
    return { subtotal, tax, total: subtotal + tax }
  }

  // The checks Save runs before anything is sent; false once it has told the user what is missing
  const validateQuotation = () => {
    if (!customerName.trim()) {
      alert(t("sq.please-enter-customer-name"))
      return false
    }
    if (items.length === 0) {
      alert(t("common.please-add-at-least-one"))
      return false
    }

    const invalidItems = items.filter((item) => {
      if (item.item_type === "inventory") {
        return (!item.product_id && !item.from_inventory_id) || item.quantity <= 0 || item.unit_price < 0
      }
      if (item.item_type === "outsourced") {
        return !item.product_name || !item.product_name.trim() || item.quantity <= 0 || item.unit_price < 0
      }
      return false
    })

    if (invalidItems.length > 0) {
      alert(t("sq.please-fill-all-item-details"))
      return false
    }

    // New quotation workflow: a quotation may ask for more than is free (the line shows "N missing"). A stored item is
    // reserved as it is (no purchase follows): never more than is free.
    const outOfStockItem = items.find((item) => {
      if (item.item_type !== "inventory") return false
      if (newWorkflow && !item.from_inventory_id) return false
      const stock = lineStock(item)
      return stock !== null && item.quantity > stock
    })

    if (outOfStockItem) {
      const stock = lineStock(outOfStockItem)
      alert(fill(t("sq.only-has-in-stock-please"), { name: outOfStockItem.product_name, stock: String(stock) }))
      return false
    }
    return true
  }

  // What the saved quotation was made from: Save & Generate PDF reuses that quotation while nothing has changed,
  // so asking a supplier for a price first and then printing does not make a second quotation
  const savedFormRef = useRef<string | null>(null)
  const formSnapshot = () =>
    JSON.stringify([customerName, addressedTo, customerPhone, customerEmail, selectedCustomerId, items, notes, discountType, discountValue, paymentType, paymentDetails, validityDays, deliveryDate, deliveryAddress, manualNumber, delivery])

  // Saves the quotation (VAT always applied at 14%) and returns it with its lines for a price request
  const saveQuotation = async () => {
    const discountResult = calculateDiscount(subtotal, discountType, discountValue)
    const discountAmount = discountResult.discountAmount
    const taxAmount = (subtotal - discountAmount) * VAT_RATE
    const totalAmount = subtotal - discountAmount + taxAmount

    const response = await fetch("/api/sales-quotations", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        customer_id: selectedCustomerId ? Number(selectedCustomerId) : null,
        customer_name: customerName,
        addressed_to: addressedTo,
        customer_phone: customerPhone,
        customer_email: customerEmail,
        quotation_request_number: quotationRequestNumber,
        manualNumber: manualNumberValue(manualNumber),
        department_name: departmentName,
        receiver_name: receiverName,
        delivery_date: deliveryDate || null,
        delivery_address: deliveryAddress,
        delivery_contact_name: deliveryContactName,
        delivery_contact_phone: deliveryContactPhone,
        so_type: soType,
        order_date: orderDate,
        validity_days: validityDays,
        notes: notes,
        // Payment fields
        payment_type: paymentType,
        // Stored with the real payment type; single-payment types drop the installment defaults.
        payment_details: normalizeQuotationPaymentDetails(paymentType, paymentDetails),
        // Discount fields
        discount_type: discountType,
        discount_value: discountValue,
        discount_amount: discountAmount,
        // VAT (always applied at 14%)
        vat_enabled: true,
        tax: taxAmount,
        subtotal: subtotal,
        net_total: totalAmount,
        delivery_zone_id: delivery.zoneId,
        delivery_cost: delivery.zoneId === null ? null : delivery.amount ?? 0,
        delivery_in_prices: delivery.zoneId !== null && delivery.inPrices,
        items: items.map((item, index) => ({
          // a free stored item is an outsourced line that remembers its inventory row (reserved at approval)
          item_type: item.from_inventory_id ? "outsourced" : item.item_type,
          product_id: item.from_inventory_id ? null : item.product_id,
          product_name: item.product_name,
          quantity: item.quantity,
          unit_price: linePrice(index),
          // Cost before markup, so a purchase order made from this line starts with it
          unit_cost: item.item_type === "outsourced" ? Number(item.unit_price) || null : item.from_inventory_id ? item.stored_cost ?? null : null,
          supplier_name: item.supplier_name || null,
          from_inventory_id: item.from_inventory_id ? Number(item.from_inventory_id) : null,
          // the line's picture; "With picture" lets the server take the product's saved one (lib/quotations/line-picture.ts)
          image_url: item.image_url || null,
          with_product_picture: Boolean(item.with_product_picture && item.product_id && !item.from_inventory_id),
        })),
      }),
    })

    if (!response.ok) {
      const failure = await response.json().catch(() => ({}))
      // A typed number that is taken or not allowed: show the server's plain message
      if (failure?.code === "NUMBER_TAKEN" || failure?.code === "BAD_NUMBER") throw new NumberError(failure.error)
      throw new Error("Failed to save quotation")
    }

    const { quotation, pictures_not_saved: picturesNotSaved } = await response.json()
    // The pictures column is not in the database yet (scripts/sql/2026-11-25-quote-pictures.sql): say so plainly
    if (picturesNotSaved) alert(t("sq.pictures-not-saved"))
    const lines = items.map((item, index) => ({
      lineNo: index + 1,
      productId: item.item_type === "inventory" && item.product_id ? item.product_id : null,
      productName: item.product_name,
      quantity: item.quantity,
      // a stored item is in hand: no supplier price is asked for it (not outsourced, no product: nothing missing)
      outsourced: item.item_type === "outsourced",
    }))
    setSavedQuotation(quotation)
    setSavedLines(lines)

    // Quotation was successfully created, so the in-progress draft is no longer needed
    if (activeDraftId) {
      const draftIdToClear = activeDraftId
      setDrafts((prev) => prev.filter((d) => d.id !== draftIdToClear))
      setActiveDraftId(null)
      fetch(`/api/quotation-drafts?id=${encodeURIComponent(draftIdToClear)}`, { method: "DELETE" }).catch(
        (error) => {
          console.error("Failed to clear quotation draft:", error)
        },
      )
    }
    // The PDF link for this quotation (opened now by Save & Generate PDF, or later from the saved box)
    const quotationData = {
      quotation_number: quotation.quotation_number,
      customer_name: customerName,
      addressed_to: addressedTo,
      customer_phone: customerPhone,
      customer_email: customerEmail,
      items: items.map((item, index) => ({
        product_name: item.product_name,
        quantity: item.quantity,
        unit_price: linePrice(index),
        ...(item.image_url ? { image_url: item.image_url } : {}),
      })),
      validity_days: validityDays,
      notes: notes,
      discount_type: discountType,
      discount_value: discountValue,
      discount_amount: discountAmount,
    }

    const queryString = `data=${encodeURIComponent(JSON.stringify(quotationData))}&qn=${encodeURIComponent(quotation.quotation_number)}`
    const pdfUrl = `/api/quotations/generate?${queryString}`
    setSavedPdfUrl(pdfUrl)
    savedFormRef.current = formSnapshot()
    return { quotation, lines, pdfUrl }
  }

  // "Request price from supplier" before saving: saves the quotation first (no PDF), then the button opens the PR dialog
  const prepareRequestPrice = async () => {
    if (savedQuotation) {
      return { quotation: { id: savedQuotation.id, quotation_number: String(savedQuotation.quotation_number ?? "") }, lines: savedLines }
    }
    if (!validateQuotation()) return null
    setIsCreatingQuotation(true)
    try {
      const { quotation, lines } = await saveQuotation()
      return { quotation: { id: quotation.id, quotation_number: String(quotation.quotation_number ?? "") }, lines }
    } catch (error) {
      console.error("Save quotation error:", error)
      alert(error instanceof NumberError ? error.message : t("sq.failed-to-save-quotation-please"))
      return null
    } finally {
      setIsCreatingQuotation(false)
    }
  }

  const handleSaveAndGeneratePDF = async () => {
    if (savedQuotation && savedPdfUrl && savedFormRef.current === formSnapshot()) {
      window.open(savedPdfUrl, "_blank", "noopener")
      return
    }
    if (!validateQuotation()) return

    // Opened now, on the click: a window opened after the save request returns is blocked by the browser.
    const pdfWindow = openPendingWindow(window, t("sq.preparing-pdf"))
    setSavedPdfUrl(null)
    setIsCreatingQuotation(true)

    try {
      const { pdfUrl } = await saveQuotation()
      pdfWindow.go(pdfUrl)
    } catch (error) {
      pdfWindow.close()
      console.error("Save quotation error:", error)
      alert(error instanceof NumberError ? error.message : t("sq.failed-to-save-quotation-please"))
    } finally {
      setIsCreatingQuotation(false)
    }
  }

  const { subtotal, tax, total } = calculateTotal()

  // how many of the boxes under "More details" hold something other than their start value (shown on the closed button)
  const moreDetailsFilled = [
    addressedTo.trim(),
    manualNumber.trim(),
    quotationRequestNumber.trim(),
    departmentName.trim(),
    receiverName.trim(),
    deliveryDate,
    validityDays !== 30,
    soType !== "EQUIPMENT",
    orderDate !== startOrderDate,
  ].filter(Boolean).length

  const headerActions = (
    <>
      {activeDraftId && (
        <Badge variant="secondary" className="font-normal">
          {t("sq.editing-saved-draft")}
        </Badge>
      )}
      {isSavingDraft && <span className="text-xs text-muted-foreground">{t("sq.saving-draft")}</span>}
      <Button type="button" variant="outline" size="sm" onClick={() => setShowDraftsPanel((v) => !v)}>
        <FileClock className="h-4 w-4 me-1" />
        {t("sq.drafts")}{drafts.length > 0 ? ` (${drafts.length})` : ""}
      </Button>
      <Button type="button" variant="outline" size="sm" onClick={startNewDraft}>
        <Plus className="h-4 w-4 me-1" />
        {t("sq.new-quotation")}
      </Button>
    </>
  )

  return (
  <div className="space-y-6">
      {embedded ? (
        <div className="flex flex-wrap justify-end gap-2">{headerActions}</div>
      ) : (
        <PageHeader
          group={t("group.sales")}
          title={t("module.sales-quotations")}
          subtitle={t("sq.create-and-print-sales-quotations")}
          actions={headerActions}
        />
      )}
        {showDraftsPanel && (
          <Card>
            <CardContent>
            {drafts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {t("sq.no-saved-drafts-yet-quotations")}
              </p>
            ) : (
              <div className="space-y-2">
                {drafts.map((draft) => {
                  const isActive = draft.id === activeDraftId
                  return (
                    <div
                      key={draft.id}
                      className={cn(
                        "flex items-center justify-between gap-4 rounded-lg border p-3",
                        isActive ? "border-primary bg-primary/5" : "border-border",
                      )}
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{formatDraftLabel(draft.form_data)}</p>
                        <p className="text-xs text-muted-foreground">
                          {formatDraftTimestamp(draft.updated_at)}
                          {isActive ? t("sq.currently-open") : ""}
                        </p>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        {!isActive && (
                          <Button type="button" variant="secondary" size="sm" onClick={() => resumeDraft(draft)}>
                            {t("sq.resume")}
                          </Button>
                        )}
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          onClick={() => deleteDraft(draft.id)}
                          aria-label={t("action.delete")}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    </div>
                  )
                })}
              </div>
            )}
            </CardContent>
          </Card>
        )}

      <Card>
        <CardHeader>
          <CardTitle>{t("sq.customer-delivery-information")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-2">
              <Label htmlFor="customer">{t("select-customer")}</Label>
              <div className="flex gap-2">
                <Select value={selectedCustomerId} onValueChange={handleCustomerChange}>
                  <SelectTrigger className="flex-1">
                    <SelectValue placeholder={t("sq.select-a-customer-or-enter")} />
                  </SelectTrigger>
                  <SelectContent>
                    {customers.map((customer) => (
                      <SelectItem key={customer.id} value={customer.id}>
                        {customer.name} - {customer.phone}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" size="icon" aria-label={t("a11y.sales.new-customer")} onClick={() => setShowCustomerForm(!showCustomerForm)}>
                  <UserPlus className="h-4 w-4" />
                </Button>
              </div>
            </div>
            <div className="space-y-2">
              <Label htmlFor="customerName">{t("sq.customer-name")}</Label>
              <Input
                id="customerName"
                placeholder={t("sq.enter-customer-name")}
                value={customerName}
                onChange={(e) => setCustomerName(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="customerPhone">{t("sq.phone-number")}</Label>
              <Input
                id="customerPhone"
                placeholder={t("so.enter-phone-number")}
                value={customerPhone}
                onChange={(e) => setCustomerPhone(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="customerEmail">{t("sq.email-address")}</Label>
              <Input
                id="customerEmail"
                type="email"
                placeholder={t("sq.enter-email-address")}
                value={customerEmail}
                onChange={(e) => setCustomerEmail(e.target.value)}
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="customerAddress">{t("sq.customer-address")}</Label>
              <Input
                id="customerAddress"
                placeholder={t("so.enter-delivery-address")}
                value={customerAddress}
                onChange={(e) => setCustomerAddress(e.target.value)}
              />
            </div>
          </div>

          <div className="pt-2 border-t">
            <h4 className="text-sm font-medium text-muted-foreground mb-3 mt-3">{t("sq.delivery-details")}</h4>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              <div className="space-y-2">
                <Label htmlFor="deliveryAddress">{t("so.delivery-address")}</Label>
                <Input
                  id="deliveryAddress"
                  placeholder={t("so.enter-delivery-address")}
                  value={deliveryAddress}
                  onChange={(e) => setDeliveryAddress(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliveryContactName">{t("sq.contact-name")}</Label>
                <Input
                  id="deliveryContactName"
                  placeholder={t("sq.delivery-contact-person")}
                  value={deliveryContactName}
                  onChange={(e) => setDeliveryContactName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliveryContactPhone">{t("sq.contact-phone")}</Label>
                <Input
                  id="deliveryContactPhone"
                  placeholder={t("sq.delivery-contact-phone")}
                  value={deliveryContactPhone}
                  onChange={(e) => setDeliveryContactPhone(e.target.value)}
                />
              </div>
            </div>
          </div>

          {/* owner 2026-12-30: "i want to minimize them": boxes almost never filled in (of 46 quotations) stay here, closed;
              what is filled in still prints as before */}
          <div className="pt-2 border-t">
            <Button type="button" variant="ghost" size="sm" className="mt-2 gap-1 px-2" aria-expanded={showMoreDetails} onClick={() => setShowMoreDetails((v) => !v)}>
              <ChevronDown className={`h-4 w-4 transition-transform ${showMoreDetails ? "rotate-180" : ""}`} />
              {t("sq.more-details")}
              {moreDetailsFilled > 0 && <span className="text-xs text-muted-foreground">({fill(t("sq.more-details-filled"), { n: moreDetailsFilled })})</span>}
            </Button>
            {showMoreDetails && (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 mt-3">
              <div className="space-y-2">
                <Label htmlFor="addressedTo">{t("sq.addressed-to")}</Label>
                <Input
                  id="addressedTo"
                  placeholder={t("sq.addressed-to-placeholder")}
                  value={addressedTo}
                  maxLength={200}
                  onChange={(e) => setAddressedTo(e.target.value)}
                />
                <p className="text-xs text-muted-foreground">{t("sq.addressed-to-help")}</p>
              </div>
              <div className="space-y-2">
                <Label htmlFor="validityDays">{t("quote.validity-days")}</Label>
                <Input
                  id="validityDays"
                  type="number"
                  min="1"
                  value={validityDays}
                  onChange={(e) => setValidityDays(Number(e.target.value))}
                />
              </div>
              <DocNumberField id="sq-manual-number" value={manualNumber} onChange={setManualNumber} />
              <div className="space-y-2">
                <Label htmlFor="quotationRequestNumber">{t("sq.quotation-request-number")}</Label>
                <Input
                  id="quotationRequestNumber"
                  placeholder={t("sq.customer-s-quotation-request-reference")}
                  value={quotationRequestNumber}
                  onChange={(e) => setQuotationRequestNumber(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="departmentName">{t("hr.department-name")}</Label>
                <Input
                  id="departmentName"
                  placeholder={t("sq.department-receiving-the-order")}
                  value={departmentName}
                  onChange={(e) => setDepartmentName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="receiverName">{t("sq.receiver-name")}</Label>
                <Input
                  id="receiverName"
                  placeholder={t("sq.person-who-will-receive-the")}
                  value={receiverName}
                  onChange={(e) => setReceiverName(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="soType">{t("sq.quotation-type")}</Label>
                <Select value={soType} onValueChange={setSoType}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="EQUIPMENT">{t("so-type.equipment")}</SelectItem>
                    <SelectItem value="MAINTENANCE" disabled={!isMaintenanceLive()}>{t("common.maintenance")}</SelectItem>
                    <SelectItem value="SPARE_PARTS">{t("sq.spare-parts")}</SelectItem>
                    <SelectItem value="SERVICE">{t("sq.service")}</SelectItem>
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-2">
                <Label htmlFor="orderDate">{t("order-date")}</Label>
                <Input
                  id="orderDate"
                  type="date"
                  value={orderDate}
                  onChange={(e) => setOrderDate(e.target.value)}
                />
              </div>
              <div className="space-y-2">
                <Label htmlFor="deliveryDate">{t("so.delivery-date")}</Label>
                <Input
                  id="deliveryDate"
                  type="date"
                  value={deliveryDate}
                  onChange={(e) => setDeliveryDate(e.target.value)}
                />
              </div>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Quotation Items Card */}
      <Card>
        <CardHeader>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CardTitle>{t("sq.quotation-items")}</CardTitle>
            <div className="flex flex-wrap gap-2">
              <input
                type="file"
                ref={fileInputRef}
                accept=".xlsx,.xls"
                onChange={handleExcelUpload}
                className="hidden"
              />
              <Button onClick={() => fileInputRef.current?.click()} size="sm" variant="outline">
                <Upload className="h-4 w-4 me-2" />
                {t("sq.import-excel")}
              </Button>
              <input ref={photoInputRef} type="file" accept="image/*" multiple onChange={handleItemsPhoto} className="hidden" />
              <Button onClick={() => photoInputRef.current?.click()} size="sm" variant="outline" disabled={readingPhoto}>
                <Camera className="h-4 w-4 me-2" />
                {readingPhoto ? t("sq.reading-items-photo") : t("sq.read-items-photo")}
              </Button>
              <Button onClick={() => addItem("inventory")} size="sm" variant="outline">
                <Package className="h-4 w-4 me-2" />
                {t("common.add-from-inventory")}
              </Button>
              <Button onClick={() => addItem("outsourced")} size="sm" variant="outline">
                <UserPlus className="h-4 w-4 me-2" />
                {t("common.add-outsourced-item")}
              </Button>
            </div>
          </div>
          <CardDescription className="text-xs mt-2">
            {t("sq.excel-columns-product-name-quantity")}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {items.length === 0 ? (
            <div className="text-center py-8 text-muted-foreground">
              <FileText className="h-12 w-12 mx-auto mb-2 opacity-50" />
              <p>{t("sq.no-items-added-yet-add")}</p>
            </div>
          ) : (
            <div className="space-y-4">
              <LineSearchBox ordering={lineOrdering} inputId="quotation-line-search" />
              {lineOrdering.visible.map((index) => {
                const item = items[index]
                return (
                <div
                  key={item.id}
                  {...lineOrdering.rowProps(index)}
                  className={cn("grid grid-cols-2 lg:grid-cols-12 gap-4 items-end p-4 border rounded-lg", lineRowDragClass(lineOrdering, index))}
                >
                  <div className="col-span-2 lg:col-span-12 flex items-start justify-between gap-2">
                    <div>
                      <div className="font-semibold">{index + 1}</div>
                      <div className="text-xs text-muted-foreground mt-1">
                        {item.item_type === "inventory" ? t("group.inventory") : t("common.outsourced-2")}
                      </div>
                    </div>
                    <LineMoveControls ordering={lineOrdering} index={index} />
                  </div>
                  {item.item_type === "inventory" ? (
                    <>
                      <div className="col-span-2 lg:col-span-6 space-y-2">
                        <Label htmlFor={`product-${item.id}`}>{t("sq.select-product-from-inventory")}</Label>
                        <ProductSearchCombobox
                          products={inventoryChoices.map((choice) => ({
                            id: choice.id,
                            productName: choice.stored
                              ? fill(t("so.stored-item-label"), { name: choice.name, cost: formatMoney(choice.unitCost || 0, language) })
                              : choice.name,
                            sku: choice.sku,
                          }))}
                          inventory={inventoryChoices.map((choice) => ({ productId: choice.id, quantity: choice.available }))}
                          warehouseId="all"
                          value={item.from_inventory_id ? `${STORED_PREFIX}${item.from_inventory_id}` : item.product_id ? item.product_id.toString() : undefined}
                          onSelect={(value) => handleInventorySelection(item.id, value)}
                          placeholder={t("so.search-product-by-name-or")}
                        />
                      </div>
                    </>
                  ) : (
                    <>
                      <div className="col-span-2 lg:col-span-3 space-y-2">
                        <Label htmlFor={`product-${item.id}`}>{t("sq.outsourced-product-name")}</Label>
                        <Input
                          id={`product-${item.id}`}
                          placeholder={t("sq.enter-product-name")}
                          value={item.product_name}
                          onChange={(e) => updateItem(item.id, "product_name", e.target.value)}
                        />
                      </div>
                      <div className="col-span-2 lg:col-span-3 space-y-2">
                        <Label htmlFor={`supplier-${item.id}`}>{t("field.supplier")}</Label>
                        <Select
                          value={item.supplier_name || ""}
                          onValueChange={(value) => updateItem(item.id, "supplier_name", value)}
                        >
                          <SelectTrigger id={`supplier-${item.id}`} className="w-full">
                            <SelectValue placeholder={t("common.select-supplier")} />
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
                  <div className="col-span-1 lg:col-span-1 space-y-2">
                    <Label htmlFor={`quantity-${item.id}`}>{t("quantity")}</Label>
                    {(() => {
                      const stockLimit = item.item_type === "inventory" ? lineStock(item) : null
                      return (
                        <>
                          <Input
                            id={`quantity-${item.id}`}
                            type="number"
                            min="1"
                            max={newWorkflow ? undefined : stockLimit ?? undefined}
                            value={item.quantity}
                            onChange={(e) => {
                              let next = Number(e.target.value)
                              if (!newWorkflow && stockLimit !== null && !isNaN(next) && next > stockLimit) {
                                next = stockLimit
                              }
                              updateItem(item.id, "quantity", next)
                            }}
                          />
                          {newWorkflow ? (
                            <StockShortfallNote free={stockLimit} requested={item.quantity} />
                          ) : (
                            stockLimit !== null && (
                              <p className="text-xs text-muted-foreground">{stockLimit} {t("common.in-stock")}</p>
                            )
                          )}
                        </>
                      )
                    })()}
                  </div>
                  <div className="col-span-1 lg:col-span-2 space-y-2">
                    <Label htmlFor={`price-${item.id}`}>{t("common.unit-cost-egp")}</Label>
                    <Input
                      id={`price-${item.id}`}
                      type="number"
                      min="0"
                      step="0.01"
                      value={item.unit_price}
                      onChange={(e) => updateItem(item.id, "unit_price", Number(e.target.value))}
                    />
                  </div>
                  <div className="col-span-1 lg:col-span-1 space-y-2">
                    <Label htmlFor={`markup-${item.id}`}>{t("so.markup")}</Label>
                    <Input
                      id={`markup-${item.id}`}
                      type="number"
                      min="0"
                      step="0.1"
                      value={item.markup}
                      onChange={(e) => updateItem(item.id, "markup", Number(e.target.value))}
                    />
                  </div>
                  <div className="col-span-1 lg:col-span-1 space-y-2">
                    <Label>{t("total")}</Label>
                    <div className="text-sm font-medium pt-2"><Money value={item.quantity * getItemFinalPrice(item)} /> {t("common.egp-2")}</div>
                    {(item.markup || 0) > 0 && (
                      <div className="text-xs text-muted-foreground">@ {getItemFinalPrice(item).toFixed(2)}</div>
                    )}
                  </div>
                  <div className="col-span-1 lg:col-span-1">
                    <Button variant="destructive" size="icon" aria-label={t("action.remove-item")} onClick={() => removeItem(item.id)}>
                      <Trash2 className="h-4 w-4" />
                    </Button>
                  </div>
                  <div className="col-span-2 lg:col-span-12">
                    <LinePictureControl
                      id={item.id}
                      value={{ image_url: item.image_url, with_product_picture: item.with_product_picture }}
                      onChange={(next) =>
                        setItems((prev) => prev.map((line) => (line.id === item.id ? { ...line, image_url: next.image_url ?? null, with_product_picture: Boolean(next.with_product_picture) } : line)))
                      }
                      isProductLine={item.item_type === "inventory" && Boolean(item.product_id) && !item.from_inventory_id}
                      productPicture={item.product_id ? productPictures[item.product_id] : undefined}
                    />
                  </div>
                </div>
                )
              })}
            </div>
          )}
        </CardContent>
      </Card>

      {/* Delivery: zone, amount, and whether it goes into the item prices (lib/delivery-cost.ts) */}
      <DeliveryFields
        value={delivery}
        onChange={setDelivery}
        itemsValue={items.reduce((sum, item) => sum + item.quantity * Number(getItemFinalPrice(item).toFixed(2)), 0)}
        canEditZones={userRole === "ceo" || userRole === "admin"}
      />

      {/* Discount & Pricing Card - Apply discount to subtotal BEFORE payment calculations */}
      <Card>
        <CardHeader>
          <CardTitle>{t("sq.discount-pricing")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <DiscountFields
            discountType={discountType}
            discountValue={discountValue}
            subtotal={subtotal}
            onDiscountTypeChange={setDiscountType}
            onDiscountValueChange={setDiscountValue}
          />
        </CardContent>
      </Card>

      {/* Payment Terms Card */}
      <Card>
        <CardHeader>
          <CardTitle>{t("field.payment-terms")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <PaymentTypeSelector value={paymentType} onChange={setPaymentType} />

          {paymentType === "installments" && (
            <InstallmentFields
              totalAmount={subtotal}
              installmentMonths={paymentDetails.installmentMonths || 6}
              paymentStartDate={paymentDetails.paymentStartDate || ""}
              onInstallmentMonthsChange={(months) => handlePaymentDetailChange("installmentMonths", months)}
              onPaymentStartDateChange={(date) => handlePaymentDetailChange("paymentStartDate", date)}
            />
          )}


          {paymentType === "hybrid" && (
            <HybridFields
              totalAmount={subtotal}
              downPaymentType={paymentDetails.downPaymentType || "cash"}
              downPaymentPercent={paymentDetails.downPaymentPercent || 50}
              downPaymentAmount={paymentDetails.downPaymentAmount || 0}
              remainingInstallmentMonths={paymentDetails.remainingInstallmentMonths || 6}
              downPaymentChequeNumber={paymentDetails.downPaymentChequeNumber || ""}
              downPaymentChequeBank={paymentDetails.downPaymentChequeBank || ""}
              downPaymentChequeDueDate={paymentDetails.downPaymentChequeDueDate || ""}
              paymentStartDate={paymentDetails.paymentStartDate || ""}
              downPaymentDueDate={paymentDetails.downPaymentDueDate || ""}
              onDownPaymentTypeChange={(val) => handlePaymentDetailChange("downPaymentType", val)}
              onDownPaymentPercentChange={(val) => handlePaymentDetailChange("downPaymentPercent", val)}
              onDownPaymentAmountChange={(val) => handlePaymentDetailChange("downPaymentAmount", val)}
              onRemainingInstallmentMonthsChange={(val) => handlePaymentDetailChange("remainingInstallmentMonths", val)}
              onDownPaymentChequeNumberChange={(val) => handlePaymentDetailChange("downPaymentChequeNumber", val)}
              onDownPaymentChequeBankChange={(val) => handlePaymentDetailChange("downPaymentChequeBank", val)}
              onDownPaymentChequeDueDateChange={(val) => handlePaymentDetailChange("downPaymentChequeDueDate", val)}
              onPaymentStartDateChange={(val) => handlePaymentDetailChange("paymentStartDate", val)}
              onDownPaymentDueDateChange={(val) => handlePaymentDetailChange("downPaymentDueDate", val)}
            />
          )}

          {/* Payment Schedule Editor - for Installments and Hybrid */}
          {(paymentType === "installments" || paymentType === "hybrid") && (
            <PaymentScheduleEditor
              paymentType={paymentType}
              totalAmount={subtotal * 1.14}
              downPaymentAmount={paymentDetails.downPaymentAmount || 0}
              downPaymentDueDate={paymentDetails.downPaymentDueDate || ""}
              installmentMonths={paymentType === "installments" ? (paymentDetails.installmentMonths || 6) : (paymentDetails.remainingInstallmentMonths || 6)}
              paymentStartDate={paymentDetails.paymentStartDate || ""}
              onScheduleChange={setPaymentSchedule}
            />
          )}

        </CardContent>
      </Card>

      {/* Combined pricing + payment summary - shown once, at the end, after all inputs are set */}
      <OrderSummaryCard
        subtotal={subtotal}
        discountType={discountType}
        discountValue={discountValue}
        vatEnabled={true}
        vatRate={VAT_RATE}
        paymentType={paymentType}
        paymentDetails={paymentDetails}
      />

      <Card>
        <CardHeader>
          <CardTitle>{t("sq.additional-information")}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="space-y-2">
            <Label htmlFor="notes">{t("sq.notes-terms-conditions")}</Label>
            <Textarea
              id="notes"
              placeholder={t("sq.enter-any-additional-notes-or")}
              rows={4}
              value={notes}
              onChange={(e) => setNotes(e.target.value)}
            />
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardContent className="pt-6">
          <div className="flex justify-between items-start">
            <div className="space-y-2">
              <Button onClick={handleSaveAndGeneratePDF} size="lg" className="gap-2" disabled={isCreatingQuotation}>
                <Printer className="h-5 w-5" />
                {isCreatingQuotation ? t("common.saving") : t("sq.save-generate-pdf")}
              </Button>
              <p className="text-sm text-muted-foreground">{t("sq.saves-quotation-and-opens-pdf")}</p>
              {isSavingDraft && <p className="text-xs text-muted-foreground">{t("sq.saving-draft")}</p>}
              {newWorkflow && (
                <div className="space-y-1 pt-2">
                  <RequestPriceButton prepare={prepareRequestPrice} suppliers={suppliers} size="default" />
                  <p className="text-xs text-muted-foreground">
                    {t("chain.request-price-hint")}
                    {!savedQuotation && ` ${t("chain.request-price-saves-first")}`}
                  </p>
                </div>
              )}

              {savedQuotation && savedPdfUrl && (
                <div role="status" className="rounded-md border border-green-600/40 bg-green-50 dark:bg-green-950/30 p-3 text-sm space-y-2">
                  <p className="font-medium">{fill(t("sq.quotation-saved-number"), { number: String(savedQuotation.quotation_number ?? "") })}</p>
                  <div className="flex flex-wrap gap-2">
                    <Button asChild variant="outline" size="sm" className="gap-2">
                      <a href={savedPdfUrl} target="_blank" rel="noopener">
                        <FileText className="h-4 w-4" />
                        {t("sq.open-pdf")}
                      </a>
                    </Button>
                    {savedQuotation.id != null && <SendToCustomerButton kind="quotation" id={savedQuotation.id} />}
                  </div>
                </div>
              )}

              {savedQuotation && (
                <div className="mt-4 pt-4 border-t">
                  <SupplierQuoteComparison
                    salesQuotationId={savedQuotation.id}
                    quotationItems={items.map((item) => ({
                      id: item.id,
                      productName: item.product_name,
                      quantity: item.quantity,
                      unitPrice: item.unit_price,
                    }))}
                  />
                </div>
              )}
            </div>
            <div className="space-y-2 w-full lg:w-auto lg:min-w-[300px]">
              <div className="flex justify-between py-2 border-b">
                <span className="font-medium">{t("common.subtotal")}</span>
                <span><Money value={subtotal} /> {t("common.egp-2")}</span>
              </div>
              <div className="flex justify-between py-2 border-b">
                <span className="font-medium">{t("common.vat-14")}</span>
                <span><Money value={tax} /> {t("common.egp-2")}</span>
              </div>
              <div className="flex justify-between py-2 text-lg font-bold">
                <span>{t("common.total")}</span>
                <span><Money value={total} /> {t("common.egp-2")}</span>
              </div>
            </div>
          </div>
        </CardContent>
      </Card>
    </div>
  )
}
