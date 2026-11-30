// Job orders A1, task 7: who may reach the routes (off switch, roles), the menu, the lookups and the dashboard counts.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { useDb } from "./route-harness"
import { FakeDb } from "./fake-db"
import { jobOrdersAccess } from "../job-orders/access"
import { ruleFor, allows } from "../auth/permissions"
import { ROLE_MODULES } from "../../components/layout/nav-config"
import { navItemsForRoles, navItemsWithJobOrders } from "../auth/role-nav"
import { groupFor } from "../nav-groups"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")

const dbWith = (live?: string) =>
  new FakeDb({
    company_settings: live === undefined ? [] : [{ setting_key: "job_orders_live", setting_value: live }],
    customers: [{ customer_id: 1, customer_name: "Acme" }, { customer_id: 2, customer_name: "Beta Co" }],
    customer_sites: [{ id: 1, customer_id: 1, name: "Factory", zone: "near" }],
    hr_employees: [
      { employee_id: 1, full_name: "Ali", employment_status: "active", salary: 9999, department_id: 1 },
      { employee_id: 2, full_name: "Omar", employment_status: "terminated", salary: 1, department_id: 1 },
      { employee_id: 3, full_name: "Mona", employment_status: "active", salary: 5, department_id: 5 },
      { employee_id: 4, full_name: "Hany", employment_status: "active", salary: 5, department_id: null },
      { employee_id: 5, full_name: "Sayed", employment_status: "active", salary: 5, department_id: 6 },
      { employee_id: 6, full_name: "Tarek", employment_status: "active", salary: 5, department_id: 4 },
    ],
    departments: [
      { department_id: 1, department_name: "operations " },
      { department_id: 4, department_name: "OPERATIONS" },
      { department_id: 5, department_name: "Accounting " },
      { department_id: 6, department_name: "الشحن" },
    ],
    job_orders: [
      { id: 1, created_at: "2026-11-01T08:00:00Z", job_number: "JOB-2026-0001", customer_id: 1, status: "assigned" },
      { id: 2, created_at: "2026-11-02T08:00:00Z", job_number: "JOB-2026-0002", customer_id: 1, status: "fixed" },
    ],
    job_order_assignments: [
      { id: 1, created_at: "2026-11-01T09:00:00Z", job_id: 1, employee_id: 1, visit_date: "2026-11-30", answer: "accepted" },
      { id: 2, created_at: "2026-11-01T09:00:00Z", job_id: 2, employee_id: 1, visit_date: "2026-11-30", answer: "accepted" },
    ],
    job_order_slip_drafts: [{ id: 1, link_id: 1, photo_path: "a.jpg", status: "to_check", read_data: {} }],
    job_order_events: [],
  }) as any

const reqWith = (roles?: string, url = "http://t/api/job-orders", init: RequestInit = {}) =>
  new Request(url, { ...init, headers: { "content-type": "application/json", ...(roles !== undefined ? { "x-mm-roles": roles } : {}) } })
const ctx = (id: string) => ({ params: Promise.resolve({ id }) })

test("jobOrdersAccess: not live, only ceo and admin get through (everyone else 404)", async () => {
  const db = dbWith()
  assert.equal(await jobOrdersAccess(db, ["ceo"]), 200)
  assert.equal(await jobOrdersAccess(db, ["admin"]), 200)
  assert.equal(await jobOrdersAccess(db, ["maintenance"]), 404)
  assert.equal(await jobOrdersAccess(db, ["accountant"]), 404)
  assert.equal(await jobOrdersAccess(db, []), 404)
  assert.equal(await jobOrdersAccess(dbWith("false"), ["maintenance"]), 404)
})

test("jobOrdersAccess: live, maintenance 200; accountant and sales-rep 403", async () => {
  const db = dbWith("true")
  assert.equal(await jobOrdersAccess(db, ["maintenance"]), 200)
  assert.equal(await jobOrdersAccess(db, ["ceo"]), 200)
  assert.equal(await jobOrdersAccess(db, ["accountant"]), 403)
  assert.equal(await jobOrdersAccess(db, ["sales-rep"]), 403)
  assert.equal(await jobOrdersAccess(db, ["accountant", "maintenance"]), 200, "any one allowed role is enough")
})

test("every job-orders route handler uses the gate (404 while off for maintenance, 200 for ceo)", async () => {
  const list = await import("../../app/api/job-orders/route")
  const one = await import("../../app/api/job-orders/[id]/route")
  const assign = await import("../../app/api/job-orders/[id]/assign/route")
  const answer = await import("../../app/api/job-orders/assignments/[id]/route")
  const slips = await import("../../app/api/job-orders/slips/route")
  const slip = await import("../../app/api/job-orders/slips/[id]/route")
  const photo = await import("../../app/api/job-orders/slips/[id]/photo/route")
  const attention = await import("../../app/api/job-orders/attention/route")
  const lookups = await import("../../app/api/job-orders/lookups/route")
  const summary = await import("../../app/api/job-orders/summary/route")
  const live = await import("../../app/api/job-orders/live/route")
  const close = await import("../../app/api/job-orders/[id]/close/route")
  const calls: [string, (r: Request) => Promise<Response>][] = [
    ["list GET", (r) => list.GET(r)],
    ["list POST", (r) => list.POST(r)],
    ["one GET", (r) => one.GET(r, ctx("1"))],
    ["one PATCH", (r) => one.PATCH(r, ctx("1"))],
    ["assign POST", (r) => assign.POST(r, ctx("1"))],
    ["answer PATCH", (r) => answer.PATCH(r, ctx("1"))],
    ["slips GET", (r) => slips.GET(r)],
    ["slip POST", (r) => slip.POST(r, ctx("1"))],
    ["slip DELETE", (r) => slip.DELETE(r, ctx("1"))],
    ["photo GET", (r) => photo.GET(r, ctx("1"))],
    ["attention GET", (r) => attention.GET(r)],
    ["lookups GET", (r) => lookups.GET(r)],
    ["summary GET", (r) => summary.GET(r)],
    ["live GET", (r) => live.GET(r)],
    ["close POST", (r) => close.POST(r, ctx("1"))],
  ]
  // the photo handler reads Blob storage, which the harness does not have: getting past the gate is what counts
  const status = async (fn: (r: Request) => Promise<Response>, roles: string) => {
    try {
      return (await fn(reqWith(roles))).status
    } catch {
      return 0
    }
  }
  useDb(dbWith())
  for (const [name, fn] of calls) {
    assert.equal(await status(fn, "maintenance"), 404, `${name}: maintenance while off`)
    assert.equal(await status(fn, "accountant"), 404, `${name}: accountant while off`)
    assert.notEqual(await status(fn, "ceo"), 404, `${name}: ceo while off`)
  }
  useDb(dbWith("true"))
  for (const [name, fn] of calls) {
    assert.notEqual(await status(fn, "maintenance"), 404, `${name}: maintenance live`)
    assert.equal(await status(fn, "accountant"), 403, `${name}: accountant live`)
    assert.equal(await status(fn, "sales-rep"), 403, `${name}: sales-rep live`)
  }
  assert.equal((await attention.GET(reqWith("maintenance"))).status, 200)
})

test("live route: says live true/false, 404 for maintenance while off", async () => {
  const live = await import("../../app/api/job-orders/live/route")
  useDb(dbWith())
  const off = await live.GET(reqWith("ceo"))
  assert.deepEqual(await off.json(), { live: false })
  useDb(dbWith("true"))
  assert.deepEqual(await (await live.GET(reqWith("maintenance"))).json(), { live: true })
})

test("lookups: customers by search, sites of a customer, employees with names only (no pay)", async () => {
  useDb(dbWith("true"))
  const { GET } = await import("../../app/api/job-orders/lookups/route")
  const c = await (await GET(reqWith("maintenance", "http://t/api/job-orders/lookups?kind=customers&q=acm"))).json()
  assert.deepEqual(c.customers, [{ id: 1, name: "Acme" }])
  const s = await (await GET(reqWith("maintenance", "http://t/api/job-orders/lookups?kind=sites&customerId=1"))).json()
  assert.deepEqual(s.sites.map((x: any) => x.id), [1])
  const e = await (await GET(reqWith("maintenance", "http://t/api/job-orders/lookups?kind=employees"))).json()
  // only operations and shipping people (any spelling/case), never accounting or people with no department
  assert.deepEqual(e.employees, [{ id: 1, name: "Ali" }, { id: 5, name: "Sayed" }, { id: 6, name: "Tarek" }])
  assert.equal(JSON.stringify(e).includes("salary"), false)
  assert.equal((await GET(reqWith("maintenance", "http://t/api/job-orders/lookups?kind=nope"))).status, 400)
})

test("summary: exact counts for a seeded day (Cairo date 2026-11-30)", async () => {
  const { jobSummary } = await import("../job-orders/summary")
  const db = new FakeDb({
    job_orders: [
      { id: 1, created_at: "2026-11-29T08:00:00Z", status: "assigned" }, // booked today: counts
      { id: 2, created_at: "2026-11-29T08:00:00Z", status: "fixed" }, // booked today but finished: no
      { id: 3, created_at: "2026-11-30T08:00:00Z", status: "open" }, // nobody assigned for 2 hours: late
      { id: 4, created_at: "2026-11-29T08:00:00Z", status: "assigned" }, // its only worker declined: late
    ],
    job_order_assignments: [
      { id: 1, created_at: "2026-11-29T09:00:00Z", job_id: 1, employee_id: 1, visit_date: "2026-11-30", answer: "accepted" },
      { id: 2, created_at: "2026-11-29T09:00:00Z", job_id: 2, employee_id: 1, visit_date: "2026-11-30", answer: "accepted" },
      { id: 3, created_at: "2026-11-29T09:00:00Z", job_id: 4, employee_id: 2, visit_date: "2026-12-01", answer: "declined" },
    ],
    job_order_slip_drafts: [
      { id: 1, status: "to_check" },
      { id: 2, status: "confirmed" },
    ],
  }) as any
  assert.deepEqual(await jobSummary(db, new Date("2026-11-30T10:00:00Z")), { todayOpen: 1, slipsToCheck: 1, late: 2 })
})

test("list ?today=1 returns only the unfinished jobs booked for today", async () => {
  const { todayOpenJobIds } = await import("../job-orders/summary")
  const db = dbWith("true")
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date())
  db.tables.job_order_assignments[0].visit_date = today
  db.tables.job_order_assignments[1].visit_date = today
  assert.deepEqual(await todayOpenJobIds(db, new Date()), [1])
  useDb(db)
  const list = await import("../../app/api/job-orders/route")
  const res = await list.GET(reqWith("maintenance", "http://t/api/job-orders?today=1"))
  assert.deepEqual((await res.json()).jobs.map((j: any) => j.id), [1])
  assert.match(read("components/modules/maintenance-dashboard-module.tsx"), /onOpenTab\("jobs", true\)/)
})

test("lookups: an ids lookup returns every id asked for; only the search is capped", async () => {
  const customers = Array.from({ length: 25 }, (_, i) => ({ customer_id: i + 1, customer_name: `C${String(i + 1).padStart(2, "0")}` }))
  useDb(new FakeDb({ company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }], customers }) as any)
  const { GET } = await import("../../app/api/job-orders/lookups/route")
  const ids = customers.map((c) => c.customer_id).join(",")
  const byIds = await (await GET(reqWith("maintenance", `http://t/api/job-orders/lookups?kind=customers&ids=${ids}`))).json()
  assert.equal(byIds.customers.length, 25)
  const search = await (await GET(reqWith("maintenance", "http://t/api/job-orders/lookups?kind=customers&q=C"))).json()
  assert.equal(search.customers.length, 20)
})

test("the permission rule lets maintenance reach the job-orders helper routes", () => {
  for (const p of ["/api/job-orders/lookups", "/api/job-orders/live", "/api/job-orders/summary", "/api/job-orders/attention"]) {
    const rule = ruleFor(p)!
    assert.ok(allows(rule, "GET", ["maintenance"]), p)
    assert.equal(allows(rule, "GET", ["accountant"]), false, p)
  }
})

test("a maintenance-only user still reaches the quick invoice (static list unchanged)", () => {
  assert.deepEqual(ROLE_MODULES.maintenance.map((i) => i.id), ["maintenance-quick-invoice"])
  assert.deepEqual(navItemsForRoles(["maintenance"]).map((i) => i.id), ["maintenance-quick-invoice"])
})

test("menu: job-orders and the dashboard for ceo and admin always; for maintenance only when live", () => {
  const ids = (roles: any[], live: boolean) => navItemsWithJobOrders(roles, live).map((i) => i.id)
  for (const live of [false, true]) {
    assert.ok(ids(["ceo"], live).includes("job-orders"))
    assert.ok(ids(["ceo"], live).includes("maintenance-dashboard"))
    assert.ok(ids(["admin"], live).includes("job-orders"))
    assert.ok(ids(["admin"], live).includes("maintenance-dashboard"))
  }
  assert.deepEqual(ids(["maintenance"], false), ["maintenance-quick-invoice"])
  assert.deepEqual(ids(["maintenance"], true), ["maintenance-dashboard", "job-orders", "maintenance-quick-invoice"])
  // not customers, not inventory, not the workers screen
  assert.deepEqual(ids(["maintenance"], true).filter((i) => ["customers", "inventory", "maintenance-workers"].includes(i)), [])
  // accountant and others do not see it, live or not
  for (const live of [false, true]) {
    for (const r of ["accountant", "sales-rep", "warehouse-rep", "po-rep", "shipment"]) {
      assert.equal(ids([r], live).includes("job-orders"), false, r)
      assert.equal(ids([r], live).includes("maintenance-dashboard"), false, r)
    }
  }
  // no duplicates for a person with several roles
  const both = ids(["ceo", "maintenance"], true)
  assert.equal(new Set(both).size, both.length)
  // the icon
  assert.equal(navItemsWithJobOrders(["ceo"], false).find((i) => i.id === "job-orders")!.label, "module.job-orders")
  assert.equal(navItemsWithJobOrders(["ceo"], false).find((i) => i.id === "maintenance-dashboard")!.label, "module.maintenance-dashboard")
})

test("menu: ids are grouped and the screens are wired into the dashboard", () => {
  assert.equal(groupFor("job-orders"), "operations")
  assert.equal(groupFor("maintenance-dashboard"), "operations")
  const dash = read("components/dashboard/dashboard.tsx")
  assert.match(dash, /\| "job-orders"/)
  assert.match(dash, /\| "maintenance-dashboard"/)
  assert.match(dash, /activeModule === "job-orders"/)
  assert.match(dash, /activeModule === "maintenance-dashboard"/)
  const scan = read("lib/__tests__/a11y-scan.ts")
  assert.match(scan, /job-orders/)
  assert.match(scan, /maintenance-dashboard/)
})

test("every new t() key exists in English and Arabic", () => {
  const i18n = read("lib/i18n-context.tsx")
  const arAt = i18n.indexOf("\n  ar: {")
  const en = i18n.slice(0, arAt)
  const ar = i18n.slice(arAt)
  const files = [
    "components/modules/job-orders-module.tsx",
    "components/modules/maintenance-dashboard-module.tsx",
    ...fs.readdirSync(path.join(REPO, "components/job-orders")).map((f) => `components/job-orders/${f}`),
  ]
  const keys = new Set<string>(["module.job-orders", "module.maintenance-dashboard"])
  for (const f of files) for (const m of read(f).matchAll(/\bt\("([^"]+)"\)|"(jobs\.[a-z_.]+)"/g)) keys.add(m[1] ?? m[2])
  assert.ok(keys.size > 20)
  for (const k of keys) {
    assert.ok(en.includes(`"${k}":`), `EN ${k}`)
    assert.ok(ar.includes(`"${k}":`), `AR ${k}`)
  }
})

test("the slip check screen (client) does not pull in the server-side slip reader", async () => {
  const src = read("components/job-orders/slip-check.tsx")
  assert.doesNotMatch(src, /from "[^"]*slip-read"/)
  assert.match(src, /from "@\/lib\/job-orders\/unsure"/)
  const unsure = read("lib/job-orders/unsure.ts")
  assert.doesNotMatch(unsure, /^import /m, "dependency-free")
  assert.match(read("lib/job-orders/slip-read.ts"), /from "\.\/unsure"/)
  const { unsureFields } = await import("../job-orders/unsure")
  assert.deepEqual(unsureFields(["arrived"]), ["arrived_at"])
  // no client file under components/ imports slip-read, photo-reader or the photo storage
  for (const f of fs.readdirSync(path.join(REPO, "components/job-orders"))) {
    assert.doesNotMatch(read(`components/job-orders/${f}`), /slip-read|photo-reader|maintenance-photos/, f)
  }
})

test("the 'today only' filter is cleared on every other way of changing screen and can be cleared by hand", () => {
  const dash = read("components/dashboard/dashboard.tsx")
  assert.match(dash, /useEffect\(\(\) => \{[^}]*keepToday[^}]*setJobToday\(false\)[^}]*\}, \[activeModule\]\)/)
  assert.match(dash, /keepToday\.current = today/)
  const mod = read("components/modules/job-orders-module.tsx")
  assert.match(mod, /onClearToday/)
  assert.match(mod, /t\("jobs\.today-chip"\)/)
  assert.match(mod, /t\("jobs\.today-clear"\)/)
})

const withAuthMode = async (mode: string | undefined, fn: () => Promise<void>) => {
  const was = process.env.AUTH_MODE
  if (mode === undefined) delete process.env.AUTH_MODE
  else process.env.AUTH_MODE = mode
  try {
    await fn()
  } finally {
    if (was === undefined) delete process.env.AUTH_MODE
    else process.env.AUTH_MODE = was
  }
}

test("final fix 8: no roles at all passes only while logins are off; CEO/admin unchanged", async () => {
  await withAuthMode("on", async () => {
    assert.equal(await jobOrdersAccess(dbWith("true"), []), 403, "live, logins on, no roles")
    assert.equal(await jobOrdersAccess(dbWith(), []), 404, "dark, logins on, no roles")
    assert.equal(await jobOrdersAccess(dbWith("true"), ["maintenance"]), 200)
    assert.equal(await jobOrdersAccess(dbWith(), ["ceo"]), 200)
    assert.equal(await jobOrdersAccess(dbWith(), ["admin"]), 200)
  })
  await withAuthMode("test", async () => {
    assert.equal(await jobOrdersAccess(dbWith("true"), []), 403, "live, logins in test mode, no roles")
  })
  await withAuthMode(undefined, async () => {
    assert.equal(await jobOrdersAccess(dbWith("true"), []), 200, "live, logins off")
    assert.equal(await jobOrdersAccess(dbWith(), []), 404, "dark, logins off")
  })
})

const missingJobs = (live?: string) => {
  const db = dbWith(live)
  db.failOn["job_orders:select"] = 'relation "public.job_orders" does not exist'
  db.failCode["job_orders:select"] = "42P01"
  return db
}

test("final fix 2: isJobOrdersLive is false while the job_orders table is missing", async () => {
  const { isJobOrdersLive } = await import("../job-orders/access")
  assert.equal(await isJobOrdersLive(dbWith("true")), true)
  assert.equal(await isJobOrdersLive(missingJobs("true")), false)
  const pgrst = dbWith("true")
  pgrst.failOn["job_orders:select"] = "Could not find the table 'public.job_orders' in the schema cache"
  pgrst.failCode["job_orders:select"] = "PGRST205"
  assert.equal(await isJobOrdersLive(pgrst), false)
  // while the switch is off the table is not probed (one query on the dark path)
  const dark = missingJobs()
  assert.equal(await isJobOrdersLive(dark), false)
  assert.equal(dark.calls["job_orders:select"] || 0, 0)
  const live = await import("../../app/api/job-orders/live/route")
  useDb(missingJobs("true"))
  assert.deepEqual(await (await live.GET(reqWith("ceo"))).json(), { live: false })
})

test("final fix 2: the switch cannot be turned on through /api/settings while job_orders is missing", async () => {
  const settings = await import("../../app/api/settings/route")
  const put = (body: unknown) => settings.PUT(new Request("http://t/api/settings", { method: "PUT", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }))
  const db = missingJobs()
  useDb(db)
  const on = await put({ key: "job_orders_live", value: "true" })
  assert.equal(on.status, 409)
  const body = await on.json()
  assert.match(body.error, /job orders tables/i)
  assert.ok(/[؀-ۿ]/.test(body.errorAr), "Arabic message")
  assert.equal(db.tables.company_settings.length, 0, "nothing was written")
  // turning it off always works, and other keys are not probed
  assert.equal((await put({ key: "job_orders_live", value: "false" })).status, 200)
  assert.equal((await put({ key: "job_repeat_days", value: "45" })).status, 200)
  assert.equal(db.calls["job_orders:select"], 1)
  // any other probe error also refuses (never switch on blind)
  const broken = dbWith()
  broken.failOn["job_orders:select"] = "timeout"
  useDb(broken)
  assert.equal((await put({ key: "job_orders_live", value: "true" })).status, 500)
  assert.equal(broken.tables.company_settings.length, 0)
  // tables present: it turns on
  const ok = dbWith()
  useDb(ok)
  assert.equal((await put({ key: "job_orders_live", value: "true" })).status, 200)
  assert.equal(ok.tables.company_settings.find((r: any) => r.setting_key === "job_orders_live")?.setting_value, "true")
  // the switch shows the server's message in the person's language
  const sw = read("components/job-orders/live-switch.tsx")
  assert.match(sw, /errorText\(r\.data, language/)
})

test("final fix 3: the attention and summary routes answer 500 when a query fails", async () => {
  const attention = await import("../../app/api/job-orders/attention/route")
  const summary = await import("../../app/api/job-orders/summary/route")
  for (const key of ["job_order_slip_drafts:select", "job_order_assignments:select"]) {
    const db = dbWith("true")
    db.failOn[key] = "boom"
    useDb(db)
    const silenced = console.error
    console.error = () => {}
    try {
      assert.equal((await attention.GET(reqWith("ceo"))).status, 500, `attention ${key}`)
      assert.equal((await summary.GET(reqWith("ceo"))).status, 500, `summary ${key}`)
    } finally {
      console.error = silenced
    }
  }
})

test("final fix 4: deleting a customer that has job orders answers 409; everything else unchanged", async () => {
  const customers = await import("../../app/api/customers/route")
  const del = (id: string) => customers.DELETE(new Request(`http://t/api/customers?id=${id}`, { method: "DELETE" }))
  const silenced = console.error
  console.error = () => {}
  try {
    for (const table of ["job_orders", "customer_sites"]) {
      const db = dbWith()
      db.failOn["customers:delete"] = `update or delete on table "customers" violates foreign key constraint "${table}_customer_id_fkey" on table "${table}"`
      db.failCode["customers:delete"] = "23503"
      useDb(db)
      const r = await del("1")
      assert.equal(r.status, 409, table)
      const b = await r.json()
      assert.match(b.error, /job orders/i)
      assert.ok(/[؀-ۿ]/.test(b.errorAr))
    }
    // a different foreign key (e.g. sales orders) keeps the old 500 answer
    const other = dbWith()
    other.failOn["customers:delete"] = 'update or delete on table "customers" violates foreign key constraint "sales_orders_customer_id_fkey" on table "sales_orders"'
    other.failCode["customers:delete"] = "23503"
    useDb(other)
    const r500 = await del("1")
    assert.equal(r500.status, 500)
    assert.deepEqual(await r500.json(), { error: "Failed to delete customers" })
    const plain = dbWith()
    plain.failOn["customers:delete"] = "boom"
    useDb(plain)
    assert.deepEqual(await (await del("1")).json(), { error: "Failed to delete customers" })
    // success and bad ids unchanged
    const ok = dbWith()
    useDb(ok)
    const r200 = await del("2")
    assert.equal(r200.status, 200)
    assert.deepEqual(await r200.json(), { success: true })
    assert.deepEqual(ok.tables.customers.map((c: any) => c.customer_id), [1])
    assert.equal((await del("x")).status, 400)
  } finally {
    console.error = silenced
  }
})
