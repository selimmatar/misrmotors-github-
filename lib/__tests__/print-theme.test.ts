// Shared print theme (PR 5, "Plain modern"): PRINT_CSS and the three markup helpers. The helpers never escape (callers pass
// trusted, already-escaped HTML) and never add text; the stylesheet is black, white and greys only.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { PRINT_CSS, PRINT_HEADER_SCRIPT, PRINT_ROWS_SCRIPT, printHeader, docTitle, infoBox } from "../print/print-theme"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const strip = (h: string) => h.replace(/<[^>]*>/g, "").replace(/\s+/g, "")
const ARABIC = /[؀-ۿ]/

test("PT1 PRINT_CSS loads IBM Plex Sans Arabic first, with the Noto Naskh fallback", () => {
  assert.ok(
    PRINT_CSS.trimStart().startsWith(
      "@import url('https://fonts.googleapis.com/css2?family=IBM+Plex+Sans+Arabic:wght@400;500;600;700&family=Noto+Naskh+Arabic:wght@400;700&display=swap');",
    ),
  )
  assert.ok(PRINT_CSS.includes("font-family: 'IBM Plex Sans Arabic', 'Noto Naskh Arabic', Arial, Tahoma, sans-serif"))
})

test("PT2 page and pagination rules", () => {
  // no room for the browser's own header and footer line; the top and bottom space repeats on every page (owner 2027-01-02)
  assert.ok(PRINT_CSS.includes("@page { size: A4; margin: 0 15mm; }"))
  assert.ok(PRINT_CSS.includes("@media print { body { padding-top: 15mm !important; padding-bottom: 15mm !important; box-decoration-break: clone; -webkit-box-decoration-break: clone; } }"))
  assert.ok(PRINT_CSS.includes("thead { display: table-header-group; }"))
  assert.match(PRINT_CSS, /tr \{[^}]*break-inside: avoid; page-break-inside: avoid/)
  assert.match(PRINT_CSS, /@media print \{[^}]*\.no-print \{ display: none !important; \}/)
  assert.match(PRINT_CSS, /\.pm-title \.doc-title \{[^}]*font-size: 34px/)
  assert.match(PRINT_CSS, /\.pm-num, \.pm-table \.currency-col \{[^}]*text-align: end;[^}]*font-variant-numeric: tabular-nums/)
})

test("PT3 nothing but black, white and greys", () => {
  const hexes = PRINT_CSS.match(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi) || []
  assert.ok(hexes.length > 0)
  for (const h of hexes) {
    const v = h.slice(1)
    const [r, g, b] = v.length === 3 ? [v[0], v[1], v[2]] : [v.slice(0, 2), v.slice(2, 4), v.slice(4, 6)]
    assert.ok(r.toLowerCase() === g.toLowerCase() && g.toLowerCase() === b.toLowerCase(), `${h} is not a grey`)
  }
  assert.doesNotMatch(PRINT_CSS, /\b(rgb|rgba|hsl)\(|\b(red|blue|green|navy|orange|yellow|purple)\b/i)
  const allowed = new Set(["#fff", "#ffffff", "white", "none", "none !important", "transparent"])
  for (const m of PRINT_CSS.matchAll(/background(?:-color)?\s*:\s*([^;}]+)/g)) {
    assert.ok(allowed.has(m[1].trim().toLowerCase()), `background value "${m[1].trim()}" is not allowed`)
  }
})

test("PT4 no decoration, no generated text, logical properties only", () => {
  // `order` is matched as a property name: "border:" must not count, so the character before it may not be a word character or "-"
  assert.doesNotMatch(
    PRINT_CSS,
    /text-transform|(^|[^-])content\s*:|border-radius|box-shadow|gradient|nth-child|(^|[^-\w])order\s*:|-reverse|float\s*:/,
  )
  assert.doesNotMatch(
    PRINT_CSS,
    /(margin|padding|border)-(left|right)|text-align:\s*(left|right)|(^|[\s;{])(left|right)\s*:/,
  )
  assert.doesNotMatch(PRINT_CSS, ARABIC)
})

test("PT5 the totals block is overridden, not reproduced", () => {
  assert.match(PRINT_CSS, /body \.totals-block[^{]*\{[^}]*border: 0 !important/)
  assert.match(PRINT_CSS, /body \.totals-block \*[^{]*\{[^}]*color: #000 !important/)
  assert.ok(!PRINT_CSS.includes('class="totals-block"'))
})

test("PT6 printHeader keeps the input order and adds no text", () => {
  const h = printHeader({
    logoHtml: '<img src="x">',
    company: { nameAr: "A1", nameEn: "B2", detailsHtml: "<div>C3</div>" },
    taxInfo: "D4",
  })
  assert.ok(h.startsWith('<header class="pm-header">'))
  const order = ['<img src="x">', 'pm-name-ar">A1<', 'pm-name-en" dir="ltr">B2<', "<div>C3</div>", 'pm-tax">D4<'].map((s) => h.indexOf(s))
  assert.ok(order.every((i) => i >= 0), "every input appears")
  for (let i = 1; i < order.length; i++) assert.ok(order[i] > order[i - 1], "inputs keep their order")
  assert.equal(strip(h), "A1B2C3D4")
  const bare = printHeader({ logoHtml: "", company: { nameAr: "A1", detailsHtml: "<div>C3</div>" } })
  assert.ok(!bare.includes("pm-tax") && !bare.includes("pm-name-en"))
  const pre = printHeader({ logoHtml: "", company: { nameAr: "&lt;x&gt;", detailsHtml: "" } })
  assert.ok(pre.includes("&lt;x&gt;") && !pre.includes("&amp;lt;"), "already-escaped input is not escaped again")
})

test("PT7 docTitle keeps the pinned doc-title markup", () => {
  const t = docTitle({ titleAr: "T" })
  assert.ok(t.includes('<div class="doc-title">T</div>'))
  assert.ok(!t.includes("pm-title-no") && !t.includes("pm-title-note"))
  const full = docTitle({ titleAr: "T", noteHtml: "N", numberLabel: "L:", number: "9" })
  assert.equal(strip(full), "TNL:9")
  const idx = ['doc-title">T<', "pm-title-note", 'pm-title-no"', "L:", ">9<"].map((s) => full.indexOf(s))
  assert.ok(idx.every((i) => i >= 0))
  for (let i = 1; i < idx.length; i++) assert.ok(idx[i] > idx[i - 1], "title, note, label, number in that order")
})

test("PT8 infoBox skips empty rows and keeps label-before-value order", () => {
  const b = infoBox("Head", [["L1", "V1"], null, false, undefined, ["L2", "V2", true]])
  assert.equal(strip(b), "HeadL1V1L2V2")
  // `class="pm-fields"` is the container, so the field divs are counted by what follows the class name
  assert.equal((b.match(/class="pm-field(?=[" ])/g) || []).length, 2)
  assert.equal((b.match(/pm-field-wide/g) || []).length, 1)
  assert.ok(!infoBox("", [["L", "V"]]).includes("pm-info-title"))
})

test("PT9 the module stands alone", () => {
  const src = fs.readFileSync(path.join(REPO, "lib/print/print-theme.ts"), "utf8")
  assert.doesNotMatch(src, /^import /m)
  assert.doesNotMatch(src, ARABIC)
})

test("PT10 numbers and money in table cells never break mid-figure", () => {
  // overflow-wrap: anywhere keeps long text from overflowing, but it would also split "1,524,944.28" across lines
  assert.match(PRINT_CSS, /\.pm-table td\.pm-num, \.pm-table td\.currency-col \{[^}]*white-space: nowrap;[^}]*overflow-wrap: normal;/)
})

test("PT11 long words wrap only when they cannot fit, never mid-word by default", () => {
  // overflow-wrap: anywhere also shrinks a column's minimum width, so the table split "Outsourced" into "Outso/urced"
  assert.match(PRINT_CSS, /\.pm-table td \{[^}]*overflow-wrap: break-word;/)
  assert.doesNotMatch(PRINT_CSS, /\.pm-table td \{[^}]*overflow-wrap: anywhere/)
})

test("PT12 totals money column lines up with the item table's money columns", () => {
  // The totals box is 60% wide; 40% of it is the 24% each money column takes in the item table
  assert.match(PRINT_CSS, /body \.totals-block td\.currency-col \{[^}]*width: 40%;/)
})

test("PT13 sales order money headings sit over their figures", () => {
  const src = fs.readFileSync(path.join(REPO, "lib/so-print-html.ts"), "utf8")
  assert.match(src, /<th class="pm-center"[^>]*>م<\/th>/)
  assert.match(src, /<th class="pm-center"[^>]*>الكمية<\/th>/)
  assert.match(src, /<th class="pm-num"[^>]*>سعر الوحدة \(جنيه\)<\/th>/)
  assert.match(src, /<th class="pm-num"[^>]*>القيمة \(جنيه\)<\/th>/)
})

test("PT14 work order fields sit in the shared field grid, not one long column", () => {
  const src = fs.readFileSync(path.join(REPO, "app/api/maintenance/work-orders/[id]/pdf/route.ts"), "utf8")
  assert.equal((src.match(/<div class="pm-fields">/g) || []).length, 3)
})

test("PT15 missing-items unit cost stays on one line", () => {
  const src = fs.readFileSync(path.join(REPO, "lib/missing-items-html.ts"), "utf8")
  assert.match(src, /<td class="mi-cost">/)
  assert.match(src, /\.mi-cost \{[^}]*white-space: nowrap;/)
})

test("PT16 no printable splits money into a piastre (قرش) column", () => {
  for (const f of ["lib/so-print-html.ts", "components/quotation/quotation-preview-dialog.tsx", "app/api/invoices/ar/[id]/pdf/route.ts", "components/sales-order/edit-approved-order-dialog.tsx", "components/sales-quotation/approve-convert-quotation-dialog.tsx"]) {
    const src = fs.readFileSync(path.join(REPO, f), "utf8")
    assert.doesNotMatch(src, /قرش|Qirsh|moneyCells\(/, f)
  }
})

test("PT17 the work order report has an on-screen print button that is hidden on paper", () => {
  const src = fs.readFileSync(path.join(REPO, "app/api/maintenance/work-orders/[id]/pdf/route.ts"), "utf8")
  assert.match(src, /<button class="print-button no-print" onclick="window\.print\(\)">/)
})

test("PT-H1. bigger logo and English name; the English name has no trailing dot and keeps left-to-right order", () => {
  assert.match(PRINT_CSS, /\.pm-brand img \{ block-size: 110px;/)
  assert.match(PRINT_CSS, /\.pm-name-en \{ font-size: 14px;/)
  assert.match(printHeader({ logoHtml: "", company: { nameEn: "X", detailsHtml: "" } }), /class="pm-name-en" dir="ltr">X</)
  const root = process.env.REPO_ROOT || process.cwd()
  const settings = fs.readFileSync(path.join(root, "lib/company-settings.ts"), "utf8")
  assert.ok(!settings.includes("Misr Motors Co."), "no dot after Co")
})

test("PT-H2. every printable repeats the company header on each page", () => {
  assert.ok(PRINT_ROWS_SCRIPT.startsWith(PRINT_HEADER_SCRIPT), "the rows script carries the header script")
  assert.match(PRINT_HEADER_SCRIPT, /createTHead\(\)/)
  assert.match(PRINT_CSS, /table\.pm-page > tbody > tr \{ break-inside: auto;/)
  const root = process.env.REPO_ROOT || process.cwd()
  const files = [
    "app/api/delivery-permits/pdf/route.ts", "app/api/po-requests/pdf/route.ts", "app/api/quotations/generate/route.ts",
    "app/api/purchase-orders/pdf/route.ts", "app/api/invoices/ap/[id]/[invoiceId]/pdf/route.ts", "app/api/invoices/ap/[id]/pdf/route.ts",
    "app/api/invoices/ar/[id]/[invoiceId]/pdf/route.ts", "app/api/invoices/ar/[id]/pdf/route.ts",
    "app/api/maintenance/work-orders/[id]/pdf/route.ts", "lib/so-print-html.ts", "components/quotation/quotation-preview-dialog.tsx",
  ]
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), "utf8")
    assert.ok(src.includes("printHeader("), f)
    assert.ok(/PRINT_(ROWS|HEADER)_SCRIPT\}/.test(src), `${f} has no header script`)
  }
})

test("PT-H2. the delivery permit's received-quantity box is big enough to write in; logos are bigger on every printable", () => {
  const dp = fs.readFileSync(path.join(REPO, "app/api/delivery-permits/pdf/route.ts"), "utf8")
  assert.match(dp, /\.pm-recv \{ display: inline-block; inline-size: 52px; block-size: 40px;/)
  for (const f of ["app/api/invoices/ap/[id]/[invoiceId]/pdf/route.ts", "app/api/invoices/ar/[id]/[invoiceId]/pdf/route.ts"]) {
    assert.match(fs.readFileSync(path.join(REPO, f), "utf8"), /\.logo \{ max-height: 110px;/, f)
  }
})

test("PT9 no printed paper leaves room for the browser's own header and footer line (owner 2027-01-02)", () => {
  const { pageCss } = require("../print/print-theme")
  assert.equal(pageCss("A5", "10mm", "12mm", "14mm"), "@page { size: A5; margin: 0 12mm; }\n@media print { body { padding-top: 10mm !important; padding-bottom: 14mm !important; box-decoration-break: clone; -webkit-box-decoration-break: clone; } }")
  const root = process.env.REPO_ROOT || process.cwd()
  const files: string[] = []
  const walk = (dir: string) => {
    for (const e of fs.readdirSync(path.join(root, dir), { withFileTypes: true })) {
      const rel = path.join(dir, e.name)
      if (e.isDirectory()) { if (e.name !== "__tests__" && e.name !== "node_modules") walk(rel) }
      else if (/\.(ts|tsx)$/.test(e.name)) files.push(rel)
    }
  }
  for (const d of ["app", "lib", "components"]) walk(d)
  const bad: string[] = []
  for (const f of files) {
    const src = fs.readFileSync(path.join(root, f), "utf8")
    for (const m of src.matchAll(/@page\s*\{[^}]*\}/g)) {
      const margin = /margin:\s*([^;}]+)/.exec(m[0])?.[1]?.trim() || ""
      const parts = margin.split(/\s+/)
      // allowed: margin 0, or "0 <side>" (top and bottom zero)
      const ok = margin === "0" || (parts.length === 2 && parts[0] === "0") || m[0].includes("${")
      if (!ok) bad.push(`${f}: ${m[0]}`)
    }
  }
  assert.deepEqual(bad, [], "each @page keeps its top and bottom margin at 0 (use pageCss)")
})

test("PT10 no service keeps the old one-column CEO check (it read users.id and the single role; lib/auth/ceo-login.ts is the right one)", () => {
  const root = process.env.REPO_ROOT || process.cwd()
  for (const f of ["app/api/maintenance/work-orders/route.ts", "app/api/maintenance/reports/route.ts", "app/api/hr/compensation/route.ts", "app/api/hr/salary-payments/route.ts"]) {
    const src = fs.readFileSync(path.join(root, f), "utf8")
    assert.doesNotMatch(src, /userData\?\.role !== "ceo"/, f)
  }
})
