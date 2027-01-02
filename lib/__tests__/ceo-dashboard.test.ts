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

test("every dash.* wording exists in English and Arabic", () => {
  const i18n = read("lib/i18n-context.tsx")
  const at = i18n.indexOf("\n  ar: {")
  const en = i18n.slice(0, at)
  const ar = i18n.slice(at)
  const src = read("components/dashboard/ceo-dashboard.tsx")
  const keys = new Set([...src.matchAll(/t\("(dash\.[a-z0-9.-]+)"\)/g)].map((m) => m[1]))
  for (const p of ["this-month", "last-month", "3-months", "12-months"]) keys.add(`dash.period.${p}`)
  for (const k of ["notDue", "late30", "late60", "lateMore"]) keys.add(`dash.aging.${k}`)
  for (const k of ["quotations", "won", "delivered", "invoiced", "paid"]) keys.add(`dash.chain.${k}`)
  for (const k of ["approvals", "waiting-supplier", "ready", "out", "not-invoiced"]) keys.add(`dash.progress.${k}`)
  const missing = [...keys].filter((k) => !en.includes(`"${k}":`) || !ar.includes(`"${k}":`))
  assert.deepEqual(missing, [])
})
