// The bank transfer sheet (spec 2026-12-22 §5.5): approved months only, as an Excel file. FAB's own payroll template
// is not in hand yet, so the columns live here in one list: when the template arrives only this list changes.
import * as XLSX from "xlsx"
import type { MonthRow } from "./months"

export const BANK_COLUMNS = [
  { key: "n", header: "No." },
  { key: "name", header: "Employee name" },
  { key: "nationalId", header: "National ID" },
  { key: "bank", header: "Bank" },
  { key: "account", header: "Account number" },
  { key: "amount", header: "Net salary (EGP)" },
] as const

export interface BankLine {
  employeeId: number
  name: string
  nationalId: string
  bank: string
  account: string
  amount: number
}
export type BankSkip = "not_approved" | "no_salary" | "no_bank_account" | "no_national_id" | "nothing_to_pay"
/** Someone not on the bank sheet; `amount` is the approved net (null when the month is not approved). */
export interface BankSkipLine {
  employeeId: number
  name: string
  reason: BankSkip
  amount: number | null
}

export function bankSplit(
  rows: MonthRow[],
  people: Map<number, { nationalId: string | null; bankName: string | null; account: string | null }>,
): { included: BankLine[]; skipped: BankSkipLine[] } {
  const included: BankLine[] = []
  const skipped: BankSkipLine[] = []
  for (const r of rows) {
    const p = people.get(r.employeeId)
    const reason: BankSkip | null =
      r.status === "no_salary"
        ? "no_salary"
        : r.status !== "approved" || !r.draft
          ? "not_approved"
          : !p?.account
            ? "no_bank_account"
            : !p.nationalId
              ? "no_national_id"
              : r.draft.net <= 0
                ? "nothing_to_pay"
                : null
    if (reason) skipped.push({ employeeId: r.employeeId, name: r.name, reason, amount: r.status === "approved" && r.draft ? r.draft.net : null })
    // the bank name is left empty when HR has none: never guessed on a payment sheet
    else included.push({ employeeId: r.employeeId, name: r.name, nationalId: p!.nationalId!, bank: p!.bankName || "", account: p!.account!, amount: r.draft!.net })
  }
  return { included, skipped }
}

const SKIP_AR: Record<BankSkip, string> = {
  not_approved: "الشهر لم يُعتمد بعد",
  no_salary: "لا يوجد راتب مسجّل في الموارد البشرية",
  no_bank_account: "لا يوجد رقم حساب بنكي",
  no_national_id: "لا يوجد رقم قومي",
  nothing_to_pay: "لا يوجد مبلغ مستحق",
}

/** The workbook: sheet 1 for the bank, sheet 2 lists who is not on it and why. IDs and accounts stay text. */
export function bankWorkbook(month: string, from: string, to: string, included: BankLine[], skipped: { name: string; reason: BankSkip }[]): Buffer {
  const rows: (string | number)[][] = [BANK_COLUMNS.map((c) => c.header)]
  included.forEach((l, i) => rows.push([i + 1, l.name, l.nationalId, l.bank, l.account, l.amount]))
  const total = Math.round(included.reduce((s, l) => s + Math.round(l.amount * 100), 0)) / 100
  rows.push(["", "Total", "", "", "", total])
  const sheet = XLSX.utils.aoa_to_sheet(rows)
  for (let r = 1; r < rows.length; r++) {
    for (const c of [2, 4]) {
      const ref = XLSX.utils.encode_cell({ r, c })
      if (sheet[ref] && sheet[ref].v !== "") sheet[ref] = { t: "s", v: String(sheet[ref].v) } // never a number: leading zeros and 14 digits kept
    }
    const amount = sheet[XLSX.utils.encode_cell({ r, c: 5 })]
    if (amount && amount.t === "n") amount.z = "#,##0.00"
  }
  sheet["!cols"] = [{ wch: 5 }, { wch: 32 }, { wch: 18 }, { wch: 10 }, { wch: 24 }, { wch: 16 }]
  const notOn = XLSX.utils.aoa_to_sheet([["الاسم", "السبب"], ...skipped.map((s) => [s.name, SKIP_AR[s.reason]])])
  notOn["!cols"] = [{ wch: 32 }, { wch: 40 }]
  const book = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(book, sheet, `Salaries ${month}`)
  XLSX.utils.book_append_sheet(book, notOn, "Not included")
  book.Props = { Title: `Salaries ${from} to ${to}` }
  return XLSX.write(book, { type: "buffer", bookType: "xlsx" }) as Buffer
}
