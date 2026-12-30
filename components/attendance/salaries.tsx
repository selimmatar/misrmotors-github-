"use client"

import { Fragment, useEffect, useState } from "react"
import { ChevronDown, ChevronUp, Download, Printer } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import type { MonthRow } from "@/lib/attendance/months"
import type { AdvanceView } from "@/lib/attendance/advances"
import { dayFromDmy, dmyFromDay, salaryLine, salaryTotals, type SalariesNotSetUp, type SalariesPayload, type SalaryLine } from "./view"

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
  team_bonus: ["Bonus for everyone", "مكافأة جماعية"],
  insurance: ["Social insurance", "التأمينات الاجتماعية"],
  tax: ["Income tax", "ضريبة كسب العمل"],
  other: ["Other deductions", "استقطاعات أخرى"],
  adjust: ["CEO adjustment", "تعديل المدير التنفيذي"],
  advance: ["Salary advance installment", "قسط سلفة"],
}
const FLAG: Record<string, [string, string]> = {
  over_cap: ["Over 5 days — check", "أكثر من ٥ أيام — راجِع"],
  part_period: ["Part of the month", "جزء من الشهر"],
  not_ended: ["Month not over", "الشهر لم ينتهِ"],
  missing_scans: ["Missing scans — fix first", "بصمات ناقصة — صحّحها أولاً"],
  trips_pending: ["Trip time waiting for your OK (This month tab)", "وقت طريق بانتظار موافقتك (تبويب الشهر)"],
  sick_days: ["Sick days (full pay)", "أيام مرضية (بأجر كامل)"],
  advance_capped: ["Advance: salary too short, less taken", "السلفة: الراتب لا يكفي، خُصم أقل"],
  advance_over_law: ["Advance above 10% of the wage (labour-law limit)", "قسط السلفة أكثر من ١٠٪ من الأجر (حد قانون العمل)"],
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
        <span key={f} className={`rounded px-1 text-xs ${(f === "missing_scans" || f === "trips_pending") && s.status === "draft" ? "bg-orange-100 font-bold text-orange-900 dark:bg-orange-950 dark:text-orange-200" : "bg-muted"}`}>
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
    const trips = skipped.filter((s) => s.reason === "trips_pending").length
    const other = skipped.length - missing - trips
    setSkipped(
      L(`${r.approved} approved.`, `تم اعتماد ${r.approved}.`) +
        (missing ? L(` ${missing} left out: missing scans to fix first, then approve them one by one.`, ` ${missing} لم يُعتمد لوجود بصمات ناقصة: صحّحها ثم اعتمد كل واحد على حدة.`) : "") +
        (trips ? L(` ${trips} left out: trip time waiting for your OK in the This month tab, then approve them one by one.`, ` ${trips} لم يُعتمد لوجود وقت طريق بانتظار موافقتك في تبويب الشهر: قرّر ثم اعتمد كل واحد على حدة.`) : "") +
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
          <a href={`/api/hr/attendance/report?month=${data.month}`} target="_blank" rel="noreferrer">
            <Printer className="size-4" aria-hidden="true" /> {L("Salaries report (print)", "كشف الرواتب الشامل (طباعة)")}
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
      {data.canApprove && <ClosingDay data={data} send={send} L={L} />}
      {data.canApprove && <TeamBonusCard data={data} send={send} L={L} />}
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
                      [L("Advance", "سلفة"), s.advance],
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
                      <MonthDetail key={`${data.month}-${row.employeeId}-${row.status}`} row={row} month={data.month} to={data.to} canApprove={data.canApprove} send={send} L={L} />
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
                L("Advance", "سلفة"),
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
                    <td className="p-2 tabular-nums">{s.status === "no_salary" ? "—" : egp(s.advance)}</td>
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
                      <td colSpan={11} className="p-3">
                        <MonthDetail key={`${data.month}-${row.employeeId}-${row.status}`} row={row} month={data.month} to={data.to} canApprove={data.canApprove} send={send} L={L} />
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
      <Advances data={data} send={send} L={L} />
    </div>
  )
}

const ADV_STATUS: Record<AdvanceView["status"] | "later", [string, string, string]> = {
  active: ["Being paid back", "جارٍ السداد", "bg-amber-100 text-amber-900 dark:bg-amber-950 dark:text-amber-200"],
  later: ["Starts later", "تبدأ لاحقاً", "bg-sky-100 text-sky-900 dark:bg-sky-950 dark:text-sky-200"],
  paid: ["Paid back", "تم السداد", "bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-200"],
  cancelled: ["Stopped", "موقوفة", "bg-muted text-muted-foreground"],
}
/** An active advance whose first salary month is still ahead shows "Starts later". */
const advStatus = (a: AdvanceView, month: string) => (a.status === "active" && a.firstMonth > month ? "later" : a.status)
const period = (m: { from: string; to: string }) => `${dmyFromDay(m.from).slice(0, 5)} → ${dmyFromDay(m.to).slice(0, 5)}`

// Salary advances (سلف, owner 2026-12-23): paid back from the salary in monthly installments. Separate from the
// "Cash advances" page (money for job purchases). The CEO records and stops them; nothing is deleted.
function Advances({ data, send, L }: { data: SalariesPayload; send: Send; L: Say }) {
  const list = data.advances
  const stop = async (a: AdvanceView) => {
    const why = window.prompt(L(`Stop ${a.name}'s advance? What is left (${egp(a.left)}) will not be taken. Why?`, `إيقاف سلفة ${a.name}؟ الباقي (${egp(a.left)}) لن يُخصم. السبب؟`))
    if (why?.trim()) await send({ action: "advance_cancel", id: a.id, reason: why })
  }
  const cells = (a: AdvanceView) =>
    [
      [L("Given on", "تاريخ الصرف"), dmyFromDay(a.givenOn)],
      [L("Advance", "السلفة"), egp(a.amount)],
      [L("Monthly", "القسط الشهري"), egp(a.installment)],
      [L("From salary", "من راتب"), period(data.firstMonths.find((m) => m.month === a.firstMonth) ?? salaryPeriodOf(a.firstMonth))],
      [L("Taken so far", "خُصم حتى الآن"), egp(a.taken)],
      [L("This month", "هذا الشهر"), egp(a.thisMonth)],
      [L("Left", "الباقي"), egp(a.left)],
    ] as const
  return (
    <section className="space-y-3 border-t pt-4">
      <div>
        <h3 className="text-lg font-bold">{L("Salary advances", "السلف")}</h3>
        <p className="text-sm text-muted-foreground">
          {L(
            "Taken from the salary every month until paid back, never below a net of 0. Not the same as Cash advances (money for job purchases).",
            "تُخصم من الراتب كل شهر حتى السداد، ولا يقل الصافي عن صفر. ليست «أذون الصرف» (مبالغ مشتريات أوامر الشغل).",
          )}
        </p>
      </div>
      {list === null ? (
        <p className="rounded-md border p-3 text-base">
          {L("Salary advances are ready but not switched on: their table is added once the owner approves.", "السلف جاهزة لكنها غير مفعّلة: جدولها يُضاف بعد موافقة المالك.")}
        </p>
      ) : (
        <>
          {list.length === 0 && <p className="text-sm text-muted-foreground">{L("No salary advances.", "لا توجد سلف.")}</p>}
          <div className="space-y-2 md:hidden">
            {list.map((a) => (
              <div key={a.id} className="rounded-lg border p-3">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-bold">{a.name}</div>
                    {a.note && <div className="text-xs text-muted-foreground">{a.note}</div>}
                    {a.cancelReason && <div className="text-xs text-muted-foreground">{L("Stopped: ", "سبب الإيقاف: ")}{a.cancelReason}</div>}
                  </div>
                  <span className={`inline-flex shrink-0 rounded-md px-2 py-0.5 text-xs font-bold ${ADV_STATUS[advStatus(a, data.month)][2]}`}>{L(ADV_STATUS[advStatus(a, data.month)][0], ADV_STATUS[advStatus(a, data.month)][1])}</span>
                </div>
                <dl className="mt-2 grid grid-cols-3 gap-x-3 gap-y-1 text-sm">
                  {cells(a).map(([k, v]) => (
                    <div key={k}>
                      <dt className="text-xs text-muted-foreground">{k}</dt>
                      <dd className="tabular-nums" dir="ltr">{v}</dd>
                    </div>
                  ))}
                </dl>
                {data.canApprove && a.status === "active" && (
                  <Button size="sm" variant="outline" className="mt-2" onClick={() => void stop(a)}>
                    {L("Stop", "إيقاف")}
                  </Button>
                )}
              </div>
            ))}
          </div>
          {list.length > 0 && (
            <div className="hidden overflow-x-auto rounded-lg border md:block">
              <table className="w-full text-sm">
                <thead className="bg-muted/50">
                  <tr>
                    {[L("Employee", "الموظف"), ...cells(list[0]).map(([k]) => k), L("Status", "الحالة"), ""].map((h, i) => (
                      <th key={i} className="p-2 text-start whitespace-nowrap">
                        {h}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {list.map((a) => (
                    <tr key={a.id} className="border-t align-top">
                      <td className="p-2">
                        <div className="font-bold">{a.name}</div>
                        {a.note && <div className="text-xs text-muted-foreground">{a.note}</div>}
                        {a.cancelReason && <div className="text-xs text-muted-foreground">{L("Stopped: ", "سبب الإيقاف: ")}{a.cancelReason}</div>}
                      </td>
                      {cells(a).map(([k, v]) => (
                        <td key={k} className="p-2 tabular-nums whitespace-nowrap" dir="ltr">
                          {v}
                        </td>
                      ))}
                      <td className="p-2">
                        <span className={`inline-flex rounded-md px-2 py-0.5 text-xs font-bold ${ADV_STATUS[advStatus(a, data.month)][2]}`}>{L(ADV_STATUS[advStatus(a, data.month)][0], ADV_STATUS[advStatus(a, data.month)][1])}</span>
                      </td>
                      <td className="p-2">
                        {data.canApprove && a.status === "active" && (
                          <Button size="sm" variant="outline" onClick={() => void stop(a)}>
                            {L("Stop", "إيقاف")}
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {data.canApprove && <AdvanceForm data={data} send={send} L={L} />}
        </>
      )}
    </section>
  )
}

function salaryPeriodOf(month: string) {
  // the usual month (1st → last day); the server sends the real dates when the CEO closed a month early
  const [y, m] = month.split("-").map(Number)
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) }
}

/** The day this salary month closes (owner 2026-12-29): the CEO closes it early on the day before pay. */
function ClosingDay({ data, send, L }: { data: SalariesPayload; send: Send; L: Say }) {
  const [day, setDay] = useState(dmyFromDay(data.to))
  useEffect(() => setDay(dmyFromDay(data.to)), [data.to])
  const picked = dayFromDmy(day)
  const locked = data.rows.some((r) => r.status === "approved")
  return (
    <div className="flex flex-wrap items-center gap-2 text-sm">
      <span>{L(`This month runs from ${dmyFromDay(data.from)} and closes on`, `هذا الشهر من ${dmyFromDay(data.from)} ويُقفل يوم`)}</span>
      <Input
        dir="ltr"
        value={day}
        onChange={(e) => setDay(e.target.value)}
        disabled={locked}
        className="w-32 tabular-nums"
        placeholder="dd/mm/yyyy"
        aria-label={L("Closes on (day/month/year)", "يُقفل يوم (يوم/شهر/سنة)")}
      />
      <Button size="sm" variant="outline" disabled={locked || !picked || picked === data.to} onClick={() => void send({ action: "set_period_end", month: data.month, day: picked })}>
        {L("Save", "حفظ")}
      </Button>
      <span className="text-muted-foreground">
        {locked
          ? L("Approved: its dates stay as they are.", "معتمد: تبقى تواريخه كما هي.")
          : L(
              "Close it on the day before you pay. The days after it count with next month; the salary stays full.",
              "أقفله في اليوم السابق للصرف. الأيام التالية تُحتسب مع الشهر القادم، والراتب كامل.",
            )}
      </span>
    </div>
  )
}

/** One bonus for everyone in this month (owner 2026-12-30): a fixed amount or a share of the wage, with a tick list. */
function TeamBonusCard({ data, send, L }: { data: SalariesPayload; send: Send; L: Say }) {
  const saved = data.teamBonus
  const people = data.rows.filter((r) => r.status !== "no_salary")
  const [kind, setKind] = useState<"amount" | "share">(saved?.kind ?? "amount")
  const [value, setValue] = useState(saved ? String(saved.value) : "")
  const [reason, setReason] = useState(saved?.reason ?? "")
  const [skip, setSkip] = useState<Set<number>>(new Set(saved?.skip ?? []))
  const ownOf = () => Object.fromEntries(Object.entries(saved?.amounts ?? {}).map(([k, v]) => [k, String(v)]))
  const [own, setOwn] = useState<Record<string, string>>(ownOf())
  const [open, setOpen] = useState(!!saved)
  const [note, setNote] = useState("")
  useEffect(() => {
    setKind(saved?.kind ?? "amount")
    setValue(saved ? String(saved.value) : "")
    setReason(saved?.reason ?? "")
    setSkip(new Set(saved?.skip ?? []))
    setOwn(ownOf())
    setOpen(!!saved)
    setNote("")
  }, [data.month, saved?.kind, saved?.value, saved?.reason, saved?.skip.join(","), JSON.stringify(saved?.amounts ?? {})])
  const v = Number(value)
  const max = kind === "share" ? 300 : 1_000_000
  // each person's own amount, when one is typed (left empty: the amount above)
  const amounts = Object.fromEntries(Object.entries(own).filter(([, x]) => x.trim() !== "").map(([k, x]) => [k, Number(x)]))
  const ownValid = Object.values(amounts).every((n) => Number.isFinite(n) && n > 0 && n <= max)
  const valid = Number.isFinite(v) && v > 0 && v <= max && reason.trim().length > 0 && ownValid
  const approved = people.filter((r) => r.status === "approved")
  const given = people.filter((r) => r.status === "draft" && !skip.has(r.employeeId)).length
  const save = async (remove: boolean) => {
    const r = await send({ action: "set_team_bonus", month: data.month, kind, value: remove ? 0 : v, reason: remove ? "" : reason.trim(), skip: Array.from(skip), amounts: remove ? {} : amounts })
    if (r?.ok)
      setNote(
        !remove && r.approved
          ? L(`Saved. ${r.approved} approved salaries stay as they are: reopen one to add the bonus to it.`, `تم الحفظ. ${r.approved} من الرواتب المعتمدة تبقى كما هي: أعِد فتح الراتب لإضافة المكافأة إليه.`)
          : L("Saved.", "تم الحفظ."),
      )
  }
  if (!open)
    return (
      <div>
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          {L("Bonus for everyone", "مكافأة للجميع")}
        </Button>
      </div>
    )
  return (
    <fieldset className="space-y-3 rounded-md border p-3 text-sm">
      <legend className="px-1 font-bold">{L("Bonus for everyone this month", "مكافأة للجميع عن هذا الشهر")}</legend>
      <div className="flex flex-wrap items-center gap-4">
        <label className="flex items-center gap-2">
          <input type="radio" name="team-bonus-kind" checked={kind === "amount"} onChange={() => setKind("amount")} className="size-4" />
          {L("Same amount for each person", "مبلغ واحد لكل شخص")}
        </label>
        <label className="flex items-center gap-2">
          <input type="radio" name="team-bonus-kind" checked={kind === "share"} onChange={() => setKind("share")} className="size-4" />
          {L("A share of each salary", "نسبة من راتب كل شخص")}
        </label>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Input
          dir="ltr"
          inputMode="decimal"
          value={value}
          onChange={(e) => setValue(e.target.value)}
          className="w-32 tabular-nums"
          aria-label={kind === "share" ? L("Percent of the salary", "النسبة من الراتب") : L("Amount (EGP)", "المبلغ (جنيه)")}
        />
        <span>{kind === "share" ? L("% of the salary (basic + allowances)", "٪ من الراتب (الأساسي + البدلات)") : L("EGP each", "جنيه لكل شخص")}</span>
        <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={200} className="w-64" placeholder={L("Reason, e.g. year-end bonus", "السبب، مثل مكافأة نهاية العام")} aria-label={L("Reason", "السبب")} />
      </div>
      <div className="space-y-1">
        <div className="flex flex-wrap items-center gap-3">
          <span className="font-bold">{L(`Who gets it (${given} of ${people.length})`, `من يحصل عليها (${given} من ${people.length})`)}</span>
          <span className="text-muted-foreground">{L("A different amount for someone: type it in their box.", "مبلغ مختلف لشخص: اكتبه في الخانة بجوار اسمه.")}</span>
          <button type="button" className="underline" onClick={() => setSkip(new Set())}>
            {L("Tick all", "تحديد الكل")}
          </button>
          <button type="button" className="underline" onClick={() => setSkip(new Set(people.map((r) => r.employeeId)))}>
            {L("Untick all", "إلغاء الكل")}
          </button>
        </div>
        <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
          {people.map((r) => {
            const done = r.status === "approved"
            return (
              <li key={r.employeeId}>
                <label className={`flex min-h-9 items-center gap-2 ${done ? "text-muted-foreground" : ""}`}>
                  <input
                    type="checkbox"
                    className="size-4"
                    disabled={done}
                    checked={!skip.has(r.employeeId)}
                    onChange={() => {
                      const next = new Set(skip)
                      if (next.has(r.employeeId)) next.delete(r.employeeId)
                      else next.add(r.employeeId)
                      setSkip(next)
                    }}
                  />
                  {r.name}
                  {done && <span className="text-xs">{L("(approved — reopen to add)", "(معتمد — أعِد فتحه للإضافة)")}</span>}
                  {!done && !skip.has(r.employeeId) && (
                    <Input
                      dir="ltr"
                      inputMode="decimal"
                      value={own[String(r.employeeId)] ?? ""}
                      onChange={(e) => setOwn({ ...own, [String(r.employeeId)]: e.target.value })}
                      placeholder={value || "—"}
                      className="ms-auto h-8 w-24 tabular-nums"
                      aria-label={L(`Own ${kind === "share" ? "share (%)" : "amount (EGP)"} for ${r.name}`, `${kind === "share" ? "نسبة" : "مبلغ"} خاص بـ ${r.name}`)}
                    />
                  )}
                </label>
              </li>
            )
          })}
        </ul>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button size="sm" disabled={!valid} onClick={() => void save(false)}>
          {L("Save bonus", "حفظ المكافأة")}
        </Button>
        {saved && (
          <Button size="sm" variant="outline" onClick={() => void save(true)}>
            {L("Remove bonus", "إلغاء المكافأة")}
          </Button>
        )}
        {approved.length > 0 && !note && (
          <span className="text-muted-foreground">
            {L(`${approved.length} already approved: they keep their salary as it is.`, `${approved.length} معتمد بالفعل: يبقى راتبهم كما هو.`)}
          </span>
        )}
        {note && <span className="font-bold">{note}</span>}
      </div>
    </fieldset>
  )
}

function AdvanceForm({ data, send, L }: { data: SalariesPayload; send: Send; L: Say }) {
  const people = data.rows.filter((r) => r.status !== "no_salary")
  const [employeeId, setEmployeeId] = useState("")
  const [amount, setAmount] = useState("")
  const [installment, setInstallment] = useState("")
  const [firstMonth, setFirstMonth] = useState(data.firstMonths[0]?.month ?? "")
  const [given, setGiven] = useState(dmyFromDay(new Date().toLocaleDateString("en-CA", { timeZone: "Africa/Cairo" })))
  const [note, setNote] = useState("")
  const a = Number(amount)
  const i = Number(installment)
  const day = dayFromDmy(given)
  const valid = !!employeeId && a > 0 && i > 0 && i <= a && !!day && !!firstMonth
  const months = a > 0 && i > 0 && i <= a ? Math.ceil(Math.round(a * 100) / Math.round(i * 100)) : null
  // labour law: at most 10% of the wage a month for a loan; the owner chose a warning, not a cut
  const person = people.find((r) => String(r.employeeId) === employeeId)
  const wage = (person?.draft?.lines ?? []).filter((l) => l.key === "basic" || l.key === "allowances").reduce((s, l) => s + l.amount, 0)
  const lawCap = Math.round(wage * 10) / 100
  const overLaw = wage > 0 && i > lawCap
  const save = async () => {
    if (!valid) return
    const r = await send({ action: "advance_add", employee_id: Number(employeeId), amount: a, installment: i, first_month: firstMonth, given_on: day, note })
    if (r) {
      setEmployeeId("")
      setAmount("")
      setInstallment("")
      setNote("")
    }
  }
  return (
    <div className="space-y-2 rounded-lg border p-3">
      <div className="font-bold">{L("Record a salary advance", "تسجيل سلفة")}</div>
      <div className="flex flex-wrap items-end gap-2">
        <label className="space-y-1 text-sm">
          <span className="block">{L("Employee", "الموظف")}</span>
          <select className="h-9 rounded-md border bg-background px-2" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">{L("Choose…", "اختر…")}</option>
            {people.map((p) => (
              <option key={p.employeeId} value={p.employeeId}>
                {p.name}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">{L("Advance (EGP)", "السلفة (جنيه)")}</span>
          <Input inputMode="decimal" className="w-28" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">{L("Monthly installment", "القسط الشهري")}</span>
          <Input inputMode="decimal" className={`w-28 ${installment && !(i > 0 && i <= a) ? "border-red-600" : ""}`} value={installment} onChange={(e) => setInstallment(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">{L("First taken from salary", "يبدأ الخصم من راتب")}</span>
          <select className="h-9 rounded-md border bg-background px-2" value={firstMonth} onChange={(e) => setFirstMonth(e.target.value)}>
            {data.firstMonths.map((m) => (
              <option key={m.month} value={m.month}>
                {period(m)}
              </option>
            ))}
          </select>
        </label>
        <label className="space-y-1 text-sm">
          <span className="block">{L("Given on (day/month/year)", "تاريخ الصرف (يوم/شهر/سنة)")}</span>
          <Input className={`w-32 ${given && !day ? "border-red-600" : ""}`} value={given} onChange={(e) => setGiven(e.target.value)} placeholder="dd/mm/yyyy" dir="ltr" />
        </label>
        <label className="min-w-48 flex-1 space-y-1 text-sm">
          <span className="block">{L("Note", "ملاحظة")}</span>
          <Input value={note} onChange={(e) => setNote(e.target.value)} />
        </label>
        <Button size="sm" onClick={() => void save()} disabled={!valid}>
          {L("Save advance", "حفظ السلفة")}
        </Button>
      </div>
      {months && <p className="text-sm text-muted-foreground">{L(`Paid back in ${months} month(s).`, `تُسدَّد على ${months} شهر.`)}</p>}
      {overLaw && (
        <p className="rounded-md bg-amber-100 p-2 text-sm font-medium text-amber-900 dark:bg-amber-950 dark:text-amber-200">
          {L(
            `Above 10% of this wage (${egp(lawCap)} EGP a month), the labour-law limit for repaying a loan. You can still save it.`,
            `أكثر من ١٠٪ من الأجر (${egp(lawCap)} جنيه شهرياً)، وهو حد قانون العمل لسداد القروض. يمكنك الحفظ رغم ذلك.`,
          )}
        </p>
      )}
    </div>
  )
}

function MonthDetail({ row, month, to, canApprove, send, L }: { row: MonthRow; month: string; to: string; canApprove: boolean; send: Send; L: Say }) {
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
          <p className="text-muted-foreground">{L(`It can be approved once the period ends on ${dmyFromDay(to)}.`, `يمكن اعتماده بعد انتهاء الفترة يوم ${dmyFromDay(to)}.`)}</p>
        )}
      </div>
    </div>
  )
}
