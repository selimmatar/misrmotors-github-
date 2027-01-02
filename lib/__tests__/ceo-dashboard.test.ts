// CEO Dashboard (owner, 2027-01-02: Dashboard and Analytics in one screen). The chart maths, the CEO's menu and the
// wording in both languages. Invented numbers only.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { barSlots, bucketLabel, chainSteps, change, knownMargin, niceMax, share, shortMoney, sparkPath, stackSegments, ticks, wholeMoney } from "../../components/dashboard/ceo-dashboard-view"
import { ROLE_MODULES } from "../../components/layout/nav-config"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")

test("axis tops are round and never below the biggest value", () => {
  assert.equal(niceMax(0), 1)
  assert.equal(niceMax(412500), 500000)
  assert.equal(niceMax(210000), 250000)
  assert.equal(niceMax(1226000), 2000000)
  assert.equal(niceMax(100), 100)
  assert.deepEqual(ticks(500000, 4), [0, 125000, 250000, 375000, 500000])
})

test("money reads short on axes and whole on tiles", () => {
  assert.equal(shortMoney(950), "950")
  assert.equal(shortMoney(12500), "12.5K")
  assert.equal(shortMoney(412500), "412.5K")
  assert.equal(shortMoney(1200000), "1.2M")
  assert.equal(shortMoney(-62500), "-62.5K")
  assert.equal(wholeMoney(1226000.4), "1,226,000")
})

test("change and share: nothing to compare with gives no %, never a divide by zero", () => {
  assert.equal(change(1226000, 310000), 295.5)
  assert.equal(change(50, 100), -50)
  assert.equal(change(100, 0), null)
  assert.equal(change(100, null), null)
  assert.equal(share(258500, 1226000), 21.1)
  assert.equal(share(5, 0), 0)
})

test("the margin counts only sales whose cost is known", () => {
  // 1,226,000 sold, 306,500 of it with no cost yet, 258,500 profit on the rest
  assert.equal(knownMargin(258500, 1226000, 306500), 28.1)
  assert.equal(knownMargin(0, 100, 100), 0)
  assert.equal(knownMargin(0, 0, 0), 0)
})

test("one or two weeks still draw normal bars, not one wide block", () => {
  const [[one]] = barSlots(1, 596)
  assert.equal(one.width, 56)
  assert.equal(one.x + one.width / 2, 298, "centred in its week")
  const [pair] = barSlots(2, 596, 2, 0.7)
  assert.ok(pair.every((b) => b.width <= 56))
})

test("stacked bars: cost, then profit on top, with a 2px gap; an empty week draws nothing", () => {
  const [week] = stackSegments([[300], [100], [0]], 400, 200)
  assert.equal(week[0].y + week[0].height, 200, "cost sits on the baseline")
  assert.equal(week[0].height, 148) // 150 minus the gap
  assert.equal(week[1].y + week[1].height + 2, week[0].y, "profit ends 2px above cost")
  assert.equal(week[1].y, 2)
  assert.equal(week[2].height, 0)
  const [empty] = stackSegments([[0], [0]], 400, 200)
  assert.ok(empty.every((s) => s.height === 0))
  assert.ok(stackSegments([[-50]], 400, 200)[0][0].height === 0, "a loss never draws below the baseline")
})

test("bar slots sit inside their week and side-by-side bars do not overlap", () => {
  const slots = barSlots(4, 400, 2, 0.7)
  assert.equal(slots.length, 4)
  for (const [i, pair] of slots.entries()) {
    assert.ok(pair[0].x >= i * 100 && pair[1].x + pair[1].width <= (i + 1) * 100 + 0.001)
    assert.ok(pair[0].x + pair[0].width < pair[1].x)
    assert.equal(pair[0].center, i * 100 + 50)
  }
  assert.deepEqual(barSlots(0, 400), [])
})

test("the tile line goes through every value and stays inside its box", () => {
  const d = sparkPath([0, 10, 5], 100, 24)
  assert.equal(d, "M0 24 L50 0 L100 12")
  assert.equal(sparkPath([], 100, 24), "")
})

test("quotation → cash: each step against the quotations and the step before", () => {
  const steps = chainSteps({ quotations: 40, won: 10, delivered: 5, invoiced: 6, paid: 2 })
  assert.deepEqual(steps.map((s) => s.count), [40, 10, 5, 6, 2])
  assert.equal(steps[1].ofFirst, 25)
  assert.equal(steps[2].ofBefore, 50)
  assert.equal(chainSteps({ quotations: 0, won: 0, delivered: 0, invoiced: 0, paid: 0 })[1].ofFirst, 0)
})

test("week and month labels in both languages, with Western digits", () => {
  assert.equal(bucketLabel({ from: "2026-12-05", kind: "week" }, "en"), "5 Dec")
  assert.equal(bucketLabel({ from: "2026-12-01", kind: "month" }, "en"), "Dec")
  const ar = bucketLabel({ from: "2026-12-05", kind: "week" }, "ar")
  assert.match(ar, /^5 /)
  assert.doesNotMatch(ar, /[٠-٩]/)
})

test("the CEO has one Dashboard (no separate Analytics); other roles keep theirs", () => {
  const ceo = ROLE_MODULES.ceo.map((m) => m.id)
  assert.ok(ceo.includes("dashboard"))
  assert.ok(!ceo.includes("analytics"))
  assert.ok(ROLE_MODULES["sales-rep"].some((m) => m.id === "analytics"))
  const dash = read("components/dashboard/dashboard.tsx")
  assert.equal((dash.match(/if \(roles\.includes\("ceo"\)\) return <CeoDashboardScreen/g) || []).length, 2, "Dashboard and an old Analytics link, for anyone holding the CEO role")
  assert.match(dash, /return <FinancialDashboard user=\{user\} \/>/)
})

const CEO_FILES = ["ceo-dashboard.tsx", "ceo-charts.tsx", "ceo-sections.tsx", "ceo-parts.tsx"].map((f) => `components/dashboard/${f}`)

test("every screen the Dashboard opens is a real screen", () => {
  const types = read("components/dashboard/dashboard.tsx")
  const union = types.slice(types.indexOf("type ModuleType ="), types.indexOf("\n\n", types.indexOf("type ModuleType =")))
  const ids = new Set(CEO_FILES.map(read).flatMap((src) => [...src.matchAll(/(?:go: |go=|onNavigate\()"([a-z-]+)"/g)].map((m) => m[1])))
  assert.ok(ids.size >= 8, `found ${ids.size}`)
  const unknown = [...ids].filter((id) => !union.includes(`"${id}"`))
  assert.deepEqual(unknown, [])
})

test("every dash.* wording exists in English and Arabic", () => {
  const i18n = read("lib/i18n-context.tsx")
  const at = i18n.indexOf("\n  ar: {")
  const en = i18n.slice(0, at)
  const ar = i18n.slice(at)
  const src = CEO_FILES.map(read).join("\n")
  const keys = new Set([...src.matchAll(/t\("(dash\.[a-z0-9.-]+)"\)/g)].map((m) => m[1]))
  for (const k of ["overview", "sales", "stock", "suppliers", "smart"]) keys.add(`dash.section.${k}`)
  for (const k of ["demand", "pricing", "churn"]) keys.add(`dash.ai.${k}`), keys.add(`dash.ai.${k}-note`)
  for (const p of ["this-month", "last-month", "3-months", "12-months"]) keys.add(`dash.period.${p}`)
  for (const k of ["notDue", "late30", "late60", "lateMore"]) keys.add(`dash.aging.${k}`)
  for (const k of ["quotations", "won", "delivered", "invoiced", "paid"]) keys.add(`dash.chain.${k}`)
  for (const k of ["approvals", "waiting-supplier", "ready", "out", "not-invoiced"]) keys.add(`dash.progress.${k}`)
  const missing = [...keys].filter((k) => !en.includes(`"${k}":`) || !ar.includes(`"${k}":`))
  assert.deepEqual(missing, [])
})

test("running totals and the smooth line: it never overshoots, so a running total never dips", async () => {
  const { cumulative, monotonePath } = await import("../../components/dashboard/ceo-dashboard-view")
  assert.deepEqual(cumulative([0, 5, 0, 3]), [0, 5, 5, 8])
  const pts: [number, number][] = [[0, 100], [10, 100], [20, 40], [30, 40], [40, 0]] // screen y: down = more
  const d = monotonePath(pts)
  assert.match(d, /^M0 100 C/)
  // every control point stays between its segment's two ends
  const nums = d.replace(/[MC]/g, " ").trim().split(/\s+/).map(Number)
  for (let i = 0; i < pts.length - 1; i++) {
    const [, y0] = pts[i]
    const [, y1] = pts[i + 1]
    const cps = nums.slice(2 + i * 6, 2 + i * 6 + 4)
    for (const y of [cps[1], cps[3]]) assert.ok(y <= Math.max(y0, y1) + 0.01 && y >= Math.min(y0, y1) - 0.01, `segment ${i}: ${y}`)
  }
  assert.equal(monotonePath([]), "")
})

test("ring arcs: parts share the circle in order, with a gap, and empty parts draw nothing", async () => {
  const { ringArcs } = await import("../../components/dashboard/ceo-dashboard-view")
  const c = 2 * Math.PI * 50
  const arcs = ringArcs([3, 1, 0], 50, 4)
  assert.equal(arcs[0].share, 75)
  assert.ok(Math.abs(Number(arcs[0].dash.split(" ")[0]) - (c * 0.75 - 4)) < 0.05)
  assert.ok(Math.abs(arcs[1].offset + (c * 0.75 + 2)) < 0.05, "the second part starts after the first")
  assert.equal(Number(arcs[2].dash.split(" ")[0]), 0)
  const one = ringArcs([5], 50, 4)
  assert.ok(Math.abs(Number(one[0].dash.split(" ")[0]) - c) < 0.05, "a single part is the full ring, no gap")
  assert.ok(ringArcs([0, 0], 50).every((a) => Number(a.dash.split(" ")[0]) === 0))
})

test("calendar: weeks run Saturday to Friday, shades in quarters of the best day", async () => {
  const { calendarCells, heatLevel, daysBetween } = await import("../../components/dashboard/ceo-dashboard-view")
  // 2026-12-05 is a Saturday, 2026-12-11 a Friday
  const cells = calendarCells([{ date: "2026-12-04", sales: 1 }, { date: "2026-12-05", sales: 0 }, { date: "2026-12-11", sales: 2 }, { date: "2026-12-12", sales: 0 }])
  assert.deepEqual(cells.map((c) => [c.col, c.row]), [[0, 6], [1, 0], [1, 6], [2, 0]])
  assert.equal(heatLevel(0, 100), 0)
  assert.equal(heatLevel(1, 100), 1)
  assert.equal(heatLevel(100, 100), 4)
  assert.equal(heatLevel(51, 100), 3)
  assert.equal(daysBetween("2026-12-30", "2027-01-02"), 3)
  assert.equal(daysBetween("2027-01-02", "2026-12-20"), -13)
})

test("the look: new people start in Classic, and the last look chosen comes back after closing (owner, 2027-01-02)", async () => {
  const { cleanLook, readLook, saveLook, lookKey } = await import("../look")
  const store = new Map<string, string>()
  const g = globalThis as unknown as { window?: unknown }
  const before = g.window
  g.window = { localStorage: { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) } }
  try {
    assert.equal(readLook("user-1"), "classic", "nothing saved yet: Classic")
    assert.equal(cleanLook(undefined), "classic")
    assert.equal(cleanLook("something old"), "classic")
    saveLook("user-1", "glass-light")
    assert.equal(store.get(lookKey("user-1")), "glass-light")
    assert.equal(readLook("user-1"), "glass-light", "reopened: the same look")
    assert.equal(readLook("user-2"), "classic", "each person has their own")
    saveLook("user-1", "glass")
    assert.equal(readLook("user-1"), "glass")
  } finally {
    g.window = before
  }
})
