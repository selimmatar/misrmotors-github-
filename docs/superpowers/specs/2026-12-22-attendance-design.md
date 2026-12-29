# Attendance (device + worker link), CEO dashboard, monthly salary draft and bank sheet — design

Owner conversation 2026-12-22. Replaces §5.6 of 2026-11-23-job-orders-attendance-bonus-design.md for attendance; the
job-card rules there (field day = earliest/latest of punches and confirmed job cards) still apply.

## 1. Why
The owner bought a ZKTeco MB20 with ADMS (cloud push) and wants attendance in the ERP automatically, a CEO view of who
comes and leaves when, and salary deductions/extras that follow Egyptian Labour Law 14 of 2025, ending in a monthly
list the bank uses to transfer salaries.

## 2. Goals / non-goals / anti-goals
Goals
- G1 Receive every device punch (ADMS push) and match it to the right employee by the device user number.
- G2 Field workers check in/out from a personal link: two buttons «وصلت» / «مشيت», live selfie, real GPS, server time.
  Later the same flow moves to the WhatsApp business number (button opens the same page).
- G3 Device, link and confirmed job cards form ONE day record (scan in on the device, check out on the link is normal).
- G4 CEO dashboard: today board, monthly page per worker, fixes (missing punch, leave, sick, matching).
- G5 Monthly salary draft per worker under the rules in §4; CEO approves; then a bank transfer sheet.
Non-goals: saving customer locations / geofences (owner refused); GPS tracking during the day; WhatsApp now.
Anti-goals: the accountant seeing any of this (owner: "accountant sees nothing of this at all"); a deduction applied
without CEO approval of the month; anything changing existing tables, invoices or salary payment history.

## 3. Hard constraints
- New tables only (additive SQL, RLS on, no policies, service key). Applied by the owner after approval.
- Visible to CEO and admin only. Accountant role: no menu, no API access, no salary draft, no bank sheet.
- Times in Africa/Cairo. Server time is the truth for link punches; device punches carry device local time.
- Device is identified by its serial number (whitelist); unknown serials wait as "pending" for CEO approval.
- Link page refuses without location permission; photo is taken with the camera at the moment.
- Arabic for everything workers see and for the printed penalty rules sheet.

## 4. Rules (owner decisions 2026-12-22)
1. Hours 09:00–16:00, Saturday–Thursday. Friday and official holidays off (holiday list entered yearly, CEO confirms).
   A 30-minute break (13:00–13:30) inside the 7 hours, no scanning.
2. Lateness (arrival after 09:20; owner 2026-12-27, was 09:15) — owner confirmed:
   - arrival 09:21–10:00 → quarter day deducted; 10:01–12:00 → half day deducted; after 12:00 → absent (full day);
   - EXCEPTION "make-up": arrived by 10:00 and left at 17:00 or later → no deduction, allowed at most 5 times a month;
     from the 6th time the normal deduction applies. Arriving after 10:00 is never covered by make-up.
   - The first 3 late days of a month that are not make-ups get a written warning only; deductions start from the 4th.
     (Builder's call: a qualifying make-up is used first, so it does not consume a warning.)
3. Unexcused absence → one day's pay per day.
4. Leaving before 16:00 without permission → quarter, half or full day as for lateness; leaving 15:50 or later is free (owner 2026-12-27, was 15:45).
5. Missing punch (only in or only out) → no automatic deduction; shown "missing" for the CEO to fix; from the 3rd in a
   month treated as lateness.
6. Annual leave per law: 15 days first year, 21 from the second, 30 after 10 years or age 50+; casual up to 7/year, max
   2 at a time, taken from annual. Balance from hire date; carry-over up to 2 years.
7. Sick day with a medical report = excused. Pay per social insurance (75% first 90 days, then 85%); all workers are
   insured (owner).
8. Extra hours count only when approved by CEO/manager, or job-card field work after 16:00; 135% of hourly rate,
   200% Friday/holiday (170% night). Owner 2026-12-23: confirmed job-card time after 16:00 counts as extra by itself,
   no separate approval.
9. Perfect attendance bonus (no late, no absence in the month): yes, fixed amount set by the CEO. Owner 2026-12-23:
   a made-up late day (stayed till 17:00) still loses the bonus.
10. Legal cap: total deductions never above 5 days' basic pay in a month; anything beyond is flagged to the CEO.
11. Day rate = basic monthly salary ÷ 30; hourly = day rate ÷ 7 (builder's call, standard practice; shown on the draft).
12. Field workers use the link on days they don't pass the office; they may also use the office device. Confirmed job
    cards are the second proof.
13. A one-page penalty rules sheet in formal Arabic (these rules + location recorded at check-in/out), signed by each
    worker.

## 5. Parts
### 5.1 Receive (device)
- ADMS endpoints: `/iclock/cdata` (handshake GET, ATTLOG POST lines "PIN<TAB>YYYY-MM-DD HH:MM:SS<TAB>status<TAB>verify"),
  `/iclock/getrequest`, `/iclock/devicecmd`. Public paths, serial whitelist, duplicates ignored
  (unique device + PIN + time). Device last-seen time stored.
- Risk: device may only push over plain http while the site forces https. Fallback: a small relay that accepts http
  and forwards to https.
### 5.2 Worker link
- `/a/[secret]` per employee (new secret, hashed, can be turned off). Buttons «وصلت» / «مشيت» → camera selfie →
  GPS (high accuracy) → saved with server time, accuracy, photo; reply «تم تسجيل وصولك الساعة ٩:٠٧ ✓».
### 5.3 Day record (computed on read, never stored)
- In = earliest of device/link punches and confirmed job-card arrival; out = latest. Status: on time, late (band),
  make-up, absent, leave, sick, holiday, missing punch. Recomputed whenever a punch, note or job card changes.
### 5.4 CEO pages
- Today board; monthly page per worker (times, map pin + photo for link punches, late/early minutes, absences, leave,
  extra hours, leave balance); unmatched punches list; fixes with reason, all logged.
### 5.5 Month close
- Salary period: the 1st → the last day of the month (owner 2026-12-29; was 26th → 25th). The CEO may close a month
  early (Salaries tab, "closes on"), normally the day before pay; the next month starts the day after. The salary stays
  full; only the attendance days change. A month's closing day is locked once it or the next month is approved.
  The month-end reminder e-mail is cancelled (owner 2026-12-29).
- Draft per worker: basic, deductions by rule with reasons, extra hours, bonus, net. CEO edits/approves.
- Bank sheet (Excel) from approved drafts: name, national ID, bank, account number, net amount; in FAB's (First Abu
  Dhabi Bank Misr) payroll file format — template to be obtained from the bank.

## 6. Data (new tables)
attendance_devices, attendance_profiles (employee ↔ device PIN, link secret hash, office/field), attendance_punches
(source device|link|manual, time, GPS, accuracy, photo, raw, employee nullable = unmatched), attendance_day_notes
(leave/sick/permission/fix with reason and who), attendance_holidays, attendance_settings (hours, bands, amounts),
attendance_months (per employee per period, lines JSON, status draft/approved, approved_by/at — built as
`attendance_months` in part 2), attendance_leave_opening (leave days carried in, per employee and year).

## 7. Stages
1. Now: 5.1, 5.2, 5.3, 5.4 (works from setup day).
2. After the employee list with salaries and bank details is in HR: 5.5.

## 8. Approaches considered
- A (chosen): ERP receives ADMS push directly; link for field. No PC, no vendor software.
- B: ZKTeco software on an office PC syncing to the ERP — rejected: PC must stay on.
- C: WhatsApp location pins — rejected: pins can be chosen on the map, live location is not delivered to business
  numbers.

## 9. Staff
The staff list and salaries come from the CEO and are entered in HR inside the ERP — never written into the repo.
Owner 2026-12-22: everyone whose job is «صيانة» is field; the rest are office. Any employee may still use either the
device or the link.

## 10. Open (owner)
1. FAB payroll file template; full names, national IDs, FAB account numbers, hire dates.
2. Lawyer to confirm whether the 5-day monthly cap covers unpaid absence days or only disciplinary deductions (until
   then the draft shows absence days in full and flags anything above the cap for the CEO).

## 11. Builder decisions (2026-12-22)
- Worker check-in is a NEW personal link `/a/<secret>` with only the two buttons (simplest page); the existing photo
  link is untouched. Its POST lives under `/a/<secret>/punch` (not /api), so no auth rule changes.
- Selfie from a live camera stream (getUserMedia, front camera) drawn to a canvas — the gallery cannot be used.
- Device answers "OK" only after the punches are stored; on failure it gets an error and resends.
- Unknown device serials are recorded as "pending" and get no OK until the CEO approves them on the dashboard.
- Every /iclock request is kept (raw, trimmed) for 30 days — the only debugger on setup day.
- Device PINs are plain numbers kept in attendance_profiles (devices usually accept numbers only).
- Device times are Cairo wall-clock times converted with the Africa/Cairo zone (summer time included).
- MB20-VL has an HTTPS switch in Comm. › Cloud Server Setting; plain-http relay only if that fails.
- All code stays harmless while the tables are missing (shows "attendance not set up yet").
- Attendance counts from a "count-from" day (attendance_settings): set by itself the day the first device is approved
  or the first link made; the CEO can move it (never into the future). Per worker the start is the later of that day
  and the HR hire date, and it ends on the HR leaving date. Days outside are «لا يُحتسب»: scans still show, never an
  absence, no deduction. Someone who left during a salary period stays on that period's pages.

## 12. Builder decisions, part 2 — month close (2026-12-23)
- Salaries and bank accounts are read from HR's existing `employee_compensation` (active row, latest effective date);
  nothing about pay is stored twice. No salary row = "no salary in HR": not paid, not on the bank sheet — never 0.
- Day rate = basic ÷ 30, hour = day ÷ 7. Allowances are paid in full; deductions are on basic only. Someone hired or
  leaving inside the period gets basic and allowances × employed days ÷ 30. Days before the count-from day are paid.
- Lateness/early/missing deductions are capped at 5 days a month; absence days are deducted in full and flagged above
  5 for the CEO (§10.2). Sick days with a report are paid in full on the draft (owner to confirm full or 75 %).
- Approval freezes the month: the lines are copied into `attendance_months.lines`, and later day fixes do not change
  it. A month can be approved only once its period is over by the Cairo calendar (after its closing day). Reopen needs a reason, is logged
  (who/when/why) and never deletes; the frozen lines stay until it is approved again.
- Approve, approve-all, reopen and the bonus amount: CEO only. Admin can see and adjust, not approve.
- The CEO adjustment is one +/− amount with a required reason (e.g. night work at 170 %).
- Bank sheet: Excel, approved months only, column list in one place (`lib/attendance/bank.ts`) until FAB's template
  arrives; national ID and account are text cells; an empty bank name stays empty. A second sheet lists who is not
  on it and why. Part 2 has its own SQL file: until it is applied the Salaries tab says "not switched on yet".
- Rules sheet: printable A4 page in formal Arabic, every number read from the rules in code, a signature block; per
  worker from their page. A lawyer should read it once before it is signed.
- Holidays: a button adds the fixed Egyptian holidays of a year (and Sham El-Nessim from the Coptic Easter date);
  it never overwrites the CEO's own. Moon-based holidays are added by the CEO when the government announces them.
- Leave: calendar year. 15 days after 6 months of service, 21 from the second year, 30 after 10 years or age 50;
  plus days carried in (entered by the CEO). Casual: at most 7 a year and 2 in a row, refused when added.
