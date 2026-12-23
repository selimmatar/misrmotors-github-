// Accountant home screen: the pure helpers (wording, caps, proposals built on the client, the Later list).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { doneText, readDone, writeDone, progressOf, fmtMoney, methodLabel, num, billsWord, groupSingles, foldRecords, goneEntries, pretick, billsProposal, defaultMethod, permitApproveProposal, laterKey, readLater, writeLater, newBillKey, cardTitle, COPY } from "../../components/accountant-home/copy"

const ROOT = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const CARD_KEY = /^chat-[a-z0-9-]{6,60}$/

test("billsWord: Arabic 1, 2, 3-10 and 11+ forms", () => {
  assert.equal(billsWord(1, "ar"), "فاتورة واحدة")
  assert.equal(billsWord(2, "ar"), "فاتورتين")
  assert.equal(billsWord(3, "ar"), `${num(3, "ar")} فواتير`)
  assert.equal(billsWord(10, "ar"), `${num(10, "ar")} فواتير`)
  assert.equal(billsWord(11, "ar"), `${num(11, "ar")} فاتورة`)
  assert.match(billsWord(3, "ar"), /^٣ /, "Arabic digits, like the amounts")
  assert.equal(billsWord(1, "en"), "1 bill")
  assert.equal(billsWord(5, "en"), "5 bills")
})

const late = (id: number, urgency: number, left = 100) => ({ kind: "overdue_customer" as const, key: `overdue-${id}`, urgency, data: { customerId: id, customer: `Customer ${id}`, left } })
const toBill = (so: number) => ({ kind: "invoice_ready" as const, key: `invoice-${so}`, urgency: 1, data: { soId: so, soNumber: `SO-${so}` } })

test("one card per action: all late customers in one group, all orders to invoice in another", () => {
  const groups = groupSingles([late(2, 40), late(3, 10), toBill(7), late(1, 1), toBill(8)])
  assert.deepEqual(groups.map((g) => [g.id, g.kind, g.items.map((s) => s.key)]), [
    ["overdue", "overdue_customer", ["overdue-2", "overdue-3", "overdue-1"]],
    ["invoices", "invoice_ready", ["invoice-7", "invoice-8"]],
  ])
  // an empty list means no card
  assert.deepEqual(groupSingles([toBill(7)]).map((g) => g.id), ["invoices"])
  assert.deepEqual(groupSingles([]), [])
})

test("a grouped card shows 5 rows until the person asks for all", () => {
  const items = Array.from({ length: 8 }, (_, i) => late(i, 20 - i))
  assert.equal(foldRecords(items, false).shown.length, 5)
  assert.equal(foldRecords(items, false).hidden, 3)
  assert.equal(foldRecords(items, true).shown.length, 8)
  assert.equal(foldRecords(items, true).hidden, 0)
  assert.deepEqual(foldRecords(items.slice(0, 5), false), { shown: items.slice(0, 5), hidden: 0 })
})

test("a record gone after a reload is noted under Done today and counts with its card, not on its own", () => {
  const prev = [late(1, 9), late(2, 5), toBill(7)]
  const gone = goneEntries(prev, [late(2, 5)])
  assert.deepEqual(gone, [
    { id: "single-overdue-1", unit: "overdue", kind: "overdue", name: "Customer 1" },
    { id: "single-invoice-7", unit: "invoices", kind: "invoice", name: "SO-7" },
  ])
  // the late card still has a record (not done); the invoice card is empty (done)
  assert.deepEqual(progressOf(gone.map((g) => g.unit), ["overdue"], []), { done: 1, left: 1, later: 0, total: 2 })
  assert.deepEqual(goneEntries(prev, prev), [])
})

test("home screen: one card per group, Later parks the whole card, no per-record cards or card cap left", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  const home = read("components/accountant-home/accountant-home.tsx")
  assert.match(home, /groupSingles\(cards\.singles\)/)
  assert.match(home, /<RecordsCard\s+key=\{g\.id\}/)
  assert.match(home, /park\(g\.id\)/)
  assert.doesNotMatch(home, /SingleCard|visibleSingles|showMoreCards|park\(s\.key\)/)
  assert.doesNotMatch(read("components/accountant-home/cards.tsx"), /function SingleCard/)
})

test("pretick ticks one bill only: the first urgent one (owner 2026-12-12: one bill per payment)", () => {
  const bills = [
    { invoiceId: 2, urgent: false },
    { invoiceId: 1, urgent: true },
    { invoiceId: 3, urgent: true },
  ] as any[]
  assert.deepEqual([...pretick(bills)], [1])
  assert.equal(pretick([]).size, 0)
  assert.equal(pretick([{ invoiceId: 4, urgent: false }] as any[]).size, 0)
  // the card offers a single choice
  const card = fs.readFileSync(path.join(ROOT, "components/accountant-home/cards.tsx"), "utf8")
  assert.match(card, /type="radio" name="home-bill"/)
  assert.match(card, /setTicked\(new Set\(\[b\.invoiceId\]\)\)/)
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

test("billsProposal reuses the key given for a bill (a retry never pays it twice)", () => {
  const bills = [{ invoiceId: 1, number: "B-1", supplier: "A", due: "2026-12-10", left: 10, urgent: true, paidBefore: 0 }]
  const a = billsProposal(bills, new Set([1]), "cash", "t", () => "chat-fixed-key")
  const b = billsProposal(bills, new Set([1]), "cash", "t", () => "chat-fixed-key")
  assert.equal(a.bills[0].key, b.bills[0].key)
})

test("method labels and amounts follow the home language", () => {
  assert.equal(methodLabel("cheque", "ar"), "شيك")
  assert.equal(methodLabel("cheque", "en"), "Cheque")
  assert.equal(methodLabel("instapay", "ar"), COPY.ar.mInstapay)
  assert.match(fmtMoney(1500, "ar"), /^١٬٥٠٠ ج\.م$/)
  assert.equal(fmtMoney(1500, "en"), "1,500 EGP")
})

test("Done today: kept per day, written in the language shown, bad storage ignored", () => {
  const mem = new Map<string, string>()
  const store = { getItem: (k: string) => mem.get(k) ?? null, setItem: (k: string, v: string) => void mem.set(k, v) }
  const entries = [
    { id: "permit-1", unit: "permits", kind: "permit" as const, name: "DP-1" },
    { id: "paid-1", unit: "bills", kind: "paid" as const, n: 2, total: 150 },
    { id: "single-x", unit: "x", kind: "overdue" as const, name: "Nile" },
  ]
  writeDone(store, "2026-12-11", entries)
  assert.deepEqual(readDone(store, "2026-12-11"), entries)
  assert.deepEqual(readDone(store, "2026-12-12"), [])
  mem.set("mm-acct-home-done-2026-12-13", JSON.stringify([{ id: 1 }, { id: "a", unit: "u", kind: "nope" }]))
  assert.deepEqual(readDone(store, "2026-12-13"), [])
  assert.deepEqual(readDone(null, "2026-12-11"), [])
  assert.match(doneText(entries[1], "en"), /2 bills.*150 EGP/)
  assert.match(doneText(entries[1], "ar"), /فاتورتين/)
  assert.match(doneText(entries[0], "en"), /DP-1/)
})

test("progress: handled work still counts after the cards reload", () => {
  // two permits approved, bills paid and gone, one single still open, one parked
  assert.deepEqual(progressOf(["permits", "bills"], ["s1"], ["s2"]), { done: 2, left: 1, later: 1, total: 4 })
  // bills paid but others still open: not done yet
  assert.deepEqual(progressOf(["bills"], ["bills"], []), { done: 0, left: 1, later: 0, total: 1 })
  assert.deepEqual(progressOf([], [], []), { done: 0, left: 0, later: 0, total: 0 })
  // a unit handled twice counts once
  assert.equal(progressOf(["bills", "bills"], [], []).done, 1)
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
  // no text from the app's own language on the home screen (it has its own switch)
  for (const f of ["cards", "proposals"]) assert.doesNotMatch(read(`components/accountant-home/${f}.tsx`), /useI18n|<Money|t\(`payment|t\("message/)
})

test("defaultMethod: last method when all ticked bills agree, else bank transfer", () => {
  const bills = [
    { invoiceId: 1, supplierId: 9, lastMethod: "cheque" },
    { invoiceId: 2, supplierId: 9, lastMethod: "cheque" },
    { invoiceId: 3, supplierId: 8, lastMethod: "cash" },
    { invoiceId: 4, supplierId: 7, lastMethod: "" },
    { invoiceId: 5, supplierId: 6, lastMethod: "visa" },
  ] as any[]
  assert.equal(defaultMethod(bills, new Set([1, 2])), "cheque")
  assert.equal(defaultMethod(bills, new Set([1, 3])), "bank_transfer")
  assert.equal(defaultMethod(bills, new Set([4])), "bank_transfer")
  assert.equal(defaultMethod(bills, new Set([5])), "bank_transfer")
  assert.equal(defaultMethod(bills, new Set()), "bank_transfer")
})

test("overdue card: one button asks about late invoices, the other only prepares a reminder card (nothing sent without Confirm)", () => {
  for (const l of ["ar", "en"] as const) {
    assert.doesNotMatch(COPY[l].overdueAsk + COPY[l].overdueButton + COPY[l].overdueWhy, /e-?mail|بريد/i)
  }
  assert.match(COPY.en.overdueAsk, /late invoices/)
  assert.match(COPY.en.overdueRemindAsk, /^Prepare a payment reminder/)
  assert.match(COPY.ar.overdueRemindAsk, /^جهِّز/)
})

test("AI Assistant chat: the bar opens a full-screen chat with the approved name, 📎 and a close button", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  const sheet = read("components/accountant-home/chat-sheet.tsx")
  assert.match(sheet, /fixed inset-0/)
  assert.match(sheet, /AttachButton/)
  assert.match(sheet, /aria-label=\{c\.close\}/)
  assert.equal(COPY.ar.assistantName, "المساعد الذكي")
  assert.equal(COPY.en.assistantName, "AI Assistant")
  assert.match(read("components/accountant-home/accountant-home.tsx"), /<AskBar/)
  assert.doesNotMatch(read("components/accountant-home/accountant-home.tsx"), /AskBox/)
})

test("CEO chat: same AI Assistant name and icon, 📎 files sent with the history, payment date and chat receipt on its card", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  const page = read("components/modules/ceo-chat-assistant.tsx")
  assert.match(page, /<AssistantIcon/)
  assert.match(page, /c\.assistantName/)
  assert.match(page, /<AttachButton/)
  assert.match(page, /attachments: m\.attachments/)
  const card = read("components/ceo-chat/proposal-card.tsx")
  assert.match(card, /paymentDate: payDate/)
  assert.match(card, /type="date"/)
  assert.match(card, /proposal\.chequeDate/)
  assert.match(card, /isReceiptUrl\(proposal\.receiptUrl\)/)
})

test("closing and reopening the chat: each card starts from what already happened to it (no second Confirm)", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  assert.match(read("components/accountant-home/chat-sheet.tsx"), /outcome=\{m\.outcomes\?\.\[i\]\}/)
  const cards = read("components/accountant-home/proposals.tsx")
  assert.match(cards, /useState<State>\(\(\) => stateFrom\(outcome\)\)/)
  assert.match(cards, /o\?\.state === "confirmed" \? \{ kind: "done"/)
  assert.match(cards, /o\?\.state === "cancelled" \? \{ kind: "cancelled" \}/)
})

test("chat card titles follow the screen's language; the permit card shows where it goes", () => {
  const permit: any = { kind: "delivery_permit", title: "New delivery permit for SO-9 (Toyota)", soNumber: "SO-9", customer: "Toyota", deliveryAddress: "محرم بك", items: [] }
  assert.equal(cardTitle(permit, "ar"), "إذن تسليم جديد لأمر البيع SO-9 (Toyota)")
  assert.equal(cardTitle(permit, "en"), "New delivery permit for SO-9 (Toyota)")
  assert.equal(cardTitle({ kind: "permit_approve", title: "x", number: "DP-2", customer: "" } as any, "ar"), "اعتماد إذن التسليم DP-2")
  assert.equal(cardTitle({ kind: "payment_reminder", title: "x", customer: "Toyota" } as any, "ar"), "تذكير بالسداد إلى Toyota")
  assert.equal(cardTitle({ kind: "invoice_from_delivery", title: "x", soNumber: "SO-9", permitNumbers: ["DP-1", "DP-2"] } as any, "ar"), "فاتورة لأمر البيع SO-9 عن أذون التسليم DP-1, DP-2")
  assert.match(cardTitle({ kind: "supplier_bills", title: "x", method: "cash", bills: [{ invoiceNumber: "B-1" }] } as any, "ar"), /^سداد فاتورة واحدة للمورد \(B-1\) نقداً$/)
  // kinds from the shared CEO tools keep their own title
  assert.equal(cardTitle({ kind: "email", title: "Send it" } as any, "ar"), "Send it")
  const card = fs.readFileSync(path.join(ROOT, "components/accountant-home/proposals.tsx"), "utf8")
  assert.match(card, /cardTitle\(p, lang\)/)
  assert.match(card, /c\.cardDeliverTo/)
})

test("receipt picker speaks the screen's language (no browser 'Choose File'); the ask bar sits on a solid band", () => {
  const read = (rel: string) => fs.readFileSync(path.join(ROOT, rel), "utf8")
  for (const f of ["components/accountant-home/cards.tsx", "components/accountant-home/proposals.tsx", "components/ceo-chat/proposal-card.tsx"]) {
    const s = read(f)
    assert.match(s, /<ReceiptPicker/, f)
    assert.doesNotMatch(s, /type="file"/, f)
  }
  assert.match(read("components/ai-assistant/receipt-picker.tsx"), /className="hidden"/)
  assert.equal(COPY.ar.chooseFile, "اختر صورة أو ملف")
  assert.match(read("components/accountant-home/chat-sheet.tsx"), /sticky bottom-\[calc\(4\.25rem\+env\(safe-area-inset-bottom\)\)\] z-30 -mb-1 bg-background/)
})
