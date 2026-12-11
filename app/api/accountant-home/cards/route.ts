// GET -> the accountant's home cards (money, permits waiting, bills due, single things to do). Read-only, no AI.
import { NextResponse } from "next/server"
import { createAdminClient } from "@/lib/supabase/admin"
import { loadHomeCards } from "@/lib/accountant-home/cards"

export const dynamic = "force-dynamic"

export async function GET() {
  try {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })
    return NextResponse.json(await loadHomeCards(createAdminClient(), today))
  } catch (error) {
    console.error("Accountant home cards error:", error)
    return NextResponse.json({ error: "Could not load the home cards" }, { status: 500 })
  }
}
