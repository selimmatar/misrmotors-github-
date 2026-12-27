// HR › Attendance › Performance (spec 2026-12-27): the score, the money on the worker's paper, the loader, the CEO-only
// view and the printed paper. Invented names and salaries only: real staff details never go into the repo.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { loadRange } from "../attendance/board"

test("loadRange reads more than 1000 scans (a read is capped at 1000 rows)", async () => {
  const punches: any[] = []
  let id = 1
  // 1,300 scans for one worker over the salary period 26 Nov → 25 Dec 2026
  for (let i = 0; punches.length < 1300; i++) {
    const day = new Date(Date.UTC(2026, 10, 26 + (i % 30))).toISOString().slice(0, 10)
    punches.push({ id: id++, source: "device", device_id: 1, device_pin: "1", employee_id: 1, punched_at: `${day}T0${7 + (i % 3)}:${String(i % 60).padStart(2, "0")}:00Z` })
  }
  const db = new FakeDb({ attendance_punches: punches, attendance_day_notes: [], attendance_holidays: [], attendance_settings: [] })
  db.maxRows = 1000
  const data = await loadRange(db, "2026-11-26", "2026-12-25")
  assert.equal(data.punches.get(1)?.length, 1300)
})
