// Accountant home screen: all the wording (Arabic and English, from the owner-approved mockup) and the small pure helpers.
// No React and no heavy imports here, so the tests can load it on its own.
export type Lang = "ar" | "en"
export type ApMethod = "cash" | "cheque" | "bank_transfer" | "instapay"
export const AP_METHODS: ApMethod[] = ["bank_transfer", "cash", "cheque", "instapay"]

export type HomeBill = { invoiceId: number; number: string; supplier: string; supplierId?: number; lastMethod?: string; due: string; left: number; urgent: boolean; paidBefore: number }
export type HomePermit = { permitId: number; number: string; customer: string; soNumber: string; signedAt: string | null }
export type HomeSingle = { kind: "overdue_customer" | "invoice_ready"; key: string; urgency: number; data: any }

export type BillsProposal = { kind: "supplier_bills"; title: string; method: ApMethod; bills: { invoiceId: number; invoiceNumber: string; amount: number; paidBefore: number; key: string }[]; total: number }
export type PermitApproveProposal = { kind: "permit_approve"; title: string; permitId: number; number: string; customer: string }

const text = {
  greetMorning: ["صباح الخير", "Good morning"],
  greetEvening: ["مساء الخير", "Good evening"],
  langLabel: ["اللغة", "Language"],
  headlineSome: ["راجعتُ كل ما جدَّ منذ أمس وجهَّزتُ لك {n}. راجِع كل مهمة واضغط الزر الأزرق، فلا يُحفظ شيء قبل أن تضغط.", "I went through everything since yesterday and prepared {n} for you. Check each one and press the blue button. Nothing is saved until you do."],
  thingOne: ["مهمة واحدة", "1 thing"],
  thingMany: ["{n} مهام", "{n} things"],
  headlineNone: ["انتهت كل المهام التي جهَّزتُها. اسألني عن أي شيء.", "Everything I prepared is handled. Ask me anything."],
  pillLate: ["متأخرات العملاء", "Customers late"],
  pillBills: ["فواتير الموردين هذا الأسبوع", "Supplier bills this week"],
  pillCollected: ["المحصَّل اليوم", "Collected today"],
  currency: ["ج.م", "EGP"],
  loadFailed: ["تعذّر تحميل المهام. حاول مرة أخرى.", "Could not load your tasks. Try again."],
  retry: ["إعادة المحاولة", "Try again"],
  loading: ["جارٍ التحميل…", "Loading…"],
  askPlaceholder: ["اكتب ما تحتاجه بكلماتك", "Tell me what you need, in your own words"],
  send: ["إرسال", "Send"],
  tryLabel: ["جرِّب:", "Try:"],
  tryPermit: ["اعمل إذن تسليم لأمر البيع…", "Make a delivery permit for sales order…"],
  tryOwe: ["مَن أكثر العملاء مديونية؟", "Who owes us the most?"],
  tryStatement: ["كشف حساب عميل", "Statement for a customer"],
  trySales: ["مبيعات هذا الشهر", "Sales this month"],
  tryBills: ["ما فواتير الموردين المستحقة؟", "Which supplier bills are due?"],
  thinking: ["أفكّر…", "Thinking…"],
  chatFailed: ["تعذّر الرد الآن. حاول مرة أخرى.", "Could not answer now. Try again."],
  ready: ["جاهز لك", "Ready for you"],
  progress: ["تم {done} من {total}", "{done} of {total} done"],
  allDoneT: ["انتهيت من كل شيء الآن.", "All done for now."],
  allDoneS: ["سأخبرك عندما يصل شيء جديد.", "I will tell you when something new comes in."],
  later: ["لاحقاً", "Later"],
  laterH: ["لاحقاً اليوم", "Later today"],
  back: ["إرجاع", "Bring back"],
  doneH: ["تم اليوم", "Done today"],
  menu: ["فتح القائمة الكاملة", "Open the full menu"],
  openPage: ["فتح الصفحة الكاملة", "Open the full page"],
  cancel: ["إلغاء", "Cancel"],
  confirm: ["تأكيد", "Confirm"],
  tryAgain: ["إعادة المحاولة", "Retry"],
  // permits
  permitsTag: ["للاعتماد · راجِع كل إذن", "TO APPROVE · LOOK AT EACH ONE"],
  permitsTitle: ["عادت {n} أذون تسليم موقَّعة من السائقين", "{n} signed delivery permits are back from the drivers"],
  permitsTitleOne: ["عاد إذن تسليم موقَّع من السائق", "1 signed delivery permit is back from the driver"],
  permitsWhy: ["افتح الورقة الموقَّعة ثم اعتمد كل إذن على حدة. لا يوجد اعتماد للكل.", "Open the signed paper, then approve each permit on its own. There is no approve-all."],
  seePaper: ["عرض الورقة الموقَّعة", "See signed paper"],
  hidePaper: ["إخفاء الورقة", "Hide paper"],
  paperLoading: ["جارٍ تحميل الورقة…", "Loading the paper…"],
  paperNone: ["لا توجد ورقة موقَّعة لهذا الإذن.", "No signed paper for this permit."],
  paperFailed: ["تعذّر تحميل الورقة.", "Could not load the paper."],
  approve: ["اعتماد", "Approve"],
  approved: ["تم الاعتماد", "Approved"],
  approving: ["جارٍ الاعتماد…", "Approving…"],
  permitsDone: ["تم اعتماد الأذون الموقَّعة. أوامرها جاهزة للفوترة.", "Approved the signed permits. Their orders are ready to invoice."],
  permitDone: ["اعتُمد الإذن {n}.", "Approved permit {n}."],
  // bills
  billsTag: ["فواتير الموردين · {n}", "SUPPLIER BILLS · {n}"],
  billsTitle: ["{n} فاتورة مورد، منها {u} يجب سدادها الآن.", "{n} supplier bills. {u} need paying now."],
  billsTitleNone: ["{n} فاتورة مورد مستحقة خلال 30 يوماً، ولا شيء متأخر.", "{n} supplier bills due within 30 days. Nothing is late."],
  billsWhy: ["فاتورة واحدة في كل مرة: اختر الفاتورة، ثم طريقة الدفع، وأرفق إيصالها.", "One bill at a time: pick the bill, the way you pay, and attach its receipt."],
  dueToday: ["مستحقة اليوم", "Due today"],
  lateDays: ["متأخرة {n} أيام", "{n} days late"],
  lateOne: ["متأخرة يوماً واحداً", "1 day late"],
  dueOn: ["تستحق {d}", "Due {d}"],
  showMore: ["عرض {n} أخرى (لم تستحق بعد)", "Show {n} more (not due yet)"],
  hideMore: ["إخفاء غير المستحقة", "Hide the ones not due yet"],
  method: ["طريقة الدفع", "Pay by"],
  receipt: ["إيصال الدفع", "Payment receipt"],
  receiptNeeded: ["أرفق إيصال الدفع أولاً.", "Attach the payment receipt first."],
  receiptFailed: ["تعذّر رفع الإيصال.", "Could not upload the receipt."],
  payTick: ["حدِّد الفواتير المراد سدادها", "Tick the bills to pay"],
  pay: ["سداد {w} · {amount}", "Pay {w} · {amount}"],
  paying: ["جارٍ السداد…", "Paying…"],
  paidAll: ["سُدِّدت {w} للموردين ({amount}).", "Paid {w} to suppliers ({amount})."],
  paidSome: ["سُدِّد بعضها فقط. راجع القائمة أدناه.", "Only some were saved. Check the list below."],
  saved: ["تم الحفظ", "Saved"],
  failed: ["لم يُحفظ", "Not saved"],
  // late customer payments and orders to invoice: one card each, a row per customer / order
  tagOverdue: ["دفعات العملاء المتأخرة · {n}", "LATE CUSTOMER PAYMENTS · {n}"],
  tagInvoice: ["جاهز للفوترة · {n}", "READY TO INVOICE · {n}"],
  lateGroupTitle: ["عدد العملاء المتأخرين في السداد: {n}", "{n} customers are late paying"],
  lateGroupTitleOne: ["عميل واحد متأخر في السداد", "1 customer is late paying"],
  lateGroupWhy: ["اختر عميلاً لعرض التفاصيل. الأكثر تأخراً أولاً.", "Choose a customer to see the details. Most overdue first."],
  invoiceGroupTitle: ["أوامر بيع سُلِّمت وجاهزة للفوترة: {n}", "{n} sales orders are delivered and ready to invoice"],
  invoiceGroupTitleOne: ["أمر بيع واحد سُلِّم وجاهز للفوترة", "1 sales order is delivered and ready to invoice"],
  invoiceGroupWhy: ["اختر أمر بيع لعرض التفاصيل وتجهيز فاتورته.", "Choose a sales order to see the details and prepare its invoice."],
  daysLate: ["أيام التأخير: {n}", "{n} days late"],
  daysLateOne: ["أيام التأخير: {n}", "{n} day late"],
  showAllRows: ["عرض الكل ({n})", "Show all ({n})"],
  showFewerRows: ["عرض أقل", "Show fewer"],
  overdueWhy: ["عليهم {amount} عن {n} من الفواتير المتأخرة، أقدمها منذ {days} يوماً. أستطيع أن أعرض لك الفواتير المتأخرة.", "They owe {amount} on {n} late invoices, the oldest {days} days old. I can show you the late invoices."],
  owed: ["المستحق", "Owed"],
  oldestDue: ["أقدم استحقاق", "Oldest due"],
  invoicesN: ["الفواتير المتأخرة", "Late invoices"],
  overdueAsk: ["اعرض لي فواتير {c} المتأخرة", "Show me {c}'s late invoices"],
  overdueButton: ["عرض فواتيره المتأخرة", "Show their late invoices"],
  overdueRemind: ["إرسال تذكير", "Send a reminder"],
  overdueRemindAsk: ["جهِّز رسالة تذكير بالسداد إلى {c}", "Prepare a payment reminder for {c}"],
  invoiceWhy: ["أذون التسليم التالية بلا فاتورة بعد. أجهِّز الفاتورة بنفس أسعار الأمر.", "These delivery permits have no invoice yet. I prepare the invoice with the same prices as the order."],
  customer: ["العميل", "Customer"],
  permits: ["الأذون", "Permits"],
  invoiceAsk: ["اعمل فاتورة لأمر البيع {so}", "Make the invoice for {so}"],
  invoiceButton: ["تجهيز الفاتورة", "Prepare the invoice"],
  // the AI Assistant chat (full screen)
  assistantName: ["المساعد الذكي", "AI Assistant"],
  askBar: ["اسأل المساعد الذكي…", "Ask the AI Assistant…"],
  assistantHello: ["أهلاً! اكتب ما تحتاجه، أو أرفق صورة شيك أو مستند.", "Hi! Tell me what you need, or attach a cheque photo or a document."],
  close: ["إغلاق", "Close"],
  attach: ["إرفاق صورة أو ملف PDF", "Attach a photo or PDF"],
  attachMax: ["ثلاثة ملفات بحد أقصى في الرسالة.", "Three files at most per message."],
  uploading: ["جارٍ الرفع…", "Uploading…"],
  removeFile: ["إزالة الملف", "Remove the file"],
  fileFailed: ["تعذّر رفع الملف.", "Could not upload the file."],
  fileType: ["صور أو ملفات PDF فقط.", "Photos or PDF files only."],
  chooseFile: ["اختر صورة أو ملف", "Choose a photo or file"],
  noFile: ["لم يُختر ملف بعد", "No file chosen yet"],
  payDate: ["تاريخ الدفعة", "Payment date"],
  useChequeDate: ["تاريخ الشيك {d}", "Cheque date {d}"],
  receiptAttached: ["الملف المرفق في المحادثة هو الإيصال.", "The file you attached in the chat is the receipt."],
  emailEverything: ["كل مستندات الأمر: أمر البيع وفواتيره وفواتيره الإلكترونية وأذون التسليم الموقعة.", "Everything for this order: the sales order, its invoices, their e-invoices and the signed delivery permits."],
  receiptChange: ["أو اختر إيصالاً آخر:", "Or pick another receipt:"],
  reminderTo: ["إلى", "To"],
  notDueYet: ["لم يحل موعدها بعد", "not due yet"],
  total: ["الإجمالي", "Total"],
  // chat card
  cardNewPermit: ["إنشاء الإذن", "Make the permit"],
  cardInvoice: ["إصدار الفاتورة", "Make the invoice"],
  cardEmail: ["إرسال البريد", "Send the e-mail"],
  cardPay: ["تسجيل الدفعة", "Record the payment"],
  cardQty: ["الكمية", "Qty"],
  cardNotArrived: ["لم يُستلم بعد، فلن يدخل هذا الإذن:", "Not received yet, so left off this permit:"],
  cardDeliverTo: ["مكان التسليم:", "Deliver to:"],
  cardPermitNo: ["رقم الإذن:", "Permit no.:"],
  cardRecipient: ["المستلم:", "Recipient:"],
  tPermitNew: ["إذن تسليم جديد لأمر البيع {so}", "New delivery permit for {so}"],
  tPermitApprove: ["اعتماد إذن التسليم {n}", "Approve delivery permit {n}"],
  tInvoice: ["فاتورة لأمر البيع {so} عن أذون التسليم {n}", "Invoice {so} for delivery permits {n}"],
  tReminder: ["تذكير بالسداد إلى {c}", "Payment reminder to {c}"],
  tBills: ["سداد {w} للمورد ({n}) {m}", "Pay {w} to the supplier ({n}) by {m}"],
  genericError: ["حدث خطأ. حاول مرة أخرى.", "Something went wrong. Try again."],
  mBank_transfer: ["تحويل بنكي", "Bank transfer"],
  mCash: ["نقداً", "Cash"],
  mCheque: ["شيك", "Cheque"],
  mInstapay: ["إنستاباي", "InstaPay"],
  handledOverdue: ["تمت متابعة {c} بشأن المتأخرات.", "Followed up with {c} about what they owe."],
  handledInvoice: ["تمت معالجة أمر البيع {so}.", "Handled {so}."],
  // the CEO asks for a delivery permit (owner 2026-12-30)
  dprTag: ["طلب من المدير · إذن تسليم", "FROM THE CEO · DELIVERY PERMIT"],
  dprTitle: ["طلب المدير {n} أذون تسليم", "The CEO asked for {n} delivery permits"],
  dprTitleOne: ["طلب المدير إذن تسليم", "The CEO asked for a delivery permit"],
  dprWhy: ["اضغط «عمل الإذن»: تفتح نافذة إذن التسليم لأمر البيع بالأصناف المطلوبة. راجِعها ثم احفظ.", "Press Make the permit: the sales order's permit window opens with the asked items. Check them, then save."],
  dprMake: ["عمل الإذن", "Make the permit"],
  dprAlready: ["عُمل بالفعل", "Already made"],
  dprAlreadyConfirm: ["هل عُمل إذن التسليم لهذا الطلب بطريقة أخرى؟ سيُغلق الطلب.", "Was the permit for this request made another way? The request will be closed."],
  dprWanted: ["مطلوب قبل {d}", "Wanted by {d}"],
  dprFrom: ["من {who}", "From {who}"],
  dprClosed: ["أُغلق طلب إذن التسليم لأمر البيع {so}.", "Closed the delivery permit request for {so}."],
  dprFailed: ["تعذّر إغلاق الطلب. حاول مرة أخرى.", "Could not close the request. Try again."],
  dprNoPo: ["لا يوجد أمر شراء لهذا الصنف بعد", "Not on a purchase order yet"],
  dprOnPo: ["في انتظار الاستلام من {po}", "Waiting to be received on {po}"],
  dprNothingYet: ["لا يمكن عمل الإذن قبل وصول البضاعة. سيُفعَّل الزر عند استلامها.", "The permit can be made once the goods arrive. The button turns on when they are received."],
} as const

type Key = keyof typeof text
const build = (i: 0 | 1) => Object.fromEntries(Object.entries(text).map(([k, v]) => [k, v[i]])) as Record<Key, string>
export const COPY: Record<Lang, Record<Key, string>> = { ar: build(0), en: build(1) }

export const fill = (s: string, vars: Record<string, string | number>) => s.replace(/\{(\w+)\}/g, (_, k) => String(vars[k] ?? ""))

/** "1 bill" / Arabic: واحدة, فاتورتين, 3-10 فواتير, 11+ فاتورة. */
export function billsWord(n: number, lang: Lang): string {
  if (lang === "en") return n === 1 ? "1 bill" : `${n} bills`
  if (n === 1) return "فاتورة واحدة"
  if (n === 2) return "فاتورتين"
  return n >= 3 && n <= 10 ? `${num(n, "ar")} فواتير` : `${num(n, "ar")} فاتورة`
}

// ---- one card per action (owner request): the records of one kind share a card, never a card each
export type GroupId = "overdue" | "invoices"
export type HomeGroup = { id: GroupId; kind: HomeSingle["kind"]; items: HomeSingle[] }
const GROUP_OF: Record<HomeSingle["kind"], GroupId> = { overdue_customer: "overdue", invoice_ready: "invoices" }

/** The late customers and the orders to invoice, each as one group in the order given; an empty group is left out. */
export function groupSingles(singles: HomeSingle[]): HomeGroup[] {
  return (["overdue_customer", "invoice_ready"] as const)
    .map((kind) => ({ id: GROUP_OF[kind], kind, items: singles.filter((s) => s.kind === kind) }))
    .filter((g) => g.items.length > 0)
}

export function groupTitle(g: Pick<HomeGroup, "kind" | "items">, lang: Lang): string {
  const c = COPY[lang]
  const overdue = g.kind === "overdue_customer"
  if (g.items.length === 1) return overdue ? c.lateGroupTitleOne : c.invoiceGroupTitleOne
  return fill(overdue ? c.lateGroupTitle : c.invoiceGroupTitle, { n: num(g.items.length, lang) })
}

export const ROWS_CAP = 5

/** A grouped card lists 5 rows; the rest wait behind "Show all". */
export function foldRecords<T>(items: T[], showAll: boolean): { shown: T[]; hidden: number } {
  if (showAll || items.length <= ROWS_CAP) return { shown: items, hidden: 0 }
  return { shown: items.slice(0, ROWS_CAP), hidden: items.length - ROWS_CAP }
}

/** Records gone after a reload were handled (the assistant's card was confirmed): the "Done today" lines for them. */
export function goneEntries(prev: HomeSingle[], next: HomeSingle[]): DoneEntry[] {
  return prev
    .filter((s) => !next.some((x) => x.key === s.key))
    .map((s) => ({
      id: `single-${s.key}`,
      unit: GROUP_OF[s.kind],
      kind: s.kind === "overdue_customer" ? ("overdue" as const) : ("invoice" as const),
      name: s.kind === "overdue_customer" ? s.data?.customer : s.data?.soNumber,
    }))
}

/** The urgent bills (late or due today) start ticked. */
/** One bill per payment (owner, 2026-12-12): the first urgent bill is chosen, else none. */
export const pretick = (bills: { invoiceId: number; urgent: boolean }[]): Set<number> => {
  const first = bills.find((b) => b.urgent)
  return new Set(first ? [first.invoiceId] : [])
}

/** Digits follow the home language (Arabic-Indic in Arabic), like the amounts. */
export const num = (n: number, lang: Lang) => n.toLocaleString(lang === "ar" ? "ar-EG" : "en-US")
/** An amount with the currency, in the home language (never the app's own language). */
export const fmtMoney = (n: number, lang: Lang, digits = 2) => `${Number(n).toLocaleString(lang === "ar" ? "ar-EG" : "en-US", { maximumFractionDigits: digits })} ${COPY[lang].currency}`
export const methodLabel = (m: ApMethod, lang: Lang) => COPY[lang][({ bank_transfer: "mBank_transfer", cash: "mCash", cheque: "mCheque", instapay: "mInstapay" } as const)[m]]

const money = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** The method to pre-select: the one last used when every ticked bill agrees on it, else a bank transfer (as the assistant does). */
export function defaultMethod(bills: HomeBill[], ticked: Set<number>): ApMethod {
  const last = bills.filter((b) => ticked.has(b.invoiceId)).map((b) => b.lastMethod || "")
  const same = last.length && last.every((m) => m && m === last[0]) ? last[0] : ""
  return (AP_METHODS as string[]).includes(same) ? (same as ApMethod) : "bank_transfer"
}

/** A card key the confirm route accepts (CARD_KEY = /^chat-[a-z0-9-]{6,60}$/), one per bill. */
export const newBillKey = () => `chat-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 12)}`

/** One supplier_bills proposal for the ticked bills, each paid in full (what is left). */
export function billsProposal(bills: HomeBill[], ticked: Set<number>, method: ApMethod, title: string, keyFor: (b: HomeBill) => string = newBillKey): BillsProposal {
  const chosen = bills.filter((b) => ticked.has(b.invoiceId))
  return {
    kind: "supplier_bills",
    title,
    method,
    bills: chosen.map((b) => ({ invoiceId: b.invoiceId, invoiceNumber: b.number, amount: b.left, paidBefore: b.paidBefore, key: keyFor(b) })),
    total: money(chosen.reduce((s, b) => s + b.left, 0)),
  }
}

export function permitApproveProposal(p: HomePermit, verb: string): PermitApproveProposal {
  return { kind: "permit_approve", title: `${verb} ${p.number}${p.customer ? ` (${p.customer})` : ""}`, permitId: p.permitId, number: p.number, customer: p.customer }
}

// ---- storage (always try/catch: a private window or blocked site data must not break the screen)
type Store = { getItem(k: string): string | null; setItem(k: string, v: string): void }
export const LANG_KEY = "mm-acct-home-lang"
export const laterKey = (day: string) => `mm-acct-home-later-${day}`

export function readLang(store: Store | null): Lang {
  try {
    return store?.getItem(LANG_KEY) === "en" ? "en" : "ar"
  } catch {
    return "ar"
  }
}
export function writeLang(store: Store | null, lang: Lang) {
  try {
    store?.setItem(LANG_KEY, lang)
  } catch {
    /* nothing to do */
  }
}
export function readLater(store: Store | null, day: string): string[] {
  try {
    const v = JSON.parse(store?.getItem(laterKey(day)) || "[]")
    return Array.isArray(v) ? v.filter((x) => typeof x === "string") : []
  } catch {
    return []
  }
}
export function writeLater(store: Store | null, day: string, keys: string[]) {
  try {
    store?.setItem(laterKey(day), JSON.stringify(keys))
  } catch {
    /* nothing to do */
  }
}

/** Today as YYYY-MM-DD in Cairo (where the business is), so "today" flips at local midnight. */
export const cairoDay = (now = new Date()) => new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo", year: "numeric", month: "2-digit", day: "2-digit" }).format(now)

// ---- what was handled today: survives a reload of the cards and of the page (one list per day)
export type DoneEntry = { id: string; unit: string; kind: "permit" | "paid" | "overdue" | "invoice" | "dp-request"; n?: number; total?: number; name?: string }
export const doneKey = (day: string) => `mm-acct-home-done-${day}`
export function readDone(store: Store | null, day: string): DoneEntry[] {
  try {
    const v = JSON.parse(store?.getItem(doneKey(day)) || "[]")
    return Array.isArray(v) ? v.filter((e) => e && typeof e.id === "string" && typeof e.unit === "string" && ["permit", "paid", "overdue", "invoice", "dp-request"].includes(e.kind)) : []
  } catch {
    return []
  }
}
export function writeDone(store: Store | null, day: string, entries: DoneEntry[]) {
  try {
    store?.setItem(doneKey(day), JSON.stringify(entries))
  } catch {
    /* nothing to do */
  }
}
/** The "Done today" line, written in the language shown now. */
export function doneText(e: DoneEntry, lang: Lang): string {
  const c = COPY[lang]
  if (e.kind === "permit") return fill(c.permitDone, { n: e.name || "" })
  if (e.kind === "paid") return fill(c.paidAll, { w: billsWord(e.n || 0, lang), amount: fmtMoney(e.total || 0, lang, 0) })
  if (e.kind === "overdue") return fill(c.handledOverdue, { c: e.name || "" })
  if (e.kind === "dp-request") return fill(c.dprClosed, { so: e.name || "" })
  return fill(c.handledInvoice, { so: e.name || "" })
}
/** Progress: units handled and no longer open count as done; total = done + still open + parked for later. */
export function progressOf(handledUnits: string[], openUnits: string[], laterUnits: string[]) {
  const open = new Set(openUnits)
  const later = new Set(laterUnits)
  const done = new Set(handledUnits.filter((u) => u && !open.has(u) && !later.has(u))).size
  return { done, left: open.size, later: later.size, total: done + open.size + later.size }
}

/** A chat card's title in the screen's language (the server's title is English, for the model). Kinds from the shared CEO tools keep their own. */
export function cardTitle(p: any, lang: Lang): string {
  const c = COPY[lang]
  const who = (name: unknown) => (name ? ` (${String(name)})` : "")
  switch (p?.kind) {
    case "delivery_permit":
      return fill(c.tPermitNew, { so: p.soNumber }) + who(p.customer)
    case "permit_approve":
      return fill(c.tPermitApprove, { n: p.number }) + who(p.customer)
    case "invoice_from_delivery":
      return fill(c.tInvoice, { so: p.soNumber, n: (p.permitNumbers || []).join(", ") })
    case "payment_reminder":
      return fill(c.tReminder, { c: p.customer })
    case "supplier_bills":
      return fill(c.tBills, { w: billsWord((p.bills || []).length, lang), n: (p.bills || []).map((b: any) => b.invoiceNumber).join(", "), m: methodLabel(p.method, lang) })
    default:
      return String(p?.title ?? "")
  }
}

// ---- the CEO's delivery permit requests (owner 2026-12-30): those shown today that are no longer open were handled
export type HomeDpRequest = { requestId: number; soId: number; soNumber: string; customerName: string; items: { soItemId: number; name: string; quantity: number; ready?: boolean; waitingOnPos?: string[] }[]; note: string | null; wantedDate: string | null; requestedBy: string | null }
export const dprSeenKey = (day: string) => `mm-acct-home-dpr-${day}`
/** Requests seen open earlier today (kept per day) that are gone now: the permit was saved, or the request closed. */
export function closedRequests(seen: { id: number; so: string }[], open: HomeDpRequest[]): DoneEntry[] {
  const still = new Set(open.map((r) => r.requestId))
  return seen.filter((s) => !still.has(s.id)).map((s) => ({ id: `dpr-${s.id}`, unit: "dp-requests", kind: "dp-request" as const, name: s.so }))
}
