// Customer / supplier names in the chats (owner request 2027-01-01): "if he writes it in Arabic and it's written in
// English, I want the system to be smart enough to know which customer it is. And if it doesn't get a customer, it
// gives him a drop-down menu with a search so he can check." Invented names only.
import "./route-harness"
import test from "node:test"
import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import { join } from "node:path"
import { FakeDb } from "./fake-db"
import { call, useDb } from "./route-harness"
import { matchParty, nameScore, searchParties, skeleton } from "../party-match"
import { oneParty } from "../ai/party-lookup"
import { runTool } from "../ai/ceo-tools"
import * as confirmRoute from "../../app/api/ai/ceo-chat/confirm/route"

const ROOT = process.env.REPO_ROOT || process.cwd()
const src = (f: string) => readFileSync(join(ROOT, f), "utf8")

const CUSTOMERS = [
  { id: 1, name: "Nile Pumps Co." },
  { id: 2, name: "دلتا موتورز" },
  { id: 3, name: "المنصور للسيارات" },
  { id: 4, name: "منصور" },
  { id: 5, name: "Ghareeb Trading" },
]

function seed() {
  const db = new FakeDb({
    products: [{ product_id: 7, product_name: "Drill 20V", sku: "DR-20", unit_price: 1500, last_landed_cost: 900 }],
    customers: CUSTOMERS.map((c) => ({ customer_id: c.id, customer_name: c.name, email: c.id === 2 ? "buy@delta.example" : null })),
    suppliers: [{ supplier_id: 9, supplier_name: "بومبس إيجيبت" }, { supplier_id: 10, supplier_name: "Kamal Steel" }],
    sales_orders: [],
    sales_order_items: [],
    purchase_orders: [],
    purchase_order_items: [],
    sales_quotations: [],
    sales_quotation_items: [],
    workflow_events: [],
    users: [{ user_id: 1, full_name: "Test CEO" }],
  })
  let n = 0
  db.rpcHandlers.generate_quotation_number = () => `QT-T-${++n}`
  db.rpcHandlers.generate_po_number = () => "PO-T-1"
  useDb(db)
  return db
}
const ceo = { seesProfit: true }
const line = [{ product: "Drill 20V", quantity: 1 }]

test("PM1. an Arabic name finds the English one and the other way round; company words and small typos do not matter", () => {
  assert.equal(skeleton("مشهور"), skeleton("mashhour"))
  assert.equal(matchParty(CUSTOMERS, "Delta Motors").sure?.id, 2)
  assert.equal(matchParty(CUSTOMERS, "دلتا").sure?.id, 2)
  assert.equal(matchParty(CUSTOMERS, "شركة دلتا موتورز").sure?.id, 2)
  assert.equal(matchParty(CUSTOMERS, "نايل بمبس").sure?.id, 1)
  assert.equal(matchParty(CUSTOMERS, "nile pumps").sure?.id, 1)
  assert.equal(matchParty(CUSTOMERS, "غريب").sure?.id, 5)
  assert.equal(matchParty(CUSTOMERS, "Ghareb").sure?.id, 5, "one letter missing")
  assert.equal(nameScore("Nile Pumps Co.", "Nile Pumps Co."), 1)
})

test("PM2. a doubtful or unknown name is never guessed: the closest names are offered, best first", () => {
  const two = matchParty(CUSTOMERS, "Mansour")
  assert.equal(two.sure, null)
  assert.deepEqual(two.options.map((o) => o.id).sort(), [3, 4])
  const none = matchParty(CUSTOMERS, "Sphinx Water")
  assert.deepEqual([none.sure, none.options], [null, []])
  // another spelling given by the chat (the same name in the other alphabet) is used too
  assert.equal(matchParty(CUSTOMERS, ["xyz", "Delta Motors"]).sure?.id, 2)
})

test("PM3. the search box on the card finds names across the two alphabets; an empty box lists everyone", () => {
  assert.equal(searchParties(CUSTOMERS, "delta")[0].id, 2)
  assert.equal(searchParties(CUSTOMERS, "غريب")[0].id, 5)
  assert.equal(searchParties(CUSTOMERS, "").length, CUSTOMERS.length)
  assert.deepEqual(searchParties(CUSTOMERS, "zzzz"), [])
})

test("PM4. the chat's cards: a sure customer / supplier is filled in; a doubtful one leaves the pick to the person; nothing is written", async () => {
  const db = seed()
  const before = JSON.stringify(db.tables)
  const sure: any = (await runTool(db as any, "propose_quotation", { customer: "نايل بمبس", lines: line }, ceo)).proposal
  assert.deepEqual([sure.customerId, sure.customer, sure.customerOptions], [1, "Nile Pumps Co.", undefined])
  const doubt: any = (await runTool(db as any, "propose_quotation", { customer: "Mansour", lines: line }, ceo)).proposal
  assert.equal(doubt.customerId, null)
  assert.deepEqual(doubt.customerOptions.map((o: any) => o.id).sort(), [3, 4])
  const viaOther: any = (await runTool(db as any, "propose_quotation", { customer: "ديلتا", customer_other_spelling: "Delta Motors", lines: line }, ceo)).proposal
  assert.equal(viaOther.customerId, 2)
  // asked to e-mail it, but the customer is not sure yet: the card reads the address of the one the person picks
  const mail: any = (await runTool(db as any, "propose_quotation", { customer: "Mansour", email_to_customer: true, lines: line }, ceo)).proposal
  assert.deepEqual([mail.customerId, mail.emailPicked, mail.sendTo], [null, true, []])
  const po = { payment_type: "cash", due_date: "2027-01-15", lines: [{ item: "seal", quantity: 2, unit_cost: 10 }] }
  assert.equal(((await runTool(db as any, "propose_purchase_order", { supplier: "Pumps Egypt", ...po }, ceo)).proposal as any).supplierId, 9)
  const noSupplier: any = (await runTool(db as any, "propose_purchase_order", { supplier: "Sphinx", ...po }, ceo)).proposal
  assert.deepEqual([noSupplier.supplierId, noSupplier.supplier], [null, "Sphinx"])
  assert.equal(JSON.stringify(db.tables), before)
})

test("PM5. Confirm: no quotation or purchase order without a picked customer / supplier; the saved name is the customer's own", async () => {
  const db = seed()
  const confirm = (proposal: any) => call(confirmRoute.POST as any, "POST", { proposal })
  const q = { kind: "quotation", title: "x", customer: "Mansour", notes: "", total: 1500, lines: [{ productId: 7, name: "Drill 20V", quantity: 1, unitPrice: 1500, itemType: "inventory" }] }
  const unpicked = await confirm({ ...q, customerId: null })
  assert.equal(unpicked.status, 400)
  assert.match(unpicked.body.error, /Pick the customer/)
  assert.equal(db.tables.sales_quotations.length, 0)
  assert.equal((await confirm({ ...q, customerId: 99 })).status, 400, "a customer that is not saved")
  // picked on the card: saved under that customer with the name as the customer is saved
  const picked = await confirm({ ...q, customerId: 2, customer: "delta" })
  assert.equal(picked.status, 200, JSON.stringify(picked.body))
  assert.deepEqual([db.tables.sales_quotations.at(-1)!.customer_id, db.tables.sales_quotations.at(-1)!.customer_name], [2, "دلتا موتورز"])
  // or kept as a new customer on purpose
  const fresh = await confirm({ ...q, customerId: null, customer: "Sphinx Water", newCustomer: true })
  assert.equal(fresh.status, 200, JSON.stringify(fresh.body))
  assert.deepEqual([db.tables.sales_quotations.at(-1)!.customer_id, db.tables.sales_quotations.at(-1)!.customer_name], [null, "Sphinx Water"])
  // to be e-mailed to the picked customer, who has no address saved: refused before anything is saved
  const count = db.tables.sales_quotations.length
  const noMail = await confirm({ ...q, customerId: 4, emailPicked: true, sendTo: [] })
  assert.equal(noMail.status, 400)
  assert.match(noMail.body.error, /No e-mail address/)
  assert.equal(db.tables.sales_quotations.length, count)
  assert.match((await confirm({ ...q, customerId: null, newCustomer: true, emailPicked: true, sendTo: [] })).body.error, /new customer has no saved e-mail/)
  assert.equal(db.tables.sales_quotations.length, count)
  const poCard = { kind: "purchase_order", title: "x", supplierId: null, supplier: "Sphinx", soNumber: null, total: 20, payment: { type: "cash", dueDate: "2027-01-15" }, deliveryDate: null, lines: [{ name: "seal", quantity: 2, unitCost: 10, sourceSoId: null, sourceSoItemId: null }] }
  const noSupplier = await confirm(poCard)
  assert.equal(noSupplier.status, 400)
  assert.match(noSupplier.body.error, /Pick the supplier/)
  assert.equal(db.tables.purchase_orders.length, 0)
})

test("PM5b. a customer changed on the card gets its own saved address, never the first one's; the 24-hour check uses the customer picked", async () => {
  const db = seed()
  db.tables.customers.find((c: any) => c.customer_id === 1)!.email = "info@nile.example"
  db.tables.customers.find((c: any) => c.customer_id === 5)!.email = "sales@ghareeb.example"
  const card: any = (await runTool(db as any, "propose_quotation", { customer: "Nile Pumps", email_to_customer: true, lines: line }, ceo)).proposal
  assert.deepEqual([card.customerId, card.sendTo, card.emailPicked], [1, ["info@nile.example"], true])
  const confirm = (proposal: any) => call(confirmRoute.POST as any, "POST", { proposal })
  // the person changes the customer to one with no saved address: refused, nothing saved, nothing sent to the first one
  const none = await confirm({ ...card, customerId: 4, customer: "منصور" })
  assert.equal(none.status, 400)
  assert.match(none.body.error, /No e-mail address is saved/)
  assert.equal(db.tables.sales_quotations.length, 0)
  // and to a new customer: refused too
  assert.equal((await confirm({ ...card, customerId: null, customer: "Sphinx Water", newCustomer: true })).status, 400)
  assert.equal(db.tables.sales_quotations.length, 0)
  // the 24-hour check runs again for the customer picked on the card
  db.tables.sales_quotations.push({ id: 90, quotation_number: "QT-2026-000090", customer_id: 5, customer_name: "Ghareeb Trading", subtotal: 1500, created_at: new Date().toISOString() })
  const dup = await confirm({ ...card, customerId: 5, customer: "Ghareeb Trading" })
  assert.equal(dup.status, 400)
  assert.match(dup.body.error, /QT-2026-000090/)
  assert.equal(db.tables.sales_quotations.length, 1)
  // changed to a customer with a saved address (and no same offer): saved under it and e-mailed to its own address
  db.tables.sales_quotations.length = 0
  db.tables.document_email_log = []
  db.tables.sales_quotation_items = []
  const sent: any[] = []
  const { docEmailDefaults } = await import("../email/document-email")
  Object.assign(docEmailDefaults, {
    env: { EMAIL_SMTP_USER: "erp@example.com", EMAIL_SMTP_PASS: "abcd efgh ijkl mnop", DOC_LINK_SECRET: "s".repeat(32), APP_BASE_URL: "https://erp.example.com" },
    transport: { send: async (m: any) => (sent.push(m), { messageId: "<m@t>" }) },
    toPdf: async () => Buffer.from("%PDF"),
    loadLogo: async () => null,
  })
  try {
    const ok = await confirm({ ...card, customerId: 5, customer: "Ghareeb", sendTo: ["info@nile.example"] })
    assert.equal(ok.status, 200, JSON.stringify(ok.body))
    assert.match(ok.body.message, /sales@ghareeb\.example/)
    assert.doesNotMatch(JSON.stringify(sent), /nile\.example/)
    assert.deepEqual([db.tables.sales_quotations.at(-1)!.customer_id, db.tables.sales_quotations.at(-1)!.customer_name], [5, "Ghareeb Trading"])
  } finally {
    for (const k of Object.keys(docEmailDefaults)) delete (docEmailDefaults as any)[k]
  }
})

test("PM6. questions (not cards) in both chats: the one party meant, or the closest names to ask about", async () => {
  const db = seed()
  assert.deepEqual(await oneParty(db as any, "customer", ["نايل بمبس"]), { id: 1, name: "Nile Pumps Co." })
  const two: any = await oneParty(db as any, "customer", ["Mansour"])
  assert.match(two.error, /منصور/)
  assert.match(two.error, /never guess/)
  assert.match(((await oneParty(db as any, "supplier", ["Sphinx"])) as any).error, /No supplier/)
})

test("PM7. the card has the search list and blocks Confirm until a customer / supplier is picked; both chats are told", () => {
  const card = src("components/ceo-chat/proposal-card.tsx")
  assert.match(card, /<PartyPicker/)
  assert.match(card, /partyCard && !party/)
  assert.match(card, /ceo\.pick-customer-first/)
  const picker = src("components/ceo-chat/party-picker.tsx")
  assert.match(picker, /shouldFilter=\{false\}/)
  assert.match(picker, /searchParties\(/)
  assert.match(picker, /"\/api\/customers" : "\/api\/suppliers"/)
  for (const f of ["app/api/ai/ceo-chat/route.ts", "app/api/ai/accountant-chat/route.ts"]) assert.match(src(f), /never guess a customer or supplier/)
  const i18n = src("lib/i18n-context.tsx")
  for (const k of ["ceo.pick-customer", "ceo.pick-not-sure-customer", "ceo.pick-keep-new", "ceo.pick-supplier-first"]) assert.equal(i18n.split(`"${k}":`).length - 1, 2, k)
})
