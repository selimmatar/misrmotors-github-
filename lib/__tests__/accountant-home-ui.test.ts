// Accountant home screen: the pure helpers (wording, caps, proposals built on the client, the Later list).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { billsWord, visibleSingles, pretick, billsProposal, permitApproveProposal, laterKey, readLater, writeLater, newBillKey, COPY } from "../../components/accountant-home/copy"

const ROOT = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const CARD_KEY = /^chat-[a-z0-9-]{6,60}$/

test("billsWord: Arabic 1, 2, 3-10 and 11+ forms", () => {
  assert.equal(billsWord(1, "ar"), "فاتورة واحدة")
  assert.equal(billsWord(2, "ar"), "فاتورتين")
  assert.equal(billsWord(3, "ar"), "3 فواتير")
  assert.equal(billsWord(10, "ar"), "10 فواتير")
  assert.equal(billsWord(11, "ar"), "11 فاتورة")
  assert.equal(billsWord(1, "en"), "1 bill")
  assert.equal(billsWord(5, "en"), "5 bills")
})

test("visibleSingles caps at 3 until the person asks for all", () => {
  const singles = Array.from({ length: 5 }, (_, i) => ({ kind: "invoice_ready" as const, key: `k${i}`, urgency: 1, data: {} }))
  const capped = visibleSingles(singles, false)
  assert.equal(capped.shown.length, 3)
  assert.equal(capped.hidden, 2)
  const all = visibleSingles(singles, true)
  assert.equal(all.shown.length, 5)
  assert.equal(all.hidden, 0)
  assert.deepEqual(visibleSingles(singles.slice(0, 3), false), { shown: singles.slice(0, 3), hidden: 0 })
})

test("pretick ticks only the urgent bills", () => {
  const bills = [
    { invoiceId: 1, urgent: true },
    { invoiceId: 2, urgent: false },
    { invoiceId: 3, urgent: true },
  ] as any[]
  assert.deepEqual([...pretick(bills)].sort(), [1, 3])
  assert.equal(pretick([]).size, 0)
})

test("billsProposal: ticked bills only, one valid key each, total adds up, method kept", () => {
  const bills = [
    { invoiceId: 1, number: "B-1", supplier: "A", due: "2026-12-10", left: 100.1, urgent: true, paidBefore: 5 },
    { invoiceId: 2, number: "B-2", supplier: "B", due: "2026-12-20", left: 50.2, urgent: false, paidBefore: 0 },
    { invoiceId: 3, number: "B-3", supplier: "C", due: "2026-12-11", left: 10, urgent: true, paidBefore: 0 },
  ]
  const p = billsProposal(bills, new Set([1, 3]), "cheque", "Pay")
  assert.equal(p.kind, "supplier_bills")
  assert.equal(p.method, "cheque")
  assert.deepEqual(p.bills.map((b) => b.invoiceId), [1, 3])
  assert.deepEqual(p.bills.map((b) => b.amount), [100.1, 10])
  assert.equal(p.bills[0].paidBefore, 5)
  assert.equal(p.total, 110.1)
  for (const b of p.bills) assert.match(b.key, CARD_KEY)
  assert.notEqual(p.bills[0].key, p.bills[1].key)
  for (let i = 0; i < 50; i++) assert.match(newBillKey(), CARD_KEY)
})

test("permitApproveProposal: one permit per card", () => {
  const p = permitApproveProposal({ permitId: 9, number: "DP-9", customer: "X", soNumber: "SO-1", signedAt: null }, "Approve")
  assert.deepEqual(p, { kind: "permit_approve", title: "Approve DP-9 (X)", permitId: 9, number: "DP-9", customer: "X" })
})

test("Later list: keyed by day, survives bad storage", () => {
  assert.equal(laterKey("2026-12-11"), "mm-acct-home-later-2026-12-11")
  const mem = new Map<string, string>()
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  writeLater(store, "2026-12-11", ["a", "b"])
  assert.deepEqual(readLater(store, "2026-12-11"), ["a", "b"])
  assert.deepEqual(readLater(store, "2026-12-12"), [])
  mem.set(laterKey("2026-12-13"), "{not json")
  assert.deepEqual(readLater(store, "2026-12-13"), [])
  const broken = { getItem: () => { throw new Error("blocked") }, setItem: () => { throw new Error("blocked") } }
  assert.deepEqual(readLater(broken, "2026-12-11"), [])
  assert.doesNotThrow(() => writeLater(broken, "2026-12-11", ["a"]))
  assert.deepEqual(readLater(null, "2026-12-11"), [])
})

test("copy: Arabic and English have the same keys", () => {
  assert.deepEqual(Object.keys(COPY.ar).sort(), Object.keys(COPY.en).sort())
})

test("wiring: dashboard opens it for the accountant, menu lists it first, cards use the confirm route", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  assert.match(read("components/dashboard/dashboard.tsx"), /mainRole === "accountant"\) return "accountant-home"/)
  assert.match(read("components/layout/nav-config.ts"), /accountant: \[\s*\{ id: "accountant-home"/)
  assert.match(read("components/accountant-home/accountant-home.tsx"), /\/api\/accountant-home\/cards/)
  assert.match(read("components/accountant-home/proposals.tsx"), /\/api\/ai\/accountant-chat\/confirm/)
})
