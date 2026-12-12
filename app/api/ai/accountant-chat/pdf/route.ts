// "Download PDF" under an answer in the accountant's assistant (owner, 2026-12-13: "Give it to me as a pdf report").
// Same people as the assistant itself (/api/ai/accountant-chat in lib/auth/permissions.ts).
import { reportPdfResponse } from "@/lib/ai/report-pdf"

export const dynamic = "force-dynamic"
export const maxDuration = 60

export async function POST(req: Request) {
  return reportPdfResponse(req, "accountant", "assistant-report", "[accountant-chat pdf]")
}
