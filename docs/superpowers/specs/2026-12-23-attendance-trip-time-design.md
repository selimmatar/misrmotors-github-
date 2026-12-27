# Field workers: trip time to and from the office (trial month)

Owner decisions, 2026-12-23 (chat): field workers use the check-in link at customers; the office is the base, so the
trip between the office and the first / last place of the day is work time. Public transport makes the time per km
uncertain, so the first month is a trial: nothing changes a day by itself, the CEO approves or refuses each day.

## Rules

- **Office:** the pin the owner sent (30.0579224, 31.1902295, Midan Lebnan, Mohandessin). Kept in
  `attendance_settings` (`office_location` = "lat,lng"), changeable in Setup (paste a Google Maps link).
- **Trip time** = 15 min + 3 min per km, straight-line km from the office pin (`trip_formula` = "15,3", changeable in
  Setup). A press within 300 m of the pin (or within its GPS accuracy) is at the office: 0 min. Device, hand-added
  and job-card times have no location: 0 min.
- **Only field workers** (work group "field"), only on workdays, only link presses with a location.
- **Morning:** allowed arrival = 9:20 (owner 2026-12-27, was 9:15) + trip to the place of the day's arrival. All the late steps move with it.
- **Evening:** counted end = the leave press + trip back. Before 16:00 → the early-leave steps; after 16:00 →
  overtime, in 15-minute steps, only from 30 minutes. On a make-up day (late, stayed to 17:00) overtime counts from
  17:00 (my call: the hour to 17:00 pays back the lateness; asked the owner).
- **Not paid twice:** a job card that already gives extra time that day: the larger of the two counts, not both.
- **Check:** a leave press more than 500 m from every arrival press of that day is marked for the CEO.
- **Outside Cairo (owner, 2026-12-23, chat):** if any link press of the day is farther than 40 km from the office
  (changeable in Setup; kept as the third number of `trip_formula`, "15,3,40"), the day counts as a full attended
  day: no lateness, no early leaving, no missing "left", and no trip overtime (a 200 km trip back would otherwise
  be hours of overtime). Approved extra time and job cards still count. In the trial month it waits for the OK
  like any trip day. 40 km is my starting number (Greater Cairo fits inside it); asked the owner to confirm.

## Trial month: nothing automatic

- Without a decision the day counts exactly as today (no trip). A day where the trip would change anything
  (status, late or early steps, make-up, extra time) shows "Trip: needs your OK".
- One tap: **Approve** (the day counts with the trip, both ends) or **Refuse** (stays as is). Undo by cancelling the
  note. Stored as a day note: `travel` (approved) / `travel_no` (refused) — needs the owner's OK to add these two
  kinds to the `attendance_day_notes` kind list (the only database change).
- Where: a "Trips waiting for your OK" card on This month, the trip line on each day of a worker's month, a small
  mark on Today. Salaries: a month with undecided trips is flagged and "approve all" skips it, like missing scans.
- After the month: look at the real trips together and set the final numbers (then maybe an automatic mode).

## Approaches considered

1. Fixed later start (e.g. 10:00) for all field workers — rejected: free time for near jobs, not enough for far.
2. Google Maps travel times — rejected for now: no reliable public-transport times in Cairo, needs a paid key.
3. Distance from the office pin with a formula, CEO approves each day in a trial month — chosen.
