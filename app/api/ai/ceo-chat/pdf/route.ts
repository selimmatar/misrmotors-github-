// "Download PDF" under a CEO-chat answer (owner, 2026-12-04): the answer's text comes back as an A4 PDF.
// Only CEO and admin reach /api/ai (lib/auth/permissions.ts). Nothing is read from or written to the database:
// the PDF holds exactly what the person already sees on screen.
import { reportHtml } from "@/lib/ai/report-html"
import { htmlToPdf } from "@/lib/pdf/html-to-pdf"

export const dynamic = "force-dynamic"
export const maxDuration = 60

const MAX_CHARS = 60_000

export async function POST(req: Request) {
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
    const pdf = await htmlToPdf(reportHtml(text, printedOn))
    const name = `ceo-report-${new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })}.pdf`
    return new Response(new Uint8Array(pdf), { headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}"` } })
  } catch (e) {
    console.error("[ceo-chat pdf]", e)
    return Response.json({ error: "The PDF could not be made. Please try again." }, { status: 502 })
  }
}
