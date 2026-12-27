# HR Performance tab and worker paper — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A CEO-only Performance tab under HR › Attendance (score, graphs, money), plus a printable A4 Arabic paper per worker.

**Architecture:** A pure score module works from the day results the salaries already use. A loader builds six salary
months for every worker and takes the money from `monthRows` and `advancesView`. One GET view feeds the React tab,
and one GET route returns the print HTML. No database change.

**Tech Stack:** Next.js 16 route handlers, React client components (shadcn/ui, inline SVG charts), node:test with FakeDb.

**Spec:** docs/superpowers/specs/2026-12-27-hr-performance-design.md

## Global Constraints

- CEO only, through `attendanceCeo(request)`. Admin gets 403 on the performance view and on the paper.
- The weights are 50 / 30 / 20. A point of on-time is lost per 10 minutes. Overtime gives 2 points an hour, capped at 20.
- The grade bands are ≥90, ≥75, ≥60, below 60.
- Money is never recomputed. The paper rows add up to `draft.net` exactly.
- Tests use invented names only. Never real staff names or salaries.
- No DB change. The phone page and the salary rules stay unchanged.
- The paper is formal Arabic, `dir="rtl"`, A4 (`@page { size: A4; margin: 0 }`), one `<section>` per worker. Names go through `escapeHtml`, and the response is sent `no-store`.
- Every new test file goes into lib/__tests__/run-tests.sh: both the files list and the `for suite in` loop.

## Review Focus

1. A month before attendance started: no score, never 0 or NaN. The screen and the paper say "no data yet".
2. A worker with no salary in HR: they get a score, but no money block on the screen or the paper.
3. A month with more than 1000 scans: every scan is counted (paging in `loadRange`).
4. A name containing `<` or `&` prints as text, never as markup.
5. Printing one worker shows no other worker's name anywhere on the page.

---

### Task 1: `loadRange` reads every page of scans

**Files:** Modify `lib/attendance/board.ts` (the punches query in `loadRange`) and `lib/__tests__/fake-db.ts`
(add `maxRows`). Test in `lib/__tests__/attendance-performance.test.ts`.

- [ ] Add `maxRows: number | null = null` to FakeDb. In `shape`, after the window: `if (this.db.maxRows !== null) out = out.slice(0, this.db.maxRows)`.
- [ ] Test `loadRange reads more than 1000 scans`: seed 1,300 device punches for one employee over 26 Nov → 25 Dec 2026, set `db.maxRows = 1000`, and assert that the total punches loaded is 1300. Watch it fail.
- [ ] Page the query with `.order("punched_at").order("id").range(a, a + 999)` until a page has fewer than 1000 rows. Watch the test pass.

### Task 2: the pure score and the paper money

**Files:** Create `lib/attendance/performance.ts`.

**Produces:**
- `PERF = { attendance: 50, onTime: 30, overtime: 20, minutesPerPoint: 10, pointsPerHour: 2 }`
- `type Grade = "excellent" | "very_good" | "good" | "attention"`
- `gradeOf(score: number): Grade`
- `GRADE_AR: Record<Grade, string>` and `GRADE_EN: Record<Grade, string>`
- `interface MonthScore { counted; workdays; attended; excused; absent; missing; lateDays; lateMinutes; earlyMinutes; extraMinutes; parts: { attendance; onTime; overtime }; score; grade; partial }`
- `monthScore(days: DayResult[], extraMinutes: number, periodEnded: boolean): MonthScore | null`. `workdays` is the number of days with `workday === true`. `partial` is `!periodEnded || counted < workdays`.
- `interface PaperRow { key: string; ar: string; en: string; amount: number; bold?: boolean }`
- `paperMoney(draft: Draft): PaperRow[]`: the grouping table in the spec. Zero rows are dropped except basic and the net.

Tests:
- `score parts`: 20 on time, 2 late (35 + 25 min), 2 leave, 1 absent, 0 early, 300 extra minutes. The expected values are attendance round(50 × 22/23) = 48, onTime round(30 − 6) = 24, overtime 10, and a score of 82, "very_good".
- `no counted day is no score`: all `not_counted` or `future` days give null.
- `all leave keeps the full attendance part`.
- `caps`: 900 late minutes gives onTime 0, and 15 hours of overtime gives 20.
- `grade bands`: 90 → excellent, 89 → very_good, 75 → very_good, 74 → good, 60 → good, 59 → attention.
- `partial`: when periodEnded is false, or counted < workdays, partial is true.
- `paper rows add up to the net`: a draft with all the line kinds. The sum of the rows except the net equals `draft.net`, and the last row is the net.

### Task 3: the loader

**Files:** Create `lib/attendance/performance-board.ts`.

**Produces:** `performanceBoard(db, month: string, now: Date): Promise<PerformanceBoard | null>` (null for a bad month), with:

```
PerformanceBoard = { month, from, to, months: string[6] (oldest first, ends with month), countFrom,
  people: PersonPerformance[], approved: boolean (every money row of `month` approved) }
PersonPerformance = { employeeId, name, department: string|null, workGroup,
  history: { month, score: MonthScore|null }[6],
  days: { day, status, workday, inAt, lateMinutes, earlyMinutes, extraMinutes }[] (the chosen month),
  money: { rows: PaperRow[], net, approved: boolean } | null, advanceLeft: number }
```

- For each of the six months, use `salaryPeriod`. Skip the month (null scores) when there is no count-from day or `period.to < countFrom`. Otherwise call `loadRange` once for the month, then `employeeDays` and `summarisePeriod` per person.
- People: `loadEmployees(db, from of the oldest month)`, filtered to those hired on or before the chosen period's end. The department name comes from `departments` through `hr_employees.department_id`. A missing departments table gives null.
- Money: `monthRows(db, month, now)`. A row with status `no_salary` gives null money. `advancesView(db, month)` gives the sum of `left` over the `active` advances per employee, or 0 when the table is missing.

Tests (FakeDb, invented names):
- `months before count-from have no score`.
- `the chosen month's days and score`.
- `no salary means no money`.
- `money rows match the salary draft net`.

### Task 4: the API and the paper

**Files:** Modify `app/api/hr/attendance/route.ts` (add `view === "performance"`). Create
`lib/attendance/paper-html.ts` and `app/api/hr/attendance/paper/route.ts`.

- [ ] `view=performance`: when `!attendanceCeo(request)` return 403 `{ error: "ceo_only" }`. Otherwise return `{ ready: true, ...board }`.
- [ ] `performancePaperHtml({ board, employeeId?, logoDataUri }): string`. It makes one A4 `<section class="pg">` per person (only the one person when employeeId is given) with the parts listed in the spec. It is formal Arabic and has an escaped name. Money is marked "مبدئي" when not approved. A person with no score gets "لا توجد بيانات حضور لهذا الشهر بعد".
- [ ] The paper route: when `attendanceAllowed` is false or `attendanceCeo` is false, return 403. A bad month returns 400. An unknown employee returns 404. On success it sends `text/html`, `no-store`.

Tests:
- `admin gets 403 on the performance view and on the paper`, with role headers.
- `one worker's paper names only them`: seed 2 invented workers. The paper for one has 1 section and does not contain the other's name.
- `names are escaped`: a name `A <b>&` prints as `A &lt;b&gt;&amp;`.
- `no salary gives no money table`.

### Task 5: the screen

**Files:** Create `components/attendance/performance.tsx` and `components/attendance/performance-view.ts` (pure helpers).
Modify `components/attendance/attendance-panel.tsx` (prop `ceo`, the tab, the view), `components/attendance/view.ts`
(the `Loaded` performance variant) and `components/modules/hr-management-module.tsx` (`<AttendancePanel ceo={userRole === "ceo"} />`).

- [ ] Pure helpers, tested:
  - `ringDash(score, circumference)`
  - `sparkPath(values: (number|null)[], w, h, min, max)`: gaps at null.
  - `calendarCells(days, from)`: leading blanks from Saturday, then one cell per day.
  - `teamAverage(people, monthIndex)`: ignores null.
  - `ranking(people)`: by score, highest first, null last.
- [ ] The tab follows the approved mockup in parts and order. It uses the panel's month picker. The print buttons open `/api/hr/attendance/paper?month=…[&employee_id=…]` in a new tab.
- [ ] The tab is shown only when `ceo` is true.

Tests: the helper tests, and a `panel shows the Performance tab only for the CEO` source check.

### Task 6: register and verify

- [ ] Add `attendance-performance` to run-tests.sh (the files list and the loop).
- [ ] Run the quick runner on the attendance suites and tsc: no new TS errors.
- [ ] Run the full suite: 145 runs, 0 fails.
