// Sidebar groups and the phone tab model (spec §5): role item sets unchanged versus main, every id grouped,
// every label translated in both languages.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { GROUP_ORDER, MODULE_GROUP, groupItems, pageFor, buildMobileTabs } from "../nav-groups"
import { ROLE_MODULES, ROLE_DISPLAY_NAMES } from "../../components/layout/nav-config"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const I18N = fs.readFileSync(path.join(REPO, "lib/i18n-context.tsx"), "utf8")
const AR_AT = I18N.indexOf("\n  ar: {")
const EN = I18N.slice(0, AR_AT)
const AR = I18N.slice(AR_AT)

const MAIN_IDS: Record<string, string[]> = { // verbatim from origin/main components/layout/sidebar.tsx
  // e-invoice-settings added for admin, CEO and accountant (e-invoice step 1, 2026-11-15).
  // maintenance-workers (upload links; booklets hidden 2026-12-01, moved beside user management) for admin and CEO; maintenance-quick-invoice taken off the
  // CEO sidebar (owner request 2026-11-19, v0 34712a4).
  admin: ["user-management","hr-management","metrics-validation","system-health","e-invoice-settings","maintenance-workers"],
  // ceo: maintenance quick invoice added (owner request 2026-11-18); operations-management added (owner request 2026-10-31); every working screen and User Management added
  // (owner, 2026-11-01: the CEO sees everything and may edit and approve everything).
  // analytics taken off the CEO list: Dashboard and Analytics are one screen for the CEO (owner, 2027-01-02).
  ceo: ["dashboard","ceo-chat","hr-management","suppliers","products","po-requests","purchase-orders","pricing-review","costing-settings","inventory","inventory-audit","goods-receipt-tracking","goods-receipt","warehouse-transfers","reorder-suggestions","lost-sales","accounts-payable","customers","sales-orders","approve-sales-orders","delivery-permits","warehouse-delivery","shipment","operations-management","accounts-receivable","balance","finance-reports","e-invoice-settings","user-management","maintenance-workers","metrics-validation","system-health"],
  // accountant: quotations swapped for the view-only order list (owner request); since 2026-11-14 no dashboard,
  // analytics, payment schedule, pricing review, costing settings, maintenance invoices or balance (owner request).
  // accountant-home: the accountant's home screen, first (accountant home, 2026-12-11). goods-receipt (owner 2026-12-30).
  // every inventory tab, with its actions (owner 2027-01-02).
  accountant: ["accountant-home","approve-sales-orders","sales-orders","purchase-orders","inventory","inventory-audit","goods-receipt-tracking","goods-receipt","warehouse-transfers","reorder-suggestions","accounts-payable","accounts-receivable","customers","suppliers","delivery-permits","finance-reports","e-invoice-settings"],
  "sales-rep": ["dashboard","analytics","customers","sales-orders","delivery-permits","inventory","lost-sales","accounts-receivable","operations-management"],
  "warehouse-rep": ["dashboard","inventory","inventory-audit","warehouse-transfers","warehouse-delivery","delivery-permits","goods-receipt","goods-receipt-tracking"],
  "po-rep": ["dashboard","analytics","suppliers","products","po-requests","purchase-orders","goods-receipt-tracking","inventory","reorder-suggestions","lost-sales"],
  // shipment: courier manager retired, operations moved to sales + CEO (owner request 2026-10-31).
  shipment: ["shipment","delivery-permits"],
  // maintenance: new role with one screen, the quick maintenance invoice (owner-approved 2026-11-17).
  maintenance: ["maintenance-quick-invoice"],
}

test("each role's item set is unchanged versus main", () => {
  assert.equal(AR_AT > 0, true)
  assert.deepEqual(Object.fromEntries(Object.entries(ROLE_MODULES).map(([r, l]) => [r, l.map((i) => i.id)])), MAIN_IDS)
})

test("every module id in every role list has a group", () => {
  for (const list of Object.values(ROLE_MODULES)) for (const i of list) assert.ok(i.id in MODULE_GROUP, i.id)
})

test("every label is an i18n key", () => {
  for (const list of Object.values(ROLE_MODULES)) for (const i of list) assert.match(i.label, /^module\./, i.id)
  assert.equal(ROLE_MODULES.accountant.find((i) => i.id === "finance-reports")!.label, "module.finance-reports")
})

test("groupItems: fixed order, role order inside, empty groups hidden", () => {
  const g = groupItems(ROLE_MODULES.accountant)
  assert.deepEqual(g.map((x) => x.group), ["overview", "sales", "purchasing", "inventory", "finance"])
  assert.deepEqual(g[3].items.map((i) => i.id), ["inventory", "inventory-audit", "goods-receipt-tracking", "goods-receipt", "warehouse-transfers", "reorder-suggestions"])
  assert.deepEqual(g[0].items.map((i) => i.id), ["accountant-home"])
  assert.deepEqual(g[1].items.map((i) => i.id), ["approve-sales-orders", "sales-orders", "customers", "delivery-permits"])
})

test("pageFor", () => {
  assert.deepEqual(pageFor("sales-orders", ROLE_MODULES.ceo), { labelKey: "module.sales-orders", group: "sales" })
  assert.deepEqual(pageFor("approve-sales-quotations", ROLE_MODULES.ceo), { labelKey: "module.approve-sales-quotations", group: "sales" })
  assert.deepEqual(pageFor("user-management", ROLE_MODULES.admin), { labelKey: "module.user-management", group: "admin" })
  assert.deepEqual(pageFor("shipment", ROLE_MODULES.shipment), { labelKey: "module.shipping", group: "operations" })
})

test("mobile tabs", () => {
  const shape = (r: keyof typeof ROLE_MODULES) => buildMobileTabs(ROLE_MODULES[r]).map((t) =>
    t.kind === "home" ? `home:${t.moduleId}` : t.kind === "group" ? `${t.group}:${t.items.length}` : "menu")
  assert.deepEqual(shape("ceo"), ["home:dashboard", "sales:5", "purchasing:6", "inventory:6", "menu"])
  assert.deepEqual(shape("admin"), ["home:user-management", "finance:1", "admin:5", "menu"])
  assert.deepEqual(shape("shipment"), ["home:shipment", "sales:1", "operations:1", "menu"])
  assert.deepEqual(buildMobileTabs([]).map((t) => t.kind), ["menu"])
})

test("frame keys exist in EN and AR", () => {
  const keys = [...GROUP_ORDER.map((g) => `group.${g}`), "nav.home", "nav.menu", "nav.account",
    ...new Set(Object.values(ROLE_MODULES).flat().map((i) => i.label)), ...Object.values(ROLE_DISPLAY_NAMES),
    "module.approve-sales-quotations", "module.ai-assistant", "module.upcoming-orders", "module.previous-orders", "module.accountant"]
  for (const k of keys) {
    assert.ok(EN.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR.includes(`"${k}":`), `AR ${k}`)
  }
})

test("the accountant has no quotation item and keeps the order lists", () => {
  const ids = ROLE_MODULES.accountant.map((i) => i.id)
  assert.ok(!ids.includes("sales-quotations"))
  assert.ok(ids.includes("sales-orders"))
  assert.ok(ids.includes("purchase-orders"))
})

import { allows, ruleFor } from "../auth/permissions"

test("the accountant sees every inventory tab and may act there (owner 2027-01-02); other roles are unchanged", () => {
  const inventoryTabs = Object.entries(MODULE_GROUP).filter(([, g]) => g === "inventory").map(([id]) => id)
  const mine = ROLE_MODULES.accountant.map((m: any) => m.id)
  for (const id of inventoryTabs) assert.ok(mine.includes(id), `accountant menu has ${id}`)
  const can = (path: string, method: string, role: string) => allows(ruleFor(path)!, method, [role] as any)
  for (const path of ["/api/inventory", "/api/inventory/restock-returned", "/api/inventory/audit", "/api/warehouse-transfers/complete", "/api/inventory/reorder-suggestions", "/api/warehouses", "/api/goods-receipts"]) {
    assert.equal(can(path, "GET", "accountant"), true, `read ${path}`)
    assert.equal(can(path, "POST", "accountant"), true, `act on ${path}`)
  }
  // unchanged for the others
  assert.equal(can("/api/inventory", "POST", "sales-rep"), false)
  assert.equal(can("/api/inventory/audit", "POST", "po-rep"), false)
  assert.equal(can("/api/warehouse-transfers", "GET", "sales-rep"), false)
  assert.equal(can("/api/inventory/reorder-suggestions", "POST", "warehouse-rep"), false)
  assert.equal(can("/api/inventory", "POST", "warehouse-rep"), true)
})
