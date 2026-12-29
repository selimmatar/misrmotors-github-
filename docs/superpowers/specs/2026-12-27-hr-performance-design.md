# HR › Attendance › Performance tab and the worker's printed paper — design

Approved by the owner on 2026-12-27 from the mockup (artifact "HR performance tab mockup", boards
"HR · Performance tab" and "Printed paper · one worker (A4)"): "Perfect".

## Intent

The owner wants to see, per salary month, how each worker did on attendance, lateness and overtime, as one overall
score with graphs that "look cool". They also want to print one A4 paper per worker each month to hand to them
("I want to be able to print this for each worker to give him his paper").

## Decisions the owner made

- Only the owner sees the tab: the CEO role. Admin and everyone else do not see it, and the API refuses them.
- The tab shows money.
- Workers never see their graphs on their phone page. That page stays "counts only, never money".
- The paper shows only that worker's own numbers. That includes their own money for the month, and no other names,
  no rank and no team average.
- Score out of 100 (mockup): attendance 50, on time 30, overtime 20.
- Grades: 90 and up "ممتاز / Excellent", 75 "جيد جدًا / Very good", 60 "جيد / Good", below 60
  "يحتاج إلى تحسين / Needs attention".
- The paper is in formal Arabic, one A4 page per worker. Print one worker, or all workers at once.

## The score (pure, `lib/attendance/performance.ts`)

The score is worked out from the same day results the salaries use (`employeeDays` → `summarisePeriod`), over the
salary period (1st → the day it closes).

- **Counted working days:** the days whose status is one of on_time, late, absent, leave, sick, excused,
  missing_in or missing_out. Days that are off, a holiday, not counted, in the future, waiting or open are left out.
  A month in progress therefore counts only its finished days.
- **Attended:** on_time + late + missing_in + missing_out. The worker came; a missing scan is fixed separately.
- **Excused:** leave + sick + excused. They do not count against the worker.
- **Attendance part:** round(50 × min(1, attended ÷ (counted − excused))). It is 50 when every counted day is
  excused.
- **On-time part:** round(max(0, 30 − (late minutes + early-leave minutes) ÷ 10)). Only the minutes the salary
  rules count are used: past the grace (a late or early step: 20 minutes late, leaving from 15:50), never on a permission day or an absence.
  Lateness that was made up is still counted, the same as for the perfect-attendance bonus.
- **Overtime part:** round(min(20, overtime hours × 2)). Overtime hours are summarisePeriod's extraMinutes ÷ 60:
  approved extra time, job-card time and approved trip time.
- **No counted day** gives no score (null). It is never 0 or 100.
- **Partial:** the period has not ended, or fewer days were counted than the period's working days (counting
  started mid-period, or the worker was hired or left during it). Partial months still get a score; the screen
  and the paper say "partial month: N of M working days".

## Money (from the salaries, never recomputed)

Money comes from `monthRows` (the live draft, or the frozen approved month). Nothing is recomputed: overtime pay,
deductions and the net are the salary draft's own lines. The paper groups the draft lines, and its rows always add
up to the draft's net:

| Paper row | Draft lines |
|---|---|
| الراتب الأساسي | basic |
| البدلات | allowances |
| العمل الإضافي | extra_workday + extra_dayoff |
| المكافأة | bonus |
| خصم الغياب والتأخير | absence + lateness |
| التأمينات والضرائب | insurance + tax |
| أخرى | other, and any line of an unknown kind |
| تسوية | adjust |
| قسط السلفة | advance |
| صافي المبلغ | net |

Zero rows are left out, except the basic salary and the net. "المتبقي من السلفة" is what is still owed once
this month's installment is paid, as of this month: approved months before it, then this month's own installment.
Advances given after the month, or stopped by its end, are left out (`advanceOwedAfter`). A worker with no salary in HR gets no money block. A month that is not
approved yet is marked "مبدئي — لم تُعتمد رواتب الشهر بعد" (my call, below).

## The screen (CEO only)

HR › Attendance gets a new **Performance** tab, shown only when the signed-in role is ceo. It uses the month picker
the other tabs use, and its parts follow the approved mockup:

- person chips (All staff + each worker) and a print button;
- the score ring with its three parts, and the 6-month score line;
- the team ranking;
- 4 tiles with small lines: attendance %, late minutes, overtime hours, absences;
- the attendance heatmap (all staff × days), or one worker's calendar;
- arrival times as dots against 9:00;
- lateness over 6 months against the team average;
- overtime per month, and who did it;
- money tiles;
- a month-by-month table and the team table.

The six months are the chosen salary month and the five before it. Months that end before the attendance count-from
day show as "no data yet". Only the people employed during the chosen period are listed and printed; their six
months of history come with them.

## The paper (CEO only)

`GET /api/hr/attendance/paper?month=YYYY-MM[&employee_id=N]` returns server-made HTML: A4, one page per worker
(only that worker when employee_id is given), formal Arabic, right to left, with the company logo. It has:

- the header;
- the score ring with its three parts and the change from last month;
- 6 count tiles;
- the daily calendar;
- the arrival dots;
- the 6-month score line;
- the money table;
- the score rules;
- signature lines.

Names are HTML-escaped. The response is sent with no-store.

## Also fixed (found while building)

`loadRange` read the scans in one query. A read is capped at 1000 rows, so a busy month would silently lose scans,
on the salaries too. It now reads them page by page, as `lib/reports/views.ts` does.

## Not changed

- No database change; everything is worked out when read.
- The salary rules and the worker's phone page are not changed.

## My calls (D8), for the owner to check

1. A paper printed before the month is approved shows the money marked "مبدئي" (draft).
2. A partial month shows its score with "partial month: N of M working days".
3. Only lateness past the 20-minute grace counts against "on time" (not on permission days or absences). Lateness
   made up by staying until 17:00 still counts, the same as for the perfect-attendance bonus.
4. Both accounts with the CEO role see the tab. Admin accounts do not.
5. Office staff do not get overtime adjusted; their score uses the same 50/30/20 weights ("Perfect" on the mockup).
