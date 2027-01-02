// Role → sidebar items, moved out of sidebar.tsx so plain-TS logic and tests can read them.
// The item set per role is golden data: lib/__tests__/sidebar-groups.test.ts pins it to main.
import {
  Home,
  LayoutDashboard,
  ShoppingCart,
  Building2,
  Warehouse,
  CreditCard,
  Users,
  TrendingUp,
  DollarSign,
  Package,
  UsersIcon,
  Wallet,
  Sparkles,
  TrendingUpIcon,
  Settings,
  BarChart3,
  Calculator,
  PackageX,
  ClipboardCheck,
  CheckSquare,
  Activity,
  FileText,
  Truck,
  UserCog,
  ArrowLeftRight,
  Wrench,
  FileSpreadsheet,
  Receipt,
  ClipboardList,
  Gauge,
  HandCoins,
  Link2,
  type LucideIcon,
} from "lucide-react"
import type { UserRole } from "@/lib/types"

export interface NavItem {
  id: string
  label: string
  icon: LucideIcon
  // Shown dimmed and not clickable (not in use yet for this role).
  disabled?: boolean
}

export const ROLE_MODULES: Record<UserRole, NavItem[]> = {
  admin: [
    { id: "user-management", label: "module.user-management", icon: UsersIcon },
    { id: "hr-management", label: "module.hr-management", icon: UserCog },
    { id: "metrics-validation", label: "module.metrics-validation", icon: CheckSquare },
    { id: "system-health", label: "module.system-health", icon: Activity },
    { id: "e-invoice-settings", label: "module.e-invoice-settings", icon: Receipt },
    { id: "maintenance-workers", label: "module.maintenance-workers", icon: Link2 },
  ],
  // The CEO sees every screen and may edit and approve everything (owner, 2026-11-01).
  ceo: [
    // Dashboard and Analytics are one screen for the CEO (owner, 2027-01-02)
    { id: "dashboard", label: "module.dashboard", icon: LayoutDashboard },
    { id: "ceo-chat", label: "module.ceo-chat", icon: Sparkles },
    { id: "hr-management", label: "module.hr-management", icon: UserCog },
    { id: "suppliers", label: "module.suppliers", icon: Building2 },
    { id: "products", label: "module.products", icon: Package },
    { id: "po-requests", label: "module.po-requests", icon: FileText },
    { id: "purchase-orders", label: "module.purchase-orders", icon: ShoppingCart },
    { id: "pricing-review", label: "module.pricing-review", icon: TrendingUpIcon, disabled: true },
    { id: "costing-settings", label: "module.costing-settings", icon: Settings, disabled: true },
    { id: "inventory", label: "module.inventory", icon: Warehouse },
    { id: "inventory-audit", label: "module.inventory-audit", icon: ClipboardCheck },
    { id: "goods-receipt-tracking", label: "module.goods-receipt-tracking", icon: ClipboardCheck },
    { id: "goods-receipt", label: "module.goods-receipt", icon: Package },
    { id: "warehouse-transfers", label: "module.warehouse-transfers", icon: ArrowLeftRight },
    { id: "reorder-suggestions", label: "module.reorder-suggestions", icon: Calculator },
    { id: "lost-sales", label: "module.lost-sales", icon: PackageX },
    { id: "accounts-payable", label: "module.accounts-payable", icon: CreditCard },
    { id: "customers", label: "module.customers", icon: Users },
    { id: "sales-orders", label: "module.sales-orders", icon: TrendingUp },
    { id: "approve-sales-orders", label: "module.approve-sales-orders", icon: CheckSquare },
    { id: "delivery-permits", label: "module.delivery-permits", icon: FileText },
    { id: "warehouse-delivery", label: "module.warehouse-delivery", icon: Package },
    { id: "shipment", label: "module.shipping", icon: Truck },
    { id: "operations-management", label: "module.operations-management", icon: Wrench },
    { id: "accounts-receivable", label: "module.accounts-receivable", icon: DollarSign },
    { id: "balance", label: "module.balance", icon: Wallet },
    { id: "finance-reports", label: "module.finance-reports", icon: FileSpreadsheet },
    { id: "e-invoice-settings", label: "module.e-invoice-settings", icon: Receipt },
    { id: "user-management", label: "module.user-management", icon: UsersIcon },
    { id: "maintenance-workers", label: "module.maintenance-workers", icon: Link2 },
    { id: "metrics-validation", label: "module.metrics-validation", icon: CheckSquare },
    { id: "system-health", label: "module.system-health", icon: Activity },
  ],
  // Accountant (owner request, 2026-11-14): no dashboard, analytics, balance, pricing review, costing settings,
  // payment schedule or maintenance invoices. Goods receipt added (owner 2026-12-30: "accountant should see the goods
  // receipt tab and should be able to take action").
  accountant: [
    { id: "accountant-home", label: "module.accountant-home", icon: Home },
    { id: "approve-sales-orders", label: "module.approve-sales-orders", icon: CheckSquare },
    { id: "sales-orders", label: "module.sales-orders", icon: TrendingUp },
    { id: "purchase-orders", label: "module.purchase-orders", icon: ShoppingCart },
    // every inventory tab (owner 2027-01-02: "make the accountant see all inventory tabs and take the actions he wants")
    { id: "inventory", label: "module.inventory", icon: Warehouse },
    { id: "inventory-audit", label: "module.inventory-audit", icon: ClipboardCheck },
    { id: "goods-receipt-tracking", label: "module.goods-receipt-tracking", icon: ClipboardCheck },
    { id: "goods-receipt", label: "module.goods-receipt", icon: Package },
    { id: "warehouse-transfers", label: "module.warehouse-transfers", icon: ArrowLeftRight },
    { id: "reorder-suggestions", label: "module.reorder-suggestions", icon: Calculator },
    { id: "accounts-payable", label: "module.accounts-payable", icon: CreditCard },
    { id: "accounts-receivable", label: "module.accounts-receivable", icon: DollarSign },
    { id: "customers", label: "module.customers", icon: Users },
    { id: "suppliers", label: "module.suppliers", icon: Building2 },
    { id: "delivery-permits", label: "module.delivery-permits", icon: FileText },
    { id: "finance-reports", label: "module.finance-reports", icon: FileSpreadsheet },
    { id: "e-invoice-settings", label: "module.e-invoice-settings", icon: Receipt },
  ],
  "sales-rep": [
    { id: "dashboard", label: "module.dashboard", icon: LayoutDashboard },
    { id: "analytics", label: "module.analytics", icon: BarChart3 },
    { id: "customers", label: "module.customers", icon: Users },
    { id: "sales-orders", label: "module.sales-orders", icon: TrendingUp },
    { id: "delivery-permits", label: "module.delivery-permits", icon: FileText },
    { id: "inventory", label: "module.inventory", icon: Warehouse },
    { id: "lost-sales", label: "module.lost-sales", icon: PackageX },
    { id: "accounts-receivable", label: "module.accounts-receivable", icon: DollarSign },
    { id: "operations-management", label: "module.operations-management", icon: Wrench },
  ],
  "warehouse-rep": [
    { id: "dashboard", label: "module.dashboard", icon: LayoutDashboard },
    { id: "inventory", label: "module.inventory", icon: Warehouse },
    { id: "inventory-audit", label: "module.inventory-audit", icon: ClipboardCheck },
    { id: "warehouse-transfers", label: "module.warehouse-transfers", icon: ArrowLeftRight },
    { id: "warehouse-delivery", label: "module.warehouse-delivery", icon: Package },
    { id: "delivery-permits", label: "module.delivery-permits", icon: FileText },
    { id: "goods-receipt", label: "module.goods-receipt", icon: Package },
    { id: "goods-receipt-tracking", label: "module.goods-receipt-tracking", icon: ClipboardCheck },
  ],
  "po-rep": [
    { id: "dashboard", label: "module.dashboard", icon: LayoutDashboard },
    { id: "analytics", label: "module.analytics", icon: BarChart3 },
    { id: "suppliers", label: "module.suppliers", icon: Building2 },
    { id: "products", label: "module.products", icon: Package },
    { id: "po-requests", label: "module.po-requests", icon: FileText },
    { id: "purchase-orders", label: "module.purchase-orders", icon: ShoppingCart },
    { id: "goods-receipt-tracking", label: "module.goods-receipt-tracking", icon: ClipboardCheck },
    { id: "inventory", label: "module.inventory", icon: Warehouse },
    { id: "reorder-suggestions", label: "module.reorder-suggestions", icon: Calculator },
    { id: "lost-sales", label: "module.lost-sales", icon: PackageX },
  ],
  shipment: [
    { id: "shipment", label: "module.shipping", icon: Truck },
    { id: "delivery-permits", label: "module.delivery-permits", icon: FileText },
  ],
  // Maintenance (owner-approved 2026-11-17): one screen, the quick maintenance invoice.
  maintenance: [{ id: "maintenance-quick-invoice", label: "module.maintenance-quick-invoice", icon: Wrench }],
}

// Maintenance job orders (phase A1). Kept out of ROLE_MODULES (that list is the pinned, always-on menu): CEO and admin
// get these two screens always, the maintenance role only while the "job orders live" switch is on.
export const JOB_ORDER_ITEMS: NavItem[] = [
  { id: "maintenance-dashboard", label: "module.maintenance-dashboard", icon: Gauge },
  { id: "job-orders", label: "module.job-orders", icon: ClipboardList },
]

// إذن صرف (job orders A2b): the accountant's worker cash advances. Like the job-order screens it follows the switch:
// CEO and admin always, the accountant only while job orders are live. Not in ROLE_MODULES for the same reason.
export const ADVANCE_ITEMS: NavItem[] = [{ id: "job-advances", label: "module.job-advances", icon: HandCoins }]

/**
 * The menu with the job-order screens added for the people who may see them (CEO/admin always, maintenance when live),
 * and the إذن صرف screen (CEO/admin always, the accountant when live).
 */
export function withJobOrderItems(items: NavItem[], roles: readonly string[], live: boolean): NavItem[] {
  const top = roles.includes("ceo") || roles.includes("admin")
  let out = items
  if (top || (live && roles.includes("maintenance"))) {
    const rest = out.filter((i) => !JOB_ORDER_ITEMS.some((j) => j.id === i.id))
    // Next to the other maintenance screens: before the quick invoice, else after operations, else at the end.
    // (The upload-links screen sits with the admin screens since 2026-12-01, so it is no anchor.)
    const quick = rest.findIndex((i) => i.id === "maintenance-quick-invoice")
    const ops = rest.findIndex((i) => i.id === "operations-management")
    const at = quick >= 0 ? quick : ops >= 0 ? ops + 1 : -1
    out = at < 0 ? [...rest, ...JOB_ORDER_ITEMS] : [...rest.slice(0, at), ...JOB_ORDER_ITEMS, ...rest.slice(at)]
  }
  if (top || (live && roles.includes("accountant"))) {
    const rest = out.filter((i) => !ADVANCE_ITEMS.some((j) => j.id === i.id))
    // with the money screens: after finance reports when there, else at the end
    const at = rest.findIndex((i) => i.id === "finance-reports")
    out = at < 0 ? [...rest, ...ADVANCE_ITEMS] : [...rest.slice(0, at + 1), ...ADVANCE_ITEMS, ...rest.slice(at + 1)]
  }
  return out
}

export const ROLE_DISPLAY_NAMES: Record<UserRole, string> = {
  admin: "role.admin",
  ceo: "role.ceo",
  accountant: "role.accountant",
  "sales-rep": "role.sales-rep",
  "warehouse-rep": "role.warehouse-rep",
  "po-rep": "role.purchasing",
  shipment: "role.shipping",
  maintenance: "role.maintenance",
}
