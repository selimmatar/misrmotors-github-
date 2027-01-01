// Turns one of the app's print pages into a PDF, for "Send to customer" (owner request 2026-11-27). A headless Chromium
// opens the page by its signed link (lib/doc-links.ts) so it prints exactly what staff print, with the logo and fonts,
// and saves it as A4 PDF with the page's own print settings (the company header repeats on every page).
// On Vercel: @sparticuz/chromium. Elsewhere (local runs): PDF_CHROME_PATH, else the usual Chromium locations.
import { existsSync } from "node:fs"

export type UrlToPdf = (url: string) => Promise<Buffer>

const LOCAL_CHROME = ["/opt/pw-browsers/chromium", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/usr/bin/google-chrome"]

async function launch() {
  const puppeteer = (await import("puppeteer-core")).default
  if (process.env.VERCEL || process.env.AWS_LAMBDA_FUNCTION_NAME) {
    const chromium = (await import("@sparticuz/chromium")).default
    return puppeteer.launch({ args: chromium.args, executablePath: await chromium.executablePath(), headless: true })
  }
  const path = process.env.PDF_CHROME_PATH || LOCAL_CHROME.find((p) => existsSync(p))
  if (!path) throw new Error("No Chromium found to make the PDF (set PDF_CHROME_PATH)")
  return puppeteer.launch({ executablePath: path, headless: true, args: ["--no-sandbox"] })
}

/** The page at `url` as an A4 PDF. Throws when the page does not open or is not a document. */
export const urlToPdf: UrlToPdf = async (url) => {
  const browser = await launch()
  try {
    const page = await browser.newPage()
    const res = await page.goto(url, { waitUntil: "networkidle0", timeout: 45_000 })
    if (!res || !res.ok()) throw new Error(`The document page did not open (${res ? res.status() : "no answer"})`)
    await page.evaluate(() => (document as any).fonts?.ready)
    const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true })
    return Buffer.from(pdf)
  } finally {
    await browser.close().catch(() => undefined)
  }
}

/**
 * Several pages with ONE browser (the sales order's "Send everything", 2026-12-31): starting Chromium for each PDF
 * would use up the time a send may take. The browser opens on the first page; close() ends it (safe to call twice).
 */
export function pdfSession(): { toPdf: UrlToPdf; close: () => Promise<void> } {
  let browser: any = null
  return {
    toPdf: async (url) => {
      browser = browser || (await launch())
      const page = await browser.newPage()
      try {
        // shorter than a single print's 45 s: a slow page becomes a link instead of using up the send's time
        const res = await page.goto(url, { waitUntil: "networkidle0", timeout: 30_000 })
        if (!res || !res.ok()) throw new Error(`The document page did not open (${res ? res.status() : "no answer"})`)
        await page.evaluate(() => (document as any).fonts?.ready)
        return Buffer.from(await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true }))
      } finally {
        await page.close().catch(() => undefined)
      }
    },
    close: async () => {
      const b = browser
      browser = null
      if (b) await b.close().catch(() => undefined)
    },
  }
}

/** A ready HTML page (built by the app, never by a user) as an A4 PDF: the chat's "Download PDF" (2026-12-04). */
export async function htmlToPdf(html: string): Promise<Buffer> {
  const browser = await launch()
  try {
    const page = await browser.newPage()
    await page.setContent(html, { waitUntil: "load", timeout: 30_000 })
    await page.evaluate(() => (document as any).fonts?.ready)
    const pdf = await page.pdf({ format: "A4", printBackground: true, preferCSSPageSize: true })
    return Buffer.from(pdf)
  } finally {
    await browser.close().catch(() => undefined)
  }
}
