// "Download PDF" under a CEO-chat answer (owner, 2026-12-04): the answer's text comes back as an A4 PDF.
// Only CEO and admin reach /api/ai (lib/auth/permissions.ts).
import { reportPdfResponse } from "@/lib/ai/report-pdf"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(req: Request) {
  return reportPdfResponse(req, "ceo", "ceo-report", "[ceo-chat pdf]")
}
