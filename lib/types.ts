export type UserRole = "ceo" | "accountant" | "sales-rep" | "warehouse-rep" | "po-rep" | "admin" | "shipment" | "maintenance"

export interface User {
  id: string
  name: string
  email: string
  password: string
  /** The role of the screen that is open (for people with several roles, see lib/auth/role-nav.ts). */
  role: UserRole
  /** Every role of the logged-in person; the role picker gives just [role]. */
  roles?: UserRole[]
  /** users.user_id of the logged-in person (absent for the role picker). */
  userId?: number
}

export interface Supplier {
  id: string
  name: string // Mapped from supplier_name
  email: string
  phone: string
  countryCode?: string // Added countryCode field for phone number formatting
  address: string
  city?: string
  country?: string
  paymentTerms?: string
  createdDate?: string
  leadTimeDays?: number // Average lead time in days for orders from this supplier
  taxRegistrationNumber?: string // ETA e-invoice
}

export interface Product {
  id: string
  productName: string
  sku: string
  description?: string
  unitPrice: number
  category: string
  unit?: string
  createdDate?: string
  desiredExcess?: number
  moq?: number
  lastLandedCost?: number
  markupPercentage?: number
  costUpdatedAt?: string
  costUpdatedBy?: number
  etaCodeId?: number | null // ETA e-invoice item code (eta_item_codes.code_id)
  etaUnitType?: string // ETA unit code (EA, SET, KGM, ...)
}

export type PaymentType = "cash" | "installments" | "cheque" | "hybrid" | "bank_transfer"
export type DownPaymentType = "cash" | "cheque" | "bank_transfer"
export type SOType = "EQUIPMENT" | "MAINTENANCE_PARTS" | "MIXED"
export type ItemCategory = "EQUIPMENT" | "MAINTENANCE_PARTS"
export type DeliveryPermitStatus =
  | "DRAFT"
  | "PRINTED"
  | "OUT_FOR_DELIVERY"
  | "SUBMITTED_SIGNED"
  | "APPROVED"
  | "REJECTED"
  | "READY_FOR_PICKUP" // Added new status - Warehouse marks ready

export type FulfillmentStatus = "PENDING" | "OUT_FOR_DELIVERY" | "CONFIRMED"

export interface PaymentDetails {
  paymentType: PaymentType
  // Installment fields
  installmentMonths?: number
  monthlyAmount?: number
  // Cheque fields
  chequeNumber?: string
  chequeBankName?: string
  chequeDueDate?: string
  chequeAmount?: number
  chequeNotes?: string
  // Hybrid fields
  downPaymentType?: DownPaymentType
  downPaymentAmount?: number
  downPaymentPercent?: number
  remainingAmount?: number
  remainingInstallmentMonths?: number
  // Hybrid + Cheque down payment fields
  downPaymentChequeNumber?: string
  downPaymentChequeBank?: string
  downPaymentChequeDueDate?: string
}

export interface PurchaseOrder {
  id: string
  poNumber: string
  /** A number the person typed instead of the automatic one (sent as manualNumber; lib/doc-number.ts) */
  manualNumber?: string
  supplierId: string
  /** the price request (PR) this PO answers, if any */
  poRequestId?: string
  poRequestNumber?: string
  /** Sales order of the price request this PO came from (for the "For sales order" column). */
  poRequestSoId?: string
  orderDate: string
  deliveryDate: string
  items: POItem[]
  status: "draft" | "pending" | "approved" | "rejected"
  total: number
  notes: string
  paymentTerms: "prepaid" | "installment"
  installments?: number
  currency?: "EGP" | "USD" | "EUR" // Added EUR to currency options
  poInvoiceUrl?: string // Added PO invoice URL field
  rejectionReason?: string // Added rejection reason field
  taxAmount?: number
  otherCosts?: number
  costFinalized?: boolean
  costFinalizedAt?: string
  costFinalizedBy?: number
  /** closed without a closing bill: nothing was left to bill (lib/po-closed-marker.ts) */
  closedWithoutBill?: boolean
  /** reopened while keeping its closing bill (2026-11-22): open; closing again updates that bill */
  reopenedKeptBillId?: number | null
  paymentType?: PaymentType
  paymentDetails?: PaymentDetails
  bankName?: string
  bankAccountNumber?: string
  bankSwiftCode?: string
  bankIban?: string
  bankBranch?: string
  bankHolderName?: string
  chequeNumber?: string
  chequeBankName?: string
  chequeDueDate?: string
  chequeAmount?: number
  chequeNotes?: string
  downPaymentChequeNumber?: string
  downPaymentChequeBank?: string
  downPaymentChequeDueDate?: string
  downPaymentType?: DownPaymentType
  downPaymentAmount?: number
  downPaymentPercent?: number
  downPaymentDueDate?: string
  remainingAmount?: number
  remainingInstallmentMonths?: number
  monthlyAmount?: number
  paymentStartDate?: string
  scheduleEntries?: any[]
  scheduleMode?: string
}

export interface POItem {
  id?: string
  productId: string
  productName: string
  quantity: number
  unitPrice: number
  total: number
  allocatedTax?: number
  allocatedOverhead?: number
  landedCost?: number
}

export interface GoodsReceipt {
  id: string
  grNumber: string
  poId: string
  date: string
  items: GRItem[]
  status: "pending" | "completed"
  notes: string
}

export interface GRItem {
  id: string
  productName: string
  quantityReceived: number
  quantityOrdered: number
  unitPrice: number
}

export interface InventoryItem {
  id: string
  inventoryId?: number
  productId: string
  productName: string
  sku: string
  category?: string
  quantity: number
  /** stock held for approved sales orders, product level (null: not available) */
  onHold?: number | null
  /** part of onHold held by quotations waiting for the customer (new quotation workflow) */
  onHoldByQuotations?: number | null
  /** a stored outsourced item: the open sales order (and customer) it is on hold for */
  heldFor?: { soNumber: string; customerName: string | null } | null
  /** outsourced item purchased for that open order: Pending tab, not On hand */
  purchasedFor?: boolean
  available?: number | null
  unit: string
  reorderPoint: number
  unitCost: number
  totalValue?: number
  location: string
  warehouseId: number
  warehouseName?: string
  lastUpdated: string
  isReturned?: boolean
  isOutsourced?: boolean
  supplierName?: string | null
  soNumber?: string | null
  outsourcedName?: string | null
}

export interface SupplierProduct {
  id: string
  supplierId: string
  productId: string
  supplierName?: string
  productName?: string
  supplierSku?: string
  unitCost?: number
  leadTimeDays?: number
  isPreferred: boolean
}

export interface AccountsPayableInvoice {
  // Renamed from SupplierInvoice
  id: string
  invoiceNumber: string
  supplierId: string
  supplierName?: string
  poId: string
  poNumber?: string
  amount: number
  totalAmount: number
  paidAmount: number
  date: string
  invoiceDate: string
  dueDate: string
  items: InvoiceItem[]
  balance: number
  installmentMonths: number
  monthsPaid: number
  status: "pending" | "partially_paid" | "paid" | "overdue" // Added "overdue" to match DB constraint
  invoiceFileUrl?: string // Added for uploaded invoice
  lastPaymentDate?: string
  paymentReceiptUrl?: string
  paymentTerms?: string
  paymentType?: string // cash, installments, cheque, hybrid, prepaid
  downPaymentAmount?: number
  remainingAmount?: number
  remainingInstallmentMonths?: number
  monthlyAmount?: number
  paymentStartDate?: string
  downPaymentDueDate?: string
  /** the supplier's own invoice number typed on the bill */
  supplierInvoiceNumber?: string | null
  /** several bills per PO (2026-11-17): this bill's place among its PO's bills, and how many there are */
  poBillNo?: number | null
  poBillCount?: number | null
  /** A bill for part of a PO: its own share of the PO's payment plan (lib/po-bill-schedule.ts), else null */
  billSchedule?: { dueDate: string; amount: number; isDownPayment: boolean }[] | null
}

export type SupplierInvoice = AccountsPayableInvoice

export interface InvoiceItem {
  id: string
  description: string
  quantity: number
  unitPrice: number
  total: number
}

export interface SupplierPayment {
  id: string
  invoiceId: string
  supplierId: string
  amount: number
  date: string
  paymentMethod: string
  referenceNumber: string
  status: "pending" | "completed"
}

export interface Customer {
  id: string
  name: string // Mapped from customer_name
  email: string
  /** where our invoice e-mails go (comma-separated allowed); the main e-mail when empty */
  accountantEmail?: string
  /** the customer's purchasing contact: quotations and sales orders are e-mailed here (comma-separated allowed) */
  salespersonEmail?: string
  phone: string
  countryCode?: string // Added countryCode field for phone number formatting
  address: string
  city?: string
  country?: string
  creditLimit?: number
  paymentTerms?: number
  status?: "active" | "inactive"
  createdDate?: string
  // ETA e-invoice
  receiverType?: "B" | "P" | "F"
  taxRegistrationNumber?: string
  nationalId?: string
  governorate?: string // English name
  region?: string
  street?: string
  buildingNumber?: string
}

export interface SalesOrder {
  id: string
  soNumber: string
  /** A number the person typed instead of the automatic one (sent as manualNumber; lib/doc-number.ts) */
  manualNumber?: string
  customerId: string
  orderDate: string
  deliveryDate: string
  deliveryAddress?: string
  deliveryContactName?: string
  deliveryContactPhone?: string
  items: SOItem[]
  status:
    | "draft"
    | "pending"
    | "pending_accountant" // After sales rep creates SO
    | "accountant_approved" // After accountant uploads invoice and approves
    | "ready_for_delivery" // After warehouse marks as ready to ship
    | "shipped" // After shipping team ships and uploads invoice
    | "delivered"
    | "cancelled"
  soType?: SOType // Add SO type field
  subtotal?: number // Sum of all line items before discount
  discountType?: "none" | "percentage" | "fixed"
  discountValue?: number // Percentage or fixed amount
  discountAmount?: number // Calculated discount amount
  total: number // Net total after discount
  notes: string
  paymentTerms: "prepaid" | "installment"
  installments?: number
  invoiceFileUrl?: string // Invoice uploaded by accountant
  approvalDocumentUrl?: string | null // Customer approval document uploaded when the quotation was converted
  customerPo?: string | null // The customer's purchase order number (optional; sent to the tax portal on invoices)
  isBlanket?: boolean // a blanket order (owner 2026-12-30): a label and a filter only
  delivery?: import("./delivery-cost").DeliveryChoice // delivery zone / amount / «إضافة التوصيل إلى أسعار الأصناف»
  shippingInvoiceUrl?: string // Shipping invoice uploaded by shipping team
  paymentType?: PaymentType
  paymentDetails?: PaymentDetails
}

export interface SOItem {
  id?: string
  productId: string
  productName: string
  quantity: number
  unitPrice: number
  total: number
  itemCategory?: ItemCategory // Add item category field
  /** Outsourced line: cost per unit before markup (fills the purchase order) */
  costEstimate?: number | null
}

export interface AccountsReceivableInvoice {
  id: string
  invoiceNumber: string
  customerId: string
  customerName?: string
  soId: string
  soNumber?: string
  paymentTerms?: string | null
  isMaintenance?: boolean
  /** Accounts Receivable tab: "maintenance" for work-order and quick maintenance invoices, else "sales" */
  arTab?: "sales" | "maintenance"
  date: string
  dueDate: string
  items: InvoiceItem[]
  amount: number
  collectedAmount: number // Make sure this exists
  balance: number // Added balance field
  installmentMonths: number
  monthsPaid: number
  status: "pending" | "partially_paid" | "paid" | "overdue" // Added "overdue" to match DB constraint
  paymentReceipts?: Array<{ month: number; url: string }>
  pdfUrl?: string
  vatInvoiceUrl?: string
  /** the invoice that replaced this one (a corrected and reissued invoice); null while still being corrected */
  replacedByInvoiceId?: string | null
  /** why a maintenance invoice was cancelled (status "cancelled", lib/minv-cancel.ts) */
  cancelReason?: string | null
}

export type CustomerInvoice = AccountsReceivableInvoice

export interface CustomerPayment {
  id: string
  invoiceId: string
  customerId: string
  amount: number
  date: string
  paymentMethod: string
  referenceNumber: string
  status: "pending" | "completed"
}

export interface Installment {
  id: string
  invoiceId: string
  customerId: string
  amount: number
  dueDate: string
  status: "pending" | "paid"
  paymentDate?: string
}

export interface BalanceEntry {
  id: string
  type: "sales_order" | "purchase_order" | "ar_payment" | "ap_payment"
  referenceId: string // SO ID or PO ID or Invoice ID
  referenceNumber: string // SO Number or PO Number or Invoice Number
  amount: number // Positive for income, negative for expenses
  description: string
  createdAt: string
  createdBy: string
}

export interface WebhookConfig {
  id: string
  name: string
  url: string
  event: WebhookEvent
  enabled: boolean
  createdAt: string
  headers?: Record<string, string>
}

export type WebhookEvent =
  | "sales_order.created"
  | "sales_order.approved"
  | "purchase_order.created"
  | "purchase_order.approved"
  | "inventory.low_stock"
  | "payment.received"
  | "invoice.uploaded"
  | "customer.created"
  | "supplier.created"

export interface WebhookPayload {
  event: WebhookEvent
  timestamp: string
  data: any
}

export interface InventoryBatch {
  batchId: number
  productId: number
  poId?: number
  poNumber?: string
  quantityReceived: number
  quantityAvailable: number
  unitCost: number
  landedCostPerUnit?: number
  receivedDate: string
  batchSequence: number
  createdAt: string
}

export interface InventoryAllocation {
  allocationId: number
  salesOrderItemId: number
  soId: number
  batchId: number
  productId: number
  quantityAllocated: number
  costPerUnit: number
  totalCogs: number
  allocationMethod: "FIFO" | "LIFO"
  allocatedAt: string
}

export interface DeliveryPermit {
  id: string
  permitNo: string
  salesOrderId: string
  soNumber?: string
  soTotal?: number
  customerId?: string
  customerName?: string
  recipientName?: string
  recipientPhone?: string
  deliveryAddress?: string
  driverName?: string
  courierId?: string // Added courierId field for courier assignment
  status: DeliveryPermitStatus
  rejectionReason?: string
  printedAt?: string
  printedBy?: number
  outForDeliveryAt?: string
  outForDeliveryBy?: number
  submittedSignedAt?: string
  submittedSignedBy?: number
  approvedAt?: string
  approvedBy?: number
  rejectedAt?: string
  rejectedBy?: number
  createdBy?: number
  createdAt?: string
  updatedAt?: string
  items?: DeliveryPermitItem[]
  files?: DeliveryPermitFile[]
  /** set while the permit's invoice is open for correction (Correct and reissue) */
  openCorrection?: { invoiceNumber: string | null } | null
  /** some line comes from our warehouse, so the warehouse must prepare it before shipping (2026-11-22) */
  needsPreparation?: boolean
  /** allocated by the warehouse (READY_FOR_SHIPMENT and on, or printed after allocation) */
  prepared?: boolean
  /** every line goes straight from the supplier to the customer */
  directFromSupplier?: boolean
  /** the actions the server allows next (lib/dp-transitions.ts allowedDpActions) */
  nextActions?: string[]
  allocatedAt?: string | null
  /** sent back to shipping for a new signed upload (wrong / unclear upload), with the reason */
  needsReupload?: boolean
  reuploadReason?: string | null
}

export interface DeliveryPermitItem {
  id?: string
  permitId: string
  productId?: string
  itemNameSnapshot: string
  skuSnapshot?: string
  unitSnapshot?: string
  quantity: number
  unitPrice?: number
  total?: number
  returnedQuantity?: number
  /** "direct" = shipped straight from the supplier to the customer (never in our warehouse) */
  deliveryRoute?: "warehouse" | "direct"
}

export interface DeliveryPermitFile {
  id: string
  permitId: string
  fileType: "SIGNED_PERMIT" | "OTHER"
  fileUrl: string
  fileName?: string
  uploadedBy?: number
  uploadedAt?: string
  notes?: string
}

export interface WorkflowEvent {
  id: string
  entityType: string
  entityId: number
  eventType: string
  oldValue?: string
  newValue?: string
  performedBy?: number
  performedAt: string
  notes?: string
  metadata?: Record<string, any>
}
