"use client"

import { Fragment, useState } from "react"
import { ChevronDown, ChevronUp, Download, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { MonthRow } from "@/lib/attendance/months"
import { salaryLine, salaryTotals, type SalariesNotSetUp, type SalariesPayload, type SalaryLine } from "./view"

// The month close (spec 2026-12-22 §5.5): every worker's salary draft, the CEO's adjustment, approval that freezes
// the month, reopening with a reason, the bank sheet and the rules sheet. Approve and reopen are for the CEO only.

type Say = (en: string, ar: string) => string
type Send = (b: Record<string, unknown>) => Promise<any>

const LINE: Record<string, [string, string]> = {
  basic: ["Basic salary", "الأجر الأساسي"],
  allowances: ["Allowances", "البدلات"],
  absence: ["Absence", "خصم الغياب"],
  lateness: ["Late / early / missing scans", "خصم التأخير والانصراف المبكر"],
  extra_workday: ["Extra time, workdays (135%)", "إضافي أيام العمل (١٣٥٪)"],
  extra_dayoff: ["Extra time, Friday / holiday (200%)", "إضافي الجمعة والعطلات (٢٠٠٪)"],
  bonus: ["Perfect attendance bonus", "مكافأة الانتظام"],
  insurance: ["Social insurance", "التأمينات الاجتماعية"],
  tax: ["Income tax", "ضريبة كسب العمل"],
  other: ["Other deductions", "استقطاعات أخرى"],
  adjust: ["CEO adjustment", "تعديل المدير التنفيذي"],
}
const FLAG: Record<string, [string, string]> = {
  over_cap: ["Over 5 days — check", "أكثر من ٥ أيام — راجِع"],
  part_period: ["Part of the month", "جزء من الشهر"],
  not_ended: ["Month not over", "الشهر لم ينتهِ"],
  missing_scans: ["Missing scans — fix first", "بصمات ناقصة — صحّحها أولاً"],
  sick_days: ["Sick days (full pay)", "أيام مرضية (بأجر كامل)"],
}
const STATUS: Record<MonthRow["status"], [string, string, string]> = {
  approved: ["Approved", "معتمد", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
  draft: ["Draft", "مسودة", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  no_salary: ["No salary in HR", "لا يوجد راتب مسجّل", "bg-muted text-muted-foreground"],
}

const egp = (n: number | null) => (n === null ? "—" : n.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 }))

export function Salaries({ data, bar, send, L }: { data: SalariesPayload | SalariesNotSetUp; bar: React.ReactNode; send: Send; L: Say }) {
  if ("monthClose" in data) {
    return (
      <p className="rounded-md border p-3 text-base">
        {L(
          "Salaries are ready but not switched on: their two tables are not in the database yet. They are added once the owner approves.",
          "الرواتب جاهزة لكنها غير مفعّلة: جدولاها لم يُضافا لقاعدة البيانات بعد. يُضافان بعد موافقة المالك.",
        )}
      </p>
    )
  }
  return <SalaryTable data={data} bar={bar} send={send} L={L} />
}

function SalaryTable({ data, bar, send, L }: { data: SalariesPayload; bar: React.ReactNode; send: Send; L: Say }) {
  const [openId, setOpenId] = useState<number | null>(null)
  const [skipped, setSkipped] = useState<string | null>(null)
  const totals = salaryTotals(data.rows)
  const badges = (s: SalaryLine) => (
    <div className="flex flex-wrap gap-1">
      {s.flags.map((f) => (
        <span key={f} className={`rounded px-1 text-xs ${f === "missing_scans" && s.status === "draft" ? "bg-orange-100 font-bold text-orange-900 dark:bg-orange-950 dark:text-orange-200" : "bg-muted"}`}>
          {L(FLAG[f]?.[0] ?? f, FLAG[f]?.[1] ?? f)}
        </span>
      ))}
      {s.status !== "no_salary" && !s.hasBank && <span className="rounded bg-muted px-1 text-xs">{L("No bank account", "لا يوجد حساب بنكي")}</span>}
    </div>
  )
  const approveAll = async () => {
    if (!window.confirm(L("Approve every finished draft? Approved months are frozen.", "اعتماد كل المسودات المكتملة؟ الشهر المعتمد لا يتغيّر بعد ذلك."))) return
    const r = await send({ action: "month_approve_all", month: data.month })
    if (!r) return
    const skipped: { reason: string }[] = r.skipped ?? []
    const missing = skipped.filter((s) => s.reason === "missing_scans").length
    const other = skipped.length - missing
    setSkipped(
      L(`${r.approved} approved.`, `تم اعتماد ${r.approved}.`) +
        (missing ? L(` ${missing} left out: missing scans to fix first, then approve them one by one.`, ` ${missing} لم يُعتمد لوجود بصمات ناقصة: صحّحها ثم اعتمد كل واحد على حدة.`) : "") +
        (other ? L(` ${other} not approved (see the list).`, ` ${other} لم يُعتمد (راجع القائمة).`) : ""),
    )
  }
  return (
    <div className="space-y-3">
      {bar}
      <div className="flex flex-wrap items-center gap-2">
        {data.canApprove && (
          <Button size="sm" onClick={() => void approveAll()} disabled={!data.rows.some((r) => salaryLine(r).canApprove)}>
            {L("Approve all finished", "اعتماد الكل")}
          </Button>
        )}
        <Button size="sm" variant="outline" asChild>
          <a href={`/api/hr/attendance/bank?month=${data.month}`}>
            <Download className="size-4" aria-hidden="true" /> {L("Bank sheet (Excel)", "كشف البنك (Excel)")}
          </a>
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href={`/api/hr/attendance/cash?month=${data.month}`} target="_blank" rel="noreferrer">
            <Printer className="size-4" aria-hidden="true" /> {L("Cash pay list (print)", "كشف الصرف النقدي (طباعة)")}
          </a>
        </Button>
        <Button size="sm" variant="outline" asChild>
          <a href="/api/hr/attendance/rules-sheet" target="_blank" rel="noreferrer">
            <Printer className="size-4" aria-hidden="true" /> {L("Rules sheet (blank)", "لائحة الجزاءات (فارغة)")}
          </a>
        </Button>
        {skipped && <span className="text-sm font-bold">{skipped}</span>}
      </div>
      <p className="text-sm">
        {L(
          `Approved: ${totals.approvedCount} — ${egp(totals.approvedNet)} EGP. Drafts: ${totals.draftCount} — ${egp(totals.draftNet)} EGP.`,
          `معتمد: ${totals.approvedCount} — ${egp(totals.approvedNet)} جنيه. مسودات: ${totals.draftCount} — ${egp(totals.draftNet)} جنيه.`,
        )}
        {totals.noSalary > 0 && (
          <span className="ms-2 font-bold text-amber-800 dark:text-amber-200">
            {L(`${totals.noSalary} without a salary in HR › Compensation: not paid.`, `${totals.noSalary} بدون راتب في الموارد البشرية › الأجور: لن يُصرف لهم.`)}
          </span>
        )}
        {totals.noBank > 0 && (
          <span className="ms-2 font-bold text-amber-800 dark:text-amber-200">
            {L(`${totals.noBank} approved without a bank account: not on the bank sheet — pay from the cash pay list.`, `${totals.noBank} معتمد بدون حساب بنكي: ليس في كشف البنك — يُصرف من كشف الصرف النقدي.`)}
          </span>
        )}
      </p>
      <div className="space-y-2 md:hidden">
        {data.rows.map((row) => {
          const s = salaryLine(row)
          const st = STATUS[s.status]
          const isOpen = openId === s.employeeId
          return (
            <div key={s.employeeId} className="rounded-lg border p-3">
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="font-bold">{s.name}</div>
                  {badges(s)}
                </div>
                <span className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${st[2]}`}>{L(st[0], st[1])}</span>
              </div>
              {s.status !== "no_salary" && (
                <>
                  <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-sm">
                    {[
                      [L("Salary", "الراتب"), s.pay],
                      [L("Attendance", "الحضور"), s.attendance],
                      [L("Extra", "إضافي"), s.extra],
                      [L("Bonus", "مكافأة"), s.bonus],
                      [L("Insurance / tax", "تأمينات / ضرائب"), s.fixed],
                      [L("Adjust", "تعديل"), s.adjust],
                    ].map(([k, v]) => (
                      <div key={String(k)}>
                        <dt className="text-xs text-muted-foreground">{k}</dt>
                        <dd className="tabular-nums" dir="ltr">{egp(v as number | null)}</dd>
                      </div>
                    ))}
                  </dl>
                  <div className="mt-2 flex items-center justify-between border-t pt-2">
                    <span className="font-bold">
                      {L("Net", "الصافي")} <span className="tabular-nums" dir="ltr">{egp(s.net)}</span>
                    </span>
                    <button
                      type="button"
                      className="inline-flex items-center gap-1 text-primary underline"
                      aria-expanded={isOpen}
                      onClick={() => setOpenId(isOpen ? null : s.employeeId)}
                    >
                      {isOpen ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
                      {L("Details", "التفاصيل")}
                    </button>
                  </div>
                  {isOpen && row.draft && (
                    <div className="mt-3 border-t pt-3">
                      <MonthDetail key={`${data.month}-${row.employeeId}-${row.status}`} row={row} month={data.month} canApprove={data.canApprove} send={send} L={L} />
                    </div>
                  )}
                </>
              )}
            </div>
          )
        })}
      </div>
      <div className="hidden overflow-x-auto rounded-lg border md:block">
        <table className="w-full text-sm">
          <thead className="bg-muted/50">
            <tr>
              {[
                L("Employee", "الموظف"),
                L("Status", "الحالة"),
                L("Salary", "الراتب"),
                L("Attendance", "الحضور"),
                L("Extra", "إضافي"),
                L("Bonus", "مكافأة"),
                L("Insurance / tax", "تأمينات / ضرائب"),
                L("Adjust", "تعديل"),
                L("Net", "الصافي"),
                "",
              ].map((h, i) => (
                <th key={i} className="p-2 text-start whitespace-nowrap">
                  {h}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {data.rows.map((row) => {
              const s = salaryLine(row)
              const st = STATUS[s.status]
              const isOpen = openId === s.employeeId
              return (
                <Fragment key={s.employeeId}>
                  <tr className="border-t align-top">
                    <td className="p-2">
                      <div className="font-bold">{s.name}</div>
                      {badges(s)}
                    </td>
                    <td className="p-2">
                      <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${st[2]}`}>{L(st[0], st[1])}</span>
                    </td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.pay)}</td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.attendance)}</td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.extra)}</td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.bonus)}</td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.fixed)}</td>
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.adjust)}</td>
                    <td className="p-2 font-bold tabular-nums">{egp(s.net)}</td>
                    <td className="p-2">
                      {s.status !== "no_salary" && (
                        <button
                          type="button"
                          className="inline-flex items-center gap-1 text-primary underline"
                          aria-expanded={isOpen}
                          onClick={() => setOpenId(isOpen ? null : s.employeeId)}
                        >
                          {isOpen ? <ChevronUp className="size-4" aria-hidden="true" /> : <ChevronDown className="size-4" aria-hidden="true" />}
                          {L("Details", "التفاصيل")}
                        </button>
                      )}
                    </td>
                  </tr>
                  {isOpen && row.draft && (
                    <tr className="border-t bg-muted/20">
                      <td colSpan={10} className="p-3">
                        <MonthDetail key={`${data.month}-${row.employeeId}-${row.status}`} row={row} month={data.month} canApprove={data.canApprove} send={send} L={L} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              )
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted-foreground">
        {L(
          "Salaries and bank accounts come from HR › employee › Compensation. Day rate = basic ÷ 30, hour = day ÷ 7. An approved month does not change when days are fixed later; reopen it to redo it.",
          "الرواتب والحسابات البنكية من الموارد البشرية › الموظف › الأجور. أجر اليوم = الأساسي ÷ ٣٠، والساعة = اليوم ÷ ٧. الشهر المعتمد لا يتغيّر بتصحيح الأيام بعده؛ أعد فتحه لإعادة حسابه.",
        )}
      </p>
    </div>
  )
}

function MonthDetail({ row, month, canApprove, send, L }: { row: MonthRow; month: string; canApprove: boolean; send: Send; L: Say }) {
  const [amount, setAmount] = useState(row.adjust.amount ? String(row.adjust.amount) : "")
  const [reason, setReason] = useState(row.adjust.reason ?? "")
  const draft = row.draft!
  const approved = row.status === "approved"
  const ready = row.status === "draft" && !draft.flags.includes("not_ended")
  const reopen = async () => {
    const why = window.prompt(L("Why reopen this approved month?", "سبب إعادة فتح الشهر المعتمد؟"))
    if (why?.trim()) await send({ action: "month_reopen", employee_id: row.employeeId, month, reason: why })
  }
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <table className="w-full text-sm">
        <tbody>
          {draft.lines.map((l) => (
            <tr key={l.key} className="border-b last:border-0">
              <td className="py-1">
                {L(LINE[l.key]?.[0] ?? l.key, LINE[l.key]?.[1] ?? l.key)}
                {l.days ? <span className="text-muted-foreground"> — {L(`${l.days} days`, `${l.days} يوم`)}</span> : null}
                {l.minutes ? <span className="text-muted-foreground"> — {Math.floor(l.minutes / 60)}:{String(l.minutes % 60).padStart(2, "0")}</span> : null}
                {l.note ? <span className="text-muted-foreground"> — {l.note}</span> : null}
              </td>
              <td className={`py-1 text-end tabular-nums ${l.amount < 0 ? "text-red-700 dark:text-red-300" : ""}`} dir="ltr">
                {egp(l.amount)}
              </td>
            </tr>
          ))}
          <tr className="font-bold">
            <td className="py-1">{L("Net", "الصافي")}</td>
            <td className="py-1 text-end tabular-nums" dir="ltr">
              {egp(draft.net)}
            </td>
          </tr>
        </tbody>
      </table>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">
          {L(`Day rate ${egp(draft.dayRate)} — hour ${egp(draft.hourRate)}.`, `أجر اليوم ${egp(draft.dayRate)} — الساعة ${egp(draft.hourRate)}.`)}
          {draft.employedDays < draft.periodDays &&
            L(` Worked ${draft.employedDays} of ${draft.periodDays} days of the period.`, ` عمل ${draft.employedDays} من ${draft.periodDays} يوم في الفترة.`)}
          {approved && row.approvedAt &&
            L(
              ` Approved ${new Date(row.approvedAt).toLocaleString("en-GB", { timeZone: "Africa/Cairo" })}.`,
              ` اعتُمد ${new Date(row.approvedAt).toLocaleString("ar-EG", { timeZone: "Africa/Cairo" })}.`,
            )}
        </p>
        {!approved && (
          <div className="flex flex-wrap items-end gap-2">
            <Input
              inputMode="decimal"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              className="w-28"
              placeholder={L("+/− EGP", "+/− جنيه")}
              aria-label={L("Adjustment amount", "مبلغ التعديل")}
            />
            <Input value={reason} onChange={(e) => setReason(e.target.value)} className="min-w-48 flex-1" placeholder={L("Reason (e.g. night work 170%)", "السبب (مثلاً عمل ليلي ١٧٠٪)")} aria-label={L("Reason", "السبب")} />
            <Button size="sm" variant="outline" onClick={() => send({ action: "month_adjust", employee_id: row.employeeId, month, amount: Number(amount) || 0, reason })}>
              {L("Save adjustment", "حفظ التعديل")}
            </Button>
          </div>
        )}
        <div className="flex flex-wrap gap-2">
          {canApprove && ready && (
            <Button size="sm" onClick={() => send({ action: "month_approve", employee_id: row.employeeId, month })}>
              {L("Approve this month", "اعتماد الشهر")}
            </Button>
          )}
          {canApprove && approved && (
            <Button size="sm" variant="outline" onClick={() => void reopen()}>
              {L("Reopen", "إعادة فتح")}
            </Button>
          )}
          <Button size="sm" variant="outline" asChild>
            <a href={`/api/hr/attendance/rules-sheet?employee_id=${row.employeeId}`} target="_blank" rel="noreferrer">
              <Printer className="size-4" aria-hidden="true" /> {L("Rules sheet to sign", "لائحة الجزاءات للتوقيع")}
            </a>
          </Button>
        </div>
        {row.status === "draft" && draft.flags.includes("not_ended") && (
          <p className="text-muted-foreground">{L("It can be approved once the period ends on the 25th.", "يمكن اعتماده بعد انتهاء الفترة يوم ٢٥.")}</p>
        )}
      </div>
    </div>
  )
}
