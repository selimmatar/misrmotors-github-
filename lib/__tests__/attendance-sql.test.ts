// Attendance: the additive SQL file (spec 2026-12-22 §6). Written, applied only by the owner.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const sql = () => fs.readFileSync(path.join(REPO, "scripts/sql/2026-12-22-attendance.sql"), "utf8")
const TABLES = [
  "attendance_devices",
  "attendance_profiles",
  "attendance_punches",
  "attendance_device_users",
  "attendance_day_notes",
  "attendance_holidays",
  "attendance_raw_requests",
  "attendance_settings",
]

test("not-applied header; every table created if missing, with row level security and no policies", () => {
  const s = sql()
  assert.ok(s.startsWith("-- APPLIED 2026-12-23 (owner approved)."))
  for (const t of TABLES) {
    assert.ok(s.includes(`create table if not exists public.${t}`), t)
    assert.ok(s.includes(`alter table public.${t} enable row level security`), `rls ${t}`)
  }
  assert.ok(!/create policy/i.test(s), "no policies: server only")
})

test("additive: no drop, no delete, changes only its own tables; salaries are not stored here", () => {
  const s = sql()
  assert.ok(!/\bdrop\s/i.test(s))
  assert.ok(!/delete\s+from|truncate/i.test(s))
  for (const m of s.matchAll(/alter table\s+(?:if exists\s+)?(?:public\.)?(\w+)/gi)) assert.ok(TABLES.includes(m[1]), m[1])
  assert.ok(!/salary|basic_pay|iban|account_number/i.test(s))
})

test("a resent device batch is stored once; a device number belongs to one employee", () => {
  const s = sql().replace(/\s+/g, " ")
  assert.ok(s.includes("unique (device_id, device_pin, punched_at)"))
  assert.ok(s.includes("device_pin varchar(20) unique"))
  assert.ok(s.includes("check (source in ('device', 'link', 'manual'))"))
})
