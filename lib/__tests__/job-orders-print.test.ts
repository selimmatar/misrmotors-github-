// Maintenance job orders A1: the printable A5 job-slip booklet (CEO/admin only, one page per MH number, no prices).
import test from "node:test"
import assert from "node:assert/strict"
import { useDb } from "./route-harness"
import { FakeDb } from "./fake-db"
import { jobSlipBookletHtml } from "../job-orders/slip-print-html"

const LOGO = "data:image/png;base64,AAAA"
const pagesOf = (html: string) => html.split('<section class="a5"').length - 1

test("one page per number, MH-0121 to MH-0123", () => {
  const html = jobSlipBookletHtml({ from: 121, to: 123, logoDataUri: LOGO })
  assert.equal(pagesOf(html), 3)
  for (const n of ["MH-0121", "MH-0122", "MH-0123"]) assert.ok(html.includes(n), n)
  assert.ok(!html.includes("MH-0120") && !html.includes("MH-0124"))
})

test("every page has the company name and the logo", () => {
  const html = jobSlipBookletHtml({ from: 121, to: 123, logoDataUri: LOGO })
  const pages = html.split('<section class="a5"').slice(1)
  assert.equal(pages.length, 3)
  for (const p of pages) {
    assert.ok(p.includes("شركة مصر للمحركات"))
    assert.ok(p.includes("<img"))
  }
})

test("the slip has the approved rows and no prices", () => {
  const html = jobSlipBookletHtml({ from: 1, to: 1, logoDataUri: LOGO })
  for (const w of ["رقم الطلب", "التاريخ", "العميل", "الفرع", "الماكينة", "الفنيون", "قريب", "متوسط", "بعيد", "خارج القاهرة", "العطل الذي وُجد", "الأعمال التي تمت", "تم الإصلاح", "يحتاج قطع غيار", "يحتاج زيارة أخرى"])
    assert.ok(html.includes(w), w)
  assert.ok(html.includes("MH-0001"))
  // no price column or field, and (owner, 2026-12-24) no printed reminder about prices either
  assert.ok(!/سعر|price|قيمة|إجمالي|ضريبة/i.test(html))
  assert.equal((html.match(/أسعار/g) || []).length, 0)
})

// owner 2026-12-30: the layout stays as it was; the technicians line takes the space the area boxes leave, the
// customer and the site are the same width, and the two big boxes are the same size with lines right under the titles
test("the slip layout: wider technicians line beside the area, customer and site half each, two equal lined boxes", () => {
  const html = jobSlipBookletHtml({ from: 1, to: 1, logoDataUri: LOGO })
  const page = html.split('<section class="a5"')[1]
  assert.match(page, /<div class="g2">\s*<div class="c"><b>العميل:<\/b><span class="l"><\/span><\/div>\s*<div class="c"><b>الفرع\/الموقع:<\/b>/)
  assert.match(page, /<div class="tr">\s*<div class="c"><b>الفنيون:<\/b><span class="l"><\/span><\/div>\s*<div class="c"><b>المنطقة:/) // same row
  assert.match(html, /\.a5 \.tr \.c:first-child\{flex:1;/) // the technicians line stretches
  assert.match(html, /\.a5 \.tr \.c:last-child\{flex:none\}/) // the area boxes keep their own width
  assert.match(page, /<div class="w w1"><b>العطل الذي وُجد:<\/b><\/div>\s*<div class="w w2"><b>الأعمال التي تمت:<\/b><\/div>/)
  assert.match(html, /\.a5 \.w\{flex:1;[^}]*background-position:0 6\.5mm\}/) // equal boxes; the first line sits under the title
  assert.match(html, /\.a5 \.w b\{display:block;height:6\.5mm;/)
  assert.ok(!/flex:5|flex:8/.test(html))
})

const make = () => new FakeDb({ company_settings: [{ setting_key: "job_orders_live", setting_value: "true" }] }) as any
const get = async (qs: string, roles?: string) => {
  const { GET } = await import("../../app/api/job-orders/booklets/print/route")
  return GET(new Request(`http://test.local/api/job-orders/booklets/print${qs}`, { headers: roles !== undefined ? { "x-mm-roles": roles } : {} }))
}

test("route: CEO gets the pages; logo is embedded", async () => {
  useDb(make())
  const realFetch = globalThis.fetch
  globalThis.fetch = (async () => new Response(new Uint8Array([1, 2, 3]))) as any
  try {
    const res = await get("?from=121&to=123", "ceo")
    assert.equal(res.status, 200)
    assert.match(res.headers.get("content-type") || "", /text\/html/)
    const html = await res.text()
    assert.equal(pagesOf(html), 3)
    assert.ok(html.includes("data:image/png;base64,"))
  } finally {
    globalThis.fetch = realFetch
  }
})

test("route: more than 200 pages is 400", async () => {
  useDb(make())
  assert.equal((await get("?from=1&to=201", "admin")).status, 400)
  assert.equal((await get("?from=1&to=200", "admin")).status, 200)
})

test("route: bad numbers are 400", async () => {
  useDb(make())
  for (const qs of ["", "?from=1", "?from=0&to=5", "?from=5&to=3", "?from=a&to=3", "?from=1.5&to=3", "?from=-1&to=3"])
    assert.equal((await get(qs, "ceo")).status, 400, qs)
})

test("route: maintenance and others are refused even when live", async () => {
  useDb(make())
  assert.equal((await get("?from=1&to=2", "maintenance")).status, 403)
  assert.equal((await get("?from=1&to=2", "sales")).status, 403)
  assert.equal((await get("?from=1&to=2")).status, 403)
})

test("route: refused (404) while the module is dark", async () => {
  useDb(new FakeDb({ company_settings: [] }) as any)
  assert.equal((await get("?from=1&to=2", "maintenance")).status, 404)
})

test("booklet print form: on the upload links page (CEO/admin only), not on the job orders screen", async () => {
  const fs = await import("node:fs")
  const read = (f: string) => fs.readFileSync(`${process.env.REPO_ROOT}/${f}`, "utf8")
  // job slips are printed per worker; this form prints only the purchase-slip booklet (owner, 2026-12-27)
  assert.ok(read("components/job-orders/worker-slip-booklets.tsx").includes("/api/job-orders/booklets/print?from="))
  assert.ok(read("components/job-orders/booklet-print.tsx").includes("/api/job-orders/booklets/purchase?from="))
  assert.ok(read("components/modules/maintenance-workers-module.tsx").includes("<BookletPrint />"))
  assert.ok(!read("components/modules/job-orders-module.tsx").includes("BookletPrint"))
  const { ROLE_MODULES } = await import("../../components/layout/nav-config")
  const who = Object.entries(ROLE_MODULES).filter(([, items]) => items.some((i) => i.id === "maintenance-workers")).map(([r]) => r).sort()
  assert.deepEqual(who, ["admin", "ceo"])
})

test("final fix 7: the job number box is left to right, JOB- first and the blank line after it", () => {
  const html = jobSlipBookletHtml({ from: 1, to: 1, logoDataUri: LOGO })
  const cell = html.match(/<div class="c"><b>رقم الطلب:<\/b>([\s\S]*?)<\/div>/)![1]
  assert.match(cell, /^\s*<span class="jn" dir="ltr"><i>JOB-<\/i><span class="l"><\/span><\/span>\s*$/)
  assert.match(html, /\.a5 \.jn\{[^}]*display:inline-flex[^}]*\}/)
})

test("initials: chosen letters replace MH on every page; default stays MH", () => {
  const html = jobSlipBookletHtml({ from: 7, to: 8, logoDataUri: LOGO, prefix: "AH" })
  for (const n of ["AH-0007", "AH-0008"]) assert.ok(html.includes(n), n)
  assert.ok(!html.includes("MH-"))
  assert.ok(jobSlipBookletHtml({ from: 7, to: 7, logoDataUri: LOGO }).includes("MH-0007"))
})

test("route: initials are 1 to 4 English letters, upper-cased; anything else is 400", async () => {
  useDb(make())
  const res = await get("?from=1&to=1&prefix=ak", "ceo")
  assert.equal(res.status, 200)
  assert.ok((await res.text()).includes("AK-0001"))
  assert.ok((await (await get("?from=1&to=1", "ceo")).text()).includes("MH-0001"))
  for (const p of ["A1", "ABCDE", "<b>", "أ", "A-B"]) assert.equal((await get(`?from=1&to=1&prefix=${encodeURIComponent(p)}`, "ceo")).status, 400, p)
})

test("print: the worker's letters are sent as prefix from the per-worker booklets; the free-numbering job-slip print is gone", async () => {
  const fs = await import("node:fs")
  const read = (f: string) => fs.readFileSync(`${process.env.REPO_ROOT}/${f}`, "utf8")
  assert.ok(read("components/job-orders/worker-slip-booklets.tsx").includes("&prefix="))
  const form = read("components/job-orders/booklet-print.tsx")
  assert.ok(!form.includes("/api/job-orders/booklets/print"))
  assert.ok(!form.includes("&prefix="))
})
