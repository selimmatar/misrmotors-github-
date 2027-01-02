"use client"

import { useState, useEffect, useRef } from "react"
import { useAppContext } from "@/lib/app-context"
import { Sidebar } from "@/components/layout/sidebar"
import { Header } from "@/components/layout/header"
import { MobileTabs } from "@/components/layout/mobile-tabs"
import { GlassScreens, GlassSections } from "@/components/layout/glass-nav"
import { CeoDashboardScreen } from "@/components/dashboard/ceo-dashboard"
import { cn } from "@/lib/utils"
import { usePendingCounts } from "@/components/layout/use-pending-counts"
import { isGlass, useLook } from "@/lib/look"
import { effectiveRoleFor, navItemsForRoles, navItemsWithJobOrders, primaryRole } from "@/lib/auth/role-nav"
import { useJobOrdersLive } from "@/lib/job-orders/use-live"
import { hideIdleApprovals } from "@/lib/nav-groups"
import { PurchaseOrderModule } from "@/components/modules/purchase-order-module"
import { PORequestModule } from "@/components/modules/po-request-module"
import { SupplierModule } from "@/components/modules/supplier-module"
import { AccountsPayableModule } from "@/components/modules/accounts-payable-module"
import { CustomerModule } from "@/components/modules/customer-module"
import { AccountsReceivableModule } from "@/components/modules/accounts-receivable-module"
import { FinancialDashboard } from "@/components/modules/financial-dashboard"
import { InventoryModule } from "@/components/modules/inventory-module"
import { ProductModule } from "@/components/modules/product-module"
import { PricingReviewModule } from "@/components/modules/pricing-review-module"
import { InventoryCostingSettings } from "@/components/modules/inventory-costing-settings"
import { AIAssistantModule } from "@/components/modules/ai-assistant-module"
import { UserManagementModule } from "@/components/modules/user-management-module"
import { AccountantModule } from "@/components/modules/accountant-module"
import { ApproveSalesOrdersModule } from "@/components/modules/approve-sales-orders-module"
import { PaymentScheduleModule } from "@/components/modules/payment-schedule-module"
import { ShippingModule } from "@/components/modules/shipping-module"
import { BalanceModule } from "@/components/modules/balance-module"
import { FinanceReportsModule } from "@/components/modules/finance-reports-module"
import { EInvoiceSettingsModule } from "@/components/modules/e-invoice-settings-module"
import { GoodsReceiptModule } from "@/components/modules/goods-receipt-module"
import { AnalyticsDashboard } from "@/components/modules/analytics-dashboard"
import { CEOChatAssistant } from "@/components/modules/ceo-chat-assistant"
import { ReorderSuggestionsModule } from "@/components/modules/reorder-suggestions-module"
import { LostSalesModule } from "@/components/modules/lost-sales-module"
import { InventoryAuditModule } from "@/components/modules/inventory-audit-module"
import MetricsValidationModule from "@/components/modules/metrics-validation-module"
import { SystemHealthModule } from "@/components/modules/system-health-module"
import DeliveryPermitsModule from "@/components/modules/delivery-permits-module" // Added delivery-permits module type
import { SalesQuotationModule } from "@/components/modules/sales-quotation-module" // Import SalesQuotationModule
import { ApproveSalesQuotationsModule } from "@/components/modules/approve-sales-quotations-module"
import { SalesQuotationsHubModule } from "@/components/modules/sales-quotations-hub-module"
import { SalesOrderModule } from "@/components/modules/sales-order-module"
import { WarehouseDeliveryModule } from "@/components/modules/warehouse-delivery-module" // Import WarehouseDeliveryModule
import { CourierManagementModule } from "@/components/modules/courier-management-module" // Import CourierManagementModule
import { HRManagementModule } from "@/components/modules/hr-management-module" // Import HR Management Module
import { WarehouseTransfersModule } from "@/components/modules/warehouse-transfers-module"
import { GoodsReceiptTrackingModule } from "@/components/modules/goods-receipt-tracking-module"
import { MaintenanceInvoicesModule } from "@/components/modules/maintenance-invoices-module"
import { OperationsManagementModule } from "@/components/modules/operations-management-module"
import { MaintenanceQuickInvoiceModule } from "@/components/modules/maintenance-quick-invoice-module"
import { MaintenanceWorkersModule } from "@/components/modules/maintenance-workers-module"
import { JobOrdersModule } from "@/components/modules/job-orders-module"
import { AdvancesScreen } from "@/components/job-orders/advances-screen"
import { MaintenanceDashboardModule, type JobTab } from "@/components/modules/maintenance-dashboard-module"
import { AccountantHome } from "@/components/accountant-home/accountant-home"
import type { User } from "@/lib/types"

interface DashboardProps {
  user: User
  onLogout: () => void
}

type ModuleType =
  | "dashboard"
  | "purchase-orders"
  | "suppliers"
  | "accounts-payable"
  | "customers"
  | "sales-orders"
  | "accounts-receivable"
  | "inventory"
  | "inventory-audit"
  | "products"
  | "pricing-review"
  | "costing-settings"
  | "ai-assistant"
  | "user-management"
  | "accountant"
  | "approve-sales-orders"
  | "shipment"
  | "balance"
  | "goods-receipt"
  | "upcoming-orders"
  | "previous-orders"
  | "analytics"
  | "ceo-chat"
  | "reorder-suggestions"
  | "lost-sales"
  | "metrics-validation"
  | "system-health"
  | "delivery-permits" // Added delivery-permits module type
  | "sales-quotations" // Added sales-quotations module type
  | "approve-sales-quotations" // Added approve-sales-quotations module type
  | "warehouse-delivery" // Added warehouse-delivery module type
  | "courier-management" // Added courier-management module type
  | "hr-management" // Added HR management module type
  | "warehouse-transfers" // Added warehouse-transfers module type
  | "goods-receipt-tracking" // Added goods-receipt-tracking module type
  | "payment-schedule" // Added payment-schedule module type
  | "maintenance-invoices" // Added maintenance-invoices module type
  | "operations-management" // Added operations-management module type
  | "e-invoice-settings"
  | "maintenance-quick-invoice"
  | "maintenance-workers"
  | "job-orders"
  | "maintenance-dashboard"
  | "job-advances"
  | "accountant-home"

export function Dashboard({ user: account, onLogout }: DashboardProps) {
  // A person can hold several roles: the menu shows all their screens, and each screen opens with the role that owns it.
  const roles = account.roles?.length ? account.roles : [account.role]
  const mainRole = primaryRole(roles) ?? account.role
  // A person without the Dashboard screen (the accountant, since 2026-11-14) opens on their first screen instead.
  const [initialModule] = useState<ModuleType>(() => {
    if (mainRole === "shipment") return "shipment"
    if (mainRole === "maintenance") return "maintenance-quick-invoice"
    if (mainRole === "admin") return "user-management"
    // the accountant opens on the assistant-first home screen (owner-approved mockup, 2026-12-11)
    if (mainRole === "accountant") return "accountant-home"
    const items = navItemsForRoles(roles)
    // approval screens hide themselves while nothing waits, so they are never the first screen
    const first = items.find((i) => !i.id.startsWith("approve-")) || items[0]
    return (items.some((i) => i.id === "dashboard") ? "dashboard" : first?.id || "dashboard") as ModuleType
  })
  // Back / forward between the screens opened in this session (owner request, 2026-11-22)
  const [history, setHistory] = useState<{ stack: ModuleType[]; index: number }>({ stack: [initialModule], index: 0 })
  const activeModule = history.stack[history.index]
  const setActiveModule = (next: ModuleType) =>
    setHistory((h) => (h.stack[h.index] === next ? h : { stack: [...h.stack.slice(0, h.index + 1), next], index: h.index + 1 }))
  const goBack = () => setHistory((h) => (h.index > 0 ? { ...h, index: h.index - 1 } : h))
  // Refresh (owner request, 2026-11-22): re-read the shared lists and reload the open screen
  const [refreshKey, setRefreshKey] = useState(0)
  const goForward = () => setHistory((h) => (h.index < h.stack.length - 1 ? { ...h, index: h.index + 1 } : h))
  const user: User = { ...account, role: effectiveRoleFor(activeModule, roles) }
  const [mobileSidebarOpen, setMobileSidebarOpen] = useState(false)
  const { refreshLists } = useAppContext()
  // Job orders: CEO and admin always; the maintenance role only while the switch is on.
  const jobsLive = useJobOrdersLive(roles)
  // the frame's look (lib/look.ts) and the menu's waiting counts, shared by the side menu and the glass top menu
  const [look, setLook] = useLook(account.id)
  const pendingCounts = usePendingCounts(roles)
  const top = roles.includes("ceo") || roles.includes("admin")
  const mayJobs = top || (jobsLive && roles.includes("maintenance"))
  // إذن صرف (A2b): CEO and admin always; the accountant only while the switch is on.
  const mayAdvances = top || (jobsLive && roles.includes("accountant"))
  const [jobTab, setJobTab] = useState<JobTab>("jobs")
  const [jobToday, setJobToday] = useState(false)
  // The "today only" filter belongs to the dashboard tile that set it: any other way of changing screen clears it.
  const keepToday = useRef(false)
  useEffect(() => {
    if (keepToday.current) keepToday.current = false
    else setJobToday(false)
  }, [activeModule])
  const openJobTab = (tab: JobTab, today = false) => {
    setJobTab(tab)
    setJobToday(today)
    keepToday.current = today
    setActiveModule("job-orders")
  }

  // Opening a screen re-reads the shared lists, so orders other people just made show up without F5.
  // The first render is skipped: the lists are already loading then.
  const firstModuleRef = useRef(true)
  useEffect(() => {
    if (firstModuleRef.current) {
      firstModuleRef.current = false
      return
    }
    refreshLists()
  }, [activeModule, refreshLists])

  useEffect(() => {
    const handleNavigate = (event: CustomEvent) => {
      setActiveModule(event.detail as ModuleType)
    }
    window.addEventListener("navigate-to-module", handleNavigate as EventListener)
    return () => {
      window.removeEventListener("navigate-to-module", handleNavigate as EventListener)
    }
  }, [])

  const renderModule = () => {
    if (mayJobs && activeModule === "maintenance-dashboard") return <MaintenanceDashboardModule onOpenTab={openJobTab} />
    if (mayAdvances && activeModule === "job-advances") return <AdvancesScreen roles={roles} />
    if (mayJobs && activeModule === "job-orders") return <JobOrdersModule key={`${jobTab}-${jobToday}`} roles={roles} initialTab={jobTab} todayOnly={jobToday} />
    if (user.role === "admin") {
      if (activeModule === "system-health") {
        return <SystemHealthModule />
      }
      if (activeModule === "metrics-validation") {
        return <MetricsValidationModule />
      }
      if (activeModule === "hr-management") {
        return <HRManagementModule userRole={user.role} ceo={roles.includes("ceo")} />
      }
      if (activeModule === "e-invoice-settings") {
        return <EInvoiceSettingsModule roles={roles} />
      }
      if (activeModule === "maintenance-workers") {
        return <MaintenanceWorkersModule />
      }
      return <UserManagementModule />
    }
    switch (activeModule) {
      case "accountant-home":
        // only the accountant's menu lists it; anyone else who reaches it falls back to their own first screen
        return roles.includes("accountant") ? <AccountantHome userName={account.name} onNavigate={(id) => setActiveModule(id as ModuleType)} onOpenMenu={() => setMobileSidebarOpen(true)} /> : <FinancialDashboard user={user} />
      case "analytics":
        // the CEO's Analytics is now part of the Dashboard (owner, 2027-01-02); an old "analytics" in the history opens it
        if (roles.includes("ceo")) return <CeoDashboardScreen onNavigate={(id) => setActiveModule(id as ModuleType)} />
        return <AnalyticsDashboard userRole={user.role} />
case "po-requests":
  return <PORequestModule userRole={user.role} />
  case "purchase-orders":
  return <PurchaseOrderModule userRole={user.role} />
      case "suppliers":
        return <SupplierModule userRole={user.role} />
      case "accounts-payable":
        return <AccountsPayableModule />
      case "accountant":
        return <AccountantModule />
      case "approve-sales-orders":
        return <ApproveSalesOrdersModule />
      case "payment-schedule":
        return <PaymentScheduleModule />
      case "customers":
        return <CustomerModule userRole={user.role} />
      case "sales-orders":
        // The accountant gets the order list only: no quotation tabs.
        if (user.role === "accountant") return <SalesOrderModule userRole={user.role} />
        // Sidebar shows this as a single "Sales Quotations" tab that groups Create
        // Quotations, Approve Quotations, and Sales Quotations (this list) into sub-tabs.
        return <SalesQuotationsHubModule userRole={user.role} />
      case "accounts-receivable":
        return <AccountsReceivableModule userRole={user.role} />
      case "maintenance-invoices":
        return <MaintenanceInvoicesModule />
      case "maintenance-quick-invoice":
        return <MaintenanceQuickInvoiceModule />
      case "maintenance-workers":
        return <MaintenanceWorkersModule />
      case "inventory":
        return <InventoryModule userRole={user.role} />
      case "inventory-audit":
        return <InventoryAuditModule userRole={user.role} />
      case "products":
        return <ProductModule />
      case "pricing-review":
        return <PricingReviewModule userRole={user.role} />
      case "costing-settings":
        return <InventoryCostingSettings />
      case "ai-assistant":
        return <AIAssistantModule userRole={user.role} />
      case "ceo-chat":
        return <CEOChatAssistant />
      case "reorder-suggestions":
        return <ReorderSuggestionsModule />
      case "lost-sales":
        return <LostSalesModule userRole={user.role} />
      case "metrics-validation":
        return <MetricsValidationModule />
      case "system-health":
        return <SystemHealthModule />
      case "hr-management":
        return <HRManagementModule userRole={user.role} ceo={roles.includes("ceo")} />
      case "user-management":
        // Admin and CEO only: the server refuses /api/users to anyone else.
        return user.role === "ceo" ? <UserManagementModule /> : <FinancialDashboard user={user} />
      case "delivery-permits":
        return <DeliveryPermitsModule userRole={user.role} />
      case "sales-quotations":
        if (user.role === "accountant") return <SalesOrderModule userRole={user.role} />
        return <SalesQuotationModule userRole={user.role} />
      case "approve-sales-quotations":
        return <ApproveSalesQuotationsModule userRole={user.role} />
      case "warehouse-delivery":
        return <WarehouseDeliveryModule />
      case "warehouse-transfers":
        return <WarehouseTransfersModule userRole={user.role} />
      case "courier-management":
        return <CourierManagementModule />
      case "operations-management":
        return <OperationsManagementModule />
      case "shipment":
      case "upcoming-orders":
      case "previous-orders":
        return <ShippingModule />
      case "balance":
        return <BalanceModule />
      case "finance-reports":
        return <FinanceReportsModule />
      case "e-invoice-settings":
        return <EInvoiceSettingsModule roles={roles} />
      case "goods-receipt":
        return <GoodsReceiptModule />
      case "goods-receipt-tracking":
        return <GoodsReceiptTrackingModule />
      case "dashboard":
      default:
        if (user.role === "shipment") {
          return <ShippingModule />
        }
        // the maintenance role has one screen and no dashboard
        if (user.role === "maintenance") return <MaintenanceQuickInvoiceModule />
        // the CEO's Dashboard and Analytics in one screen (owner, 2027-01-02); other roles keep their own dashboard
        if (roles.includes("ceo")) return <CeoDashboardScreen onNavigate={(id) => setActiveModule(id as ModuleType)} />
        return <FinancialDashboard user={user} />
    }
  }

  // the glass look's top menu, from the same role menu as the side menu
  const glassMenu = {
    modules: hideIdleApprovals(navItemsWithJobOrders(roles, jobsLive), pendingCounts),
    pendingCounts,
    activeModule,
    onModuleChange: (id: string) => setActiveModule(id as ModuleType),
  }

  return (
    <div className={isGlass(look) ? "flex h-screen" : "flex h-screen bg-background"}>
      <Sidebar
        activeModule={activeModule}
        onModuleChange={setActiveModule}
        userRole={mainRole}
        roles={roles}
        jobOrdersLive={jobsLive}
        onLogout={onLogout}
        mobileOpen={mobileSidebarOpen}
        onMobileClose={() => setMobileSidebarOpen(false)}
        pendingCounts={pendingCounts}
        look={look}
      />
      <div className="flex-1 flex flex-col overflow-hidden min-w-0">
        <Header
          user={user}
          onLogout={onLogout}
          onMenuClick={() => setMobileSidebarOpen(true)}
          activeModule={activeModule}
          onBack={history.index > 0 ? goBack : undefined}
          onForward={history.index < history.stack.length - 1 ? goForward : undefined}
          onRefresh={() => {
            refreshLists()
            setRefreshKey((k) => k + 1)
          }}
          look={look}
          onLookChange={setLook}
          sections={isGlass(look) ? <GlassSections {...glassMenu} /> : undefined}
        />
        {isGlass(look) && <GlassScreens {...glassMenu} />}
        <main
          className={cn(
            "flex-1 overflow-auto p-4 md:p-6 md:pb-6",
            // the glass phone bar floats a little higher, so leave a little more room under the last row
            isGlass(look) ? "pb-[calc(6rem+env(safe-area-inset-bottom))]" : "pb-[calc(4.5rem+env(safe-area-inset-bottom))]",
          )}
        >
          <div key={refreshKey} className="contents">{renderModule()}</div>
        </main>
      </div>
      <MobileTabs
        items={hideIdleApprovals(navItemsWithJobOrders(roles, jobsLive), {})}
        activeModule={activeModule}
        onNavigate={(id) => setActiveModule(id as ModuleType)}
        onOpenMenu={() => setMobileSidebarOpen(true)}
      />
    </div>
  )
}
