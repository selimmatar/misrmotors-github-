// The "Download PDF" handler shared by the CEO chat and the accountant's assistant (owner, 2026-12-04 / 2026-12-13).
// Nothing is read from or written to the database: the PDF holds exactly what the person already sees on screen.
import { reportHtml, type ReportSource } from "./report-html"
import { htmlToPdf } from "../pdf/html-to-pdf"
import { loadLogo } from "../print-logo"

const MAX_CHARS = 60_000

export async function reportPdfResponse(req: Request, source: ReportSource, filePrefix: string, logTag: string): Promise<Response> {
  let text = ""
  try {
    text = String((await req.json())?.text ?? "").trim()
  } catch {
    return Response.json({ error: "Invalid JSON body" }, { status: 400 })
  }
  if (!text) return Response.json({ error: "Nothing to print" }, { status: 400 })
  if (text.length > MAX_CHARS) return Response.json({ error: "This answer is too long for one PDF" }, { status: 413 })
  const printedOn = new Date().toLocaleString("en-GB", { timeZone: "Africa/Cairo", dateStyle: "medium", timeStyle: "short" })
  try {
    const logo = await loadLogo(new URL(req.url).origin)
    const pdf = await htmlToPdf(reportHtml(text, printedOn, source, logo))
    const name = `${filePrefix}-${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })}.pdf`
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"` } })
  } catch (e) {
    console.error(logTag, e)
    return Response.json({ error: "The PDF could not be made. Please try again." }, { status: 502 })
  }
}
