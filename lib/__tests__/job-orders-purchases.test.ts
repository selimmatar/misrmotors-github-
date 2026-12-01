// Maintenance job orders A2b, Task 3: numbered purchase records PUR-YYYY-NNNN, manager confirm and corrections.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { FakeDb } from "./fake-db"
import { blobCalls, useDb } from "./route-harness"
import { nextPurNumber, purNumber } from "../job-orders/numbers"
import * as purchases from "../job-orders/purchases"
import { confirmPurchase, correctPurchase, listPurchases, makePurchase } from "../job-orders/purchases"
import { advanceBalance, makeAdvance } from "../job-orders/advances"
import { purchaseBookletHtml } from "../job-orders/purchase-print-html"
import { RULES, allows, ruleFor } from "../auth/permissions"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")
const I18N = read("lib/i18n-context.tsx")
const AR_AT = I18N.indexOf("\n  ar: {")
const EN_SRC = I18N.slice(I18N.indexOf("\n  en: {"), AR_AT)
const AR_SRC = I18N.slice(AR_AT)

const YEAR = new Date().getFullYear()
const actor = { id: 9, name: "Karim" }
const make = (live = true) =>
  new FakeDb({
    company_settings: [{ setting_key: "job_orders_live", setting_value: live ? "true" : "false" }],
    hr_employees: [
      { employee_id: 3, full_name: "Ahmed Ali" },
      { employee_id: 4, full_name: "Omar Hassan" },
    ],
    job_orders: [
      { id: 5, created_at: "2026-11-20T08:00:00Z", job_number: "JOB-2026-0005", customer_id: 1, status: "assigned" },
      { id: 6, created_at: "2026-11-21T08:00:00Z", job_number: "JOB-2026-0006", customer_id: 1, status: "waiting_parts" },
      { id: 7, created_at: "2026-11-22T08:00:00Z", job_number: "JOB-2026-0007", customer_id: 1, status: "closed" },
      { id: 8, created_at: "2026-11-23T08:00:00Z", job_number: "JOB-2026-0008", customer_id: 1, status: "cancelled" },
    ],
    job_order_assignments: [
      { id: 1, job_id: 5, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
      { id: 2, job_id: 6, employee_id: 3, visit_date: "2026-11-28", answer: "accepted" },
      { id: 3, job_id: 6, employee_id: 4, visit_date: "2026-11-28", answer: "accepted" },
    ],
    job_order_parts: [
      { id: 21, job_id: 5, visit_id: 1, name: "Belt", quantity: 2 },
      { id: 22, job_id: 6, visit_id: 2, name: "Seal", quantity: 1 },
    ],
    job_order_advances: [
      { id: 1, es_number: "ES-0001", worker_id: 3, amount: 1000, reason: "parts", made_by: 2, state: "open" },
      { id: 2, es_number: "ES-0002", worker_id: 3, amount: 500, reason: "parts", made_by: 2, state: "settled" },
      { id: 3, es_number: "ES-0003", worker_id: 4, amount: 500, reason: "parts", made_by: 2, state: "open" },
      { id: 4, es_number: "ES-0004", worker_id: 3, amount: 500, reason: "parts", made_by: 2, state: "open" },
    ],
    job_order_advance_jobs: [
      { id: 1, advance_id: 1, job_id: 5 },
      { id: 2, advance_id: 2, job_id: 5 },
      { id: 3, advance_id: 3, job_id: 5 },
      { id: 4, advance_id: 4, job_id: 6 },
    ],
    job_order_advance_payments: [],
    job_order_purchases: [],
    job_order_purchase_lines: [],
    job_order_events: [],
  }) as any

const good = {
  workerId: 3,
  advanceId: 1,
  paidBy: "advance" as const,
  shop: "El Nour",
  boughtOn: "2026-11-29",
  bookletNumber: " MH-P-0041 ",
  note: "urgent",
  lines: [
    { kind: "part" as const, name: "Belt", quantity: 2, unitPrice: 150.5, partId: 21, productId: 77 },
    { kind: "part" as const, name: "Bearing", quantity: 1, unitPrice: 300 },
    { kind: "transport" as const, name: "Taxi to the shop", quantity: 1, unitPrice: 60 },
  ],
}
const { workerId: _w, ...goodCorrection } = good

test("PUR numbers: year and four digits, restarting each year", async () => {
  assert.equal(purNumber(2026, 1), "PUR-2026-0001")
  assert.equal(purNumber(2027, 123), "PUR-2027-0123")
  const db = new FakeDb({
    job_order_purchases: [
      { id: 1, pur_number: "PUR-2026-0007" },
      { id: 2, pur_number: "PUR-2026-0003" },
      { id: 3, pur_number: "PUR-2025-0099" },
      { id: 4, pur_number: "ODD" },
    ],
  }) as any
  assert.equal(await nextPurNumber(db, 2026), "PUR-2026-0008")
  assert.equal(await nextPurNumber(db, 2027), "PUR-2027-0001")
  assert.equal(await nextPurNumber(new FakeDb({ job_order_purchases: [] }) as any, 2026), "PUR-2026-0001")
})

test("nextPurNumber still finds the top after 1000 purchases (a read is capped at 1000 rows)", async () => {
  const rows = Array.from({ length: 1200 }, (_, i) => ({ id: i + 1, pur_number: purNumber(2026, i + 1) }))
  const db = new FakeDb({ job_order_purchases: rows }) as any
  const from = db.from.bind(db)
  db.from = (table: string) => {
    const q = from(table)
    const run = q.run.bind(q)
    q.run = async () => {
      const r = await run()
      return Array.isArray(r?.data) ? { ...r, data: r.data.slice(0, 1000) } : r
    }
    return q
  }
  assert.equal(await nextPurNumber(db, 2026), "PUR-2026-1201")
})

test("makePurchase: 2 part lines + 1 transport line → PUR-<year>-0001, to_check, lines and an event", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, good)
  assert.equal(r.ok, true, JSON.stringify(r))
  const p = r.purchase
  assert.equal(p.pur_number, `PUR-${YEAR}-0001`)
  assert.equal(p.state, "to_check")
  assert.equal(Number(p.job_id), 5)
  assert.equal(Number(p.worker_id), 3)
  assert.equal(Number(p.advance_id), 1)
  assert.equal(p.paid_by, "advance")
  assert.equal(p.booklet_number, "MH-P-0041")
  assert.equal(p.bought_on, "2026-11-29")
  assert.equal(Number(p.made_by), 9)
  const lines = db.tables.job_order_purchase_lines
  assert.equal(lines.length, 3)
  assert.deepEqual(lines.map((l: any) => l.kind), ["part", "part", "transport"])
  assert.equal(Number(lines[0].part_id), 21)
  assert.equal(Number(lines[0].product_id), 77)
  assert.equal(lines[2].part_id, null)
  assert.equal(lines[2].product_id, null)
  const ev = db.tables.job_order_events.filter((e: any) => e.action === "purchase_made")
  assert.equal(ev.length, 1)
  assert.equal(Number(ev[0].job_id), 5)
  assert.equal(ev[0].details.pur_number, `PUR-${YEAR}-0001`)
  const again: any = await makePurchase(db, actor, 5, { ...good, paidBy: "transfer", advanceId: 1 })
  assert.equal(again.purchase.pur_number, `PUR-${YEAR}-0002`)
  assert.equal(again.purchase.advance_id, null, "no advance kept when not paid from one")
})

test("makePurchase refuses (400): no lines, quantity ≤ 0, price < 0, advance missing, bad date, bad part", async () => {
  const db = make()
  const line = good.lines[0]
  const cases: any[] = [
    { ...good, lines: [] },
    { ...good, lines: [{ ...line, quantity: 0 }] },
    { ...good, lines: [{ ...line, quantity: -1 }] },
    { ...good, lines: [{ ...line, quantity: 0.001 }] },
    { ...good, lines: [{ ...line, unitPrice: -1 }] },
    { ...good, lines: [{ ...line, unitPrice: Number.NaN }] },
    { ...good, lines: [{ ...line, name: "  " }] },
    { ...good, lines: [{ ...line, kind: "food" }] },
    { ...good, advanceId: null },
    { ...good, paidBy: "cash" },
    { ...good, boughtOn: "2026-02-30" },
    { ...good, boughtOn: "yesterday" },
    { ...good, lines: [{ ...line, partId: 22 }] },
  ]
  for (const c of cases) {
    const r: any = await makePurchase(db, actor, 5, c)
    assert.equal(r.status, 400, JSON.stringify(c))
    assert.ok(r.errorAr)
  }
  assert.equal(db.tables.job_order_purchases.length, 0)
  assert.equal(db.tables.job_order_purchase_lines.length, 0)
})

test("makePurchase refuses (409): job closed or cancelled, advance not open, not for this job, another worker's", async () => {
  const db = make()
  assert.equal(((await makePurchase(db, actor, 7, good)) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 8, good)) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 5, { ...good, advanceId: 2 })) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 5, { ...good, advanceId: 4 })) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 5, { ...good, advanceId: 3 })) as any).status, 409)
  assert.equal(((await makePurchase(db, actor, 99, good)) as any).status, 404)
  assert.equal(((await makePurchase(db, actor, 5, { ...good, advanceId: 99 })) as any).status, 404)
  assert.equal(db.tables.job_order_purchases.length, 0)
  assert.equal(db.tables.job_order_purchase_lines.length, 0)
})

test("confirmPurchase: once; the second time is 409", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, good)
  const c1: any = await confirmPurchase(db, actor, r.purchase.id)
  assert.equal(c1.ok, true, JSON.stringify(c1))
  assert.equal(c1.purchase.state, "confirmed")
  assert.equal(Number(c1.purchase.confirmed_by), 9)
  assert.ok(c1.purchase.confirmed_at)
  const c2: any = await confirmPurchase(db, actor, r.purchase.id)
  assert.equal(c2.status, 409)
  assert.equal(((await confirmPurchase(db, actor, 999)) as any).status, 404)
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "purchase_confirmed").length, 1)
})

// I-2: the advance was settled between makePurchase's check and its insert (the race), leaving a to_check record on it
async function toCheckOnSettled(db: any) {
  const r: any = await makePurchase(db, actor, 5, good)
  assert.equal(r.ok, true, JSON.stringify(r))
  db.tables.job_order_advances.find((a: any) => a.id === 1).state = "settled"
  return r.purchase
}

test("confirmPurchase: refused 409 when its advance is settled; the record stays to check, no event (I-2)", async () => {
  const db = make()
  const p = await toCheckOnSettled(db)
  const c: any = await confirmPurchase(db, actor, p.id)
  assert.equal(c.ok, false)
  assert.equal(c.status, 409)
  assert.match(c.errorAr, /ES-0001/)
  assert.equal(db.tables.job_order_purchases.find((x: any) => x.id === p.id).state, "to_check")
  assert.equal((await advanceBalance(db, 1)).spent, 0)
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "purchase_confirmed").length, 0)
})

test("correctPurchase: a to_check record on a settled advance can be moved to paid by the company, not kept on the ES (I-2)", async () => {
  const db = make()
  const p = await toCheckOnSettled(db)
  // kept on the settled ES: refused, nothing inserted
  const keep: any = await correctPurchase(db, actor, p.id, goodCorrection)
  assert.equal(keep.status, 409, JSON.stringify(keep))
  assert.equal(db.tables.job_order_purchases.length, 1)
  // moved to the company: the old record is corrected, the new one has no advance and can be confirmed
  const fixed: any = await correctPurchase(db, actor, p.id, { ...goodCorrection, paidBy: "company", advanceId: null } as any)
  assert.equal(fixed.ok, true, JSON.stringify(fixed))
  assert.equal(db.tables.job_order_purchases.find((x: any) => x.id === p.id).state, "corrected")
  assert.equal(fixed.purchase.advance_id ?? null, null)
  assert.equal(fixed.purchase.paid_by, "company")
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "purchase_corrected").length, 1)
  assert.equal(((await confirmPurchase(db, actor, fixed.purchase.id)) as any).ok, true)
  assert.equal((await advanceBalance(db, 1)).spent, 0)
})

test("correctPurchase: a confirmed record on a settled advance still cannot be corrected (I-2 keeps fix 1)", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, good)
  assert.equal(((await confirmPurchase(db, actor, r.purchase.id)) as any).ok, true)
  db.tables.job_order_advances.find((a: any) => a.id === 1).state = "settled"
  const c: any = await correctPurchase(db, actor, r.purchase.id, { ...goodCorrection, paidBy: "company", advanceId: null } as any)
  assert.equal(c.status, 409)
  assert.equal(db.tables.job_order_purchases.length, 1)
})

test("correctPurchase: a confirmed one → old corrected, new to_check with corrects_id; the advance never double counts", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, good)
  await confirmPurchase(db, actor, r.purchase.id)
  // 2 × 150.50 + 300 + 60
  assert.equal((await advanceBalance(db, 1)).spent, 661)
  db.tables.job_order_purchases[0].receipt_path = "job-orders/receipts/x.jpg"
  const fixed: any = await correctPurchase(db, actor, r.purchase.id, { ...goodCorrection, lines: [{ kind: "part", name: "Belt", quantity: 2, unitPrice: 140 }] })
  assert.equal(fixed.ok, true, JSON.stringify(fixed))
  const old = db.tables.job_order_purchases.find((p: any) => p.id === r.purchase.id)
  assert.equal(old.state, "corrected")
  assert.equal(fixed.purchase.state, "to_check")
  assert.equal(Number(fixed.purchase.corrects_id), r.purchase.id)
  assert.equal(Number(fixed.purchase.job_id), 5)
  assert.equal(Number(fixed.purchase.worker_id), 3)
  assert.equal(fixed.purchase.pur_number, `PUR-${YEAR}-0002`)
  assert.equal(fixed.purchase.receipt_path, "job-orders/receipts/x.jpg")
  assert.equal((await advanceBalance(db, 1)).spent, 0)
  await confirmPurchase(db, actor, fixed.purchase.id)
  assert.equal((await advanceBalance(db, 1)).spent, 280)
  const ev = db.tables.job_order_events.find((e: any) => e.action === "purchase_corrected")
  assert.deepEqual(ev.details, { from: `PUR-${YEAR}-0001`, to: `PUR-${YEAR}-0002` })
  // a corrected row cannot be corrected or confirmed again
  assert.equal(((await correctPurchase(db, actor, r.purchase.id, goodCorrection)) as any).status, 409)
  assert.equal(((await confirmPurchase(db, actor, r.purchase.id)) as any).status, 409)
  assert.equal(((await correctPurchase(db, actor, 999, goodCorrection)) as any).status, 404)
  // never deleted
  assert.equal(db.tables.job_order_purchases.length, 2)
})

test("correctPurchase: when the old row cannot be marked, the new row is set corrected too", async () => {
  const db = make()
  const r: any = await makePurchase(db, actor, 5, good)
  const from = db.from.bind(db)
  db.from = (table: string) => {
    const q = from(table)
    if (table !== "job_order_purchases") return q
    const update = q.update.bind(q)
    q.update = (values: any) => {
      // someone else changed the old row in between: the guarded update matches nothing
      if (values?.state === "corrected") {
        db.tables.job_order_purchases.find((p: any) => p.id === r.purchase.id).state = "corrected"
      }
      return update(values)
    }
    return q
  }
  const fixed: any = await correctPurchase(db, actor, r.purchase.id, goodCorrection)
  assert.equal(fixed.status, 409)
  const rows = db.tables.job_order_purchases
  assert.equal(rows.length, 2)
  assert.ok(rows.every((p: any) => p.state === "corrected"))
  assert.equal(db.tables.job_order_events.filter((e: any) => e.action === "purchase_corrected").length, 0)
})

test("the purchases module has no delete or remove", () => {
  for (const name of Object.keys(purchases)) assert.doesNotMatch(name, /delete|remove/i, name)
  assert.doesNotMatch(read("lib/job-orders/purchases.ts"), /\.delete\(/)
})

test("listPurchases: number, shop, total, state, lines, ES number, worker name", async () => {
  const db = make()
  await makePurchase(db, actor, 5, good)
  const rows: any[] = await listPurchases(db, 5)
  assert.equal(rows.length, 1)
  assert.equal(rows[0].pur_number, `PUR-${YEAR}-0001`)
  assert.equal(rows[0].total, 661)
  assert.equal(rows[0].esNumber, "ES-0001")
  assert.equal(rows[0].workerName, "Ahmed Ali")
  assert.equal(rows[0].lines.length, 3)
  assert.deepEqual(await listPurchases(db, 6), [])
})

const req = (url: string, method: string, roles: string, body?: unknown) =>
  new Request(url, {
    method,
    headers: { "content-type": "application/json", "x-mm-roles": roles, "x-mm-user-id": "9", "x-mm-name": "Karim" },
    body: body === undefined ? undefined : JSON.stringify(body),
  })
const jobCtx = (id: string) => ({ params: Promise.resolve({ id }) })
const pidCtx = (pid: string) => ({ params: Promise.resolve({ pid }) })

test("routes: maintenance makes, lists, confirms and corrects; the accountant is refused (403)", async () => {
  const db = make()
  useDb(db)
  const list = await import("../../app/api/job-orders/[id]/purchases/route")
  const one = await import("../../app/api/job-orders/purchases/[pid]/route")
  assert.equal((await list.POST(req("http://t/api/job-orders/5/purchases", "POST", "accountant", good), jobCtx("5"))).status, 403)
  const made = await list.POST(req("http://t/api/job-orders/5/purchases", "POST", "maintenance", good), jobCtx("5"))
  assert.equal(made.status, 200)
  const pid = String((await made.json()).purchase.id)
  const got = await list.GET(req("http://t/api/job-orders/5/purchases", "GET", "maintenance"), jobCtx("5"))
  assert.equal(got.status, 200)
  const panel = await got.json()
  assert.equal(panel.purchases.length, 1)
  assert.deepEqual(panel.workers.map((w: any) => w.id), [3])
  assert.deepEqual(panel.advances.map((a: any) => a.es_number).sort(), ["ES-0001", "ES-0003"])
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/purchases/${pid}`, "PATCH", "accountant", { action: "confirm" }), pidCtx(pid))).status, 403)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/purchases/${pid}`, "PATCH", "maintenance", { action: "confirm" }), pidCtx(pid))).status, 200)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/purchases/${pid}`, "PATCH", "maintenance", { action: "confirm" }), pidCtx(pid))).status, 409)
  const c = await one.PATCH(req(`http://t/api/job-orders/purchases/${pid}`, "PATCH", "maintenance", { action: "correct", ...goodCorrection }), pidCtx(pid))
  assert.equal(c.status, 200)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/purchases/${pid}`, "PATCH", "maintenance", { action: "eat" }), pidCtx(pid))).status, 400)
  assert.equal((await one.PATCH(req(`http://t/api/job-orders/purchases/x`, "PATCH", "maintenance", { action: "confirm" }), pidCtx("x"))).status, 400)
  // no route deletes a purchase
  assert.equal((one as any).DELETE, undefined)
  assert.equal((list as any).DELETE, undefined)
})

test("routes while dark: maintenance 404", async () => {
  useDb(make(false))
  const list = await import("../../app/api/job-orders/[id]/purchases/route")
  assert.equal((await list.POST(req("http://t/api/job-orders/5/purchases", "POST", "maintenance", good), jobCtx("5"))).status, 404)
})

const upload = (pid: string, file: File | null, roles = "maintenance") => {
  const form = new FormData()
  if (file) form.append("file", file)
  return new Request(`http://t/api/job-orders/purchases/${pid}/receipt`, { method: "POST", headers: { "x-mm-roles": roles, "x-mm-user-id": "9" }, body: form })
}

test("receipt: POST stores a photo and saves its path; a .exe is refused; GET streams it", async () => {
  const db = make()
  useDb(db)
  const r: any = await makePurchase(db, actor, 5, good)
  const pid = String(r.purchase.id)
  const route = await import("../../app/api/job-orders/purchases/[pid]/receipt/route")
  blobCalls.length = 0
  const bad = await route.POST(upload(pid, new File([new Uint8Array(5)], "x.exe", { type: "application/x-msdownload" })), pidCtx(pid))
  assert.equal(bad.status, 415)
  assert.equal(blobCalls.length, 0)
  assert.equal((await route.POST(upload(pid, null), pidCtx(pid))).status, 400)
  assert.equal((await route.POST(upload(pid, new File([new Uint8Array(5)], "r.jpg", { type: "image/jpeg" }), "accountant"), pidCtx(pid))).status, 403)
  const ok = await route.POST(upload(pid, new File([new Uint8Array(40)], "receipt.JPG", { type: "image/jpeg" })), pidCtx(pid))
  assert.equal(ok.status, 200)
  assert.equal(blobCalls.length, 1)
  assert.match(blobCalls[0].name, new RegExp(`^job-orders/receipts/PUR-${YEAR}-0001-\\d+\\.jpg$`))
  assert.equal(blobCalls[0].contentType, "image/jpeg")
  const saved = db.tables.job_order_purchases[0].receipt_path
  assert.equal(saved, blobCalls[0].name)
  const view = await route.GET(req(`http://t/api/job-orders/purchases/${pid}/receipt`, "GET", "maintenance"), pidCtx(pid))
  assert.equal(view.status, 200)
  assert.equal(view.headers.get("content-type"), "image/jpeg")
  assert.equal(view.headers.get("x-content-type-options"), "nosniff")
  // a corrected row takes no new receipt
  await correctPurchase(db, actor, r.purchase.id, goodCorrection)
  assert.equal((await route.POST(upload(pid, new File([new Uint8Array(5)], "r.png", { type: "image/png" })), pidCtx(pid))).status, 409)
})

test("MH-P booklet: a blank A5 purchase-slip page per number; CEO only, like the job-slip booklet", async () => {
  const html = purchaseBookletHtml({ from: 41, to: 42, logoDataUri: "" })
  for (const s of ["MH-P-0041", "MH-P-0042", "@page", "148mm", "الصنف", "الكمية", "المحل", "السعر", "من المخزن", "إذن صرف", "تحويل", "المواصلات", "الإجمالي", "التوقيع", "JOB-"]) {
    assert.ok(html.includes(s), s)
  }
  assert.equal((html.match(/<section class="a5"/g) || []).length, 2)
  useDb(make())
  const route = await import("../../app/api/job-orders/booklets/purchase/route")
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]))) as any
  try {
    const ok = await route.GET(new Request("http://t/api/job-orders/booklets/purchase?from=1&to=3", { headers: { "x-mm-roles": "ceo" } }))
    assert.equal(ok.status, 200)
    assert.equal(((await ok.text()).match(/<section class="a5"/g) || []).length, 3)
    assert.equal((await route.GET(new Request("http://t/api/job-orders/booklets/purchase?from=1&to=3", { headers: { "x-mm-roles": "maintenance" } }))).status, 403)
    assert.equal((await route.GET(new Request("http://t/api/job-orders/booklets/purchase?from=5&to=3", { headers: { "x-mm-roles": "ceo" } }))).status, 400)
    assert.equal((await route.GET(new Request("http://t/api/job-orders/booklets/purchase?from=1&to=300", { headers: { "x-mm-roles": "ceo" } }))).status, 400)
  } finally {
    globalThis.fetch = realFetch
  }
})

test("permissions: purchases routes fall under the job orders rule (not the advances rule)", () => {
  for (const p of ["/api/job-orders/purchases/1", "/api/job-orders/5/purchases", "/api/job-orders/booklets/purchase"]) {
    const rule = ruleFor(p)!
    assert.equal(rule.prefix, "/api/job-orders", p)
    assert.equal(allows(rule, "POST", ["accountant"]), false)
    assert.ok(allows(rule, "PATCH", ["maintenance"]))
  }
  assert.ok(RULES.length > 0)
})

test("panel: every t() has EN and AR keys; the order page shows it; worker files import nothing from purchases", () => {
  const panel = read("components/job-orders/purchases-panel.tsx")
  const keys = [...panel.matchAll(/\bt\("([^"]+)"/g)].map((m) => m[1])
  assert.ok(keys.length > 10, "panel is translated")
  for (const k of [...keys, "jobs.event.purchase_made", "jobs.event.purchase_confirmed", "jobs.event.purchase_corrected", "jobs.event.purchase_receipt"]) {
    assert.ok(EN_SRC.includes(`"${k}":`), `EN ${k}`)
    assert.ok(AR_SRC.includes(`"${k}":`), `AR ${k}`)
  }
  assert.match(read("components/job-orders/order-page.tsx"), /<PurchasesPanel /)
  const files = ["app/m/[secret]/page.tsx", ...fs.readdirSync(path.join(REPO, "components/worker-upload")).map((f) => `components/worker-upload/${f}`)]
  for (const f of files) assert.doesNotMatch(read(f), /job-orders\/purchases|purchases-panel|purchase-print/, f)
})
