// The chats find a customer or supplier through this, so a name typed in Arabic finds one saved in English (and the
// other way round), small spelling differences are forgiven, and a doubtful name is never guessed (owner request
// 2027-01-01: "if it doesn't get a customer, it gives him a drop-down menu with a search so he can check").
import type { SupabaseClient } from "@supabase/supabase-js"
import { readAll } from "../reports/views"
import { matchParty, type PartyMatch } from "../party-match"
import { emailList } from "../eta/invoice-email"

type Db = SupabaseClient<any, any, any>
export type PartySide = "customer" | "supplier"

const COLS: Record<PartySide, { table: string; id: string; name: string }> = {
  customer: { table: "customers", id: "customer_id", name: "customer_name" },
  supplier: { table: "suppliers", id: "supplier_id", name: "supplier_name" },
}

/** what was typed plus the other spellings the chat gave (the same name in the other alphabet) */
export function typedNames(main: unknown, other: unknown): string[] {
  const more = Array.isArray(other) ? other : [other]
  return [main, ...more].map((s) => String(s ?? "").trim().slice(0, 200)).filter(Boolean).slice(0, 6)
}

export async function lookupParty(db: Db, side: PartySide, typed: string[]): Promise<PartyMatch> {
  const c = COLS[side]
  const rows = await readAll(db, c.table, `${c.id}, ${c.name}`, c.id)
  return matchParty(
    rows.map((r: any) => ({ id: Number(r[c.id]), name: String(r[c.name] ?? "").trim() })),
    typed,
  )
}

/** the answer to give the chat when the name is not clear: the closest names, or none */
export function unclearParty(side: PartySide, typed: string[], m: PartyMatch): string {
  const asked = typed[0] || ""
  if (!m.options.length)
    return `No ${side} is saved with a name like "${asked}". Ask the user to check the name (it may be saved in the other alphabet); never guess.`
  return `More than one ${side} may be "${asked}": ${m.options.map((o) => o.name).join(", ")}. Ask the user which one; never guess.`
}

/** for a question (not a card): the one party meant, or an answer telling the chat to ask */
export async function oneParty(db: Db, side: PartySide, typed: string[]): Promise<{ id: number; name: string } | { error: string }> {
  if (!typed.length) return { error: `Which ${side}?` }
  const m = await lookupParty(db, side, typed)
  return m.sure ?? { error: unclearParty(side, typed, m) }
}

/** The addresses saved on a customer (the salesperson's first), as the quotation e-mail uses them. */
export async function savedCustomerEmails(db: Db, customerId: number): Promise<string[]> {
  const { data, error } = await db.from("customers").select("*").eq("customer_id", customerId)
  if (error) throw new Error(error.message || String(error))
  const row = data?.[0]
  return row ? emailList([row.salesperson_email, row.email].filter(Boolean).join(",")) : []
}
