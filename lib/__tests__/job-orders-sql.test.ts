// Maintenance job orders A1: the SQL file is written but not applied; it must only add new tables.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"
import { JOB_STATUSES, MAX_VISIT_WORKERS, ZONES } from "../job-orders/types"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const read = (f: string) => fs.readFileSync(path.join(REPO, f), "utf8")

test("A1 SQL is additive and every new table has RLS", () => {
  const sql = read("scripts/sql/2026-11-29-job-orders-a1.sql")
  assert.match(sql, /^-- WRITTEN, NOT APPLIED\./)
  for (const t of ["customer_sites","job_orders","job_order_assignments","job_order_slip_drafts","job_order_visits","job_order_visit_workers","job_order_parts","job_order_events"]) {
    assert.match(sql, new RegExp(`create table if not exists public\\.${t} \\(`))
    assert.match(sql, new RegExp(`alter table public\\.${t} enable row level security`))
  }
  assert.doesNotMatch(sql, /\bdrop\b|\btruncate\b|\bdelete from\b/i)
  assert.doesNotMatch(sql, /alter table public\.(?!(customer_sites|job_order\w*|job_orders)\b)/i) // no existing table altered
  assert.doesNotMatch(sql, /create policy/i)
})

test("types list the spec's statuses and zones", () => {
  assert.deepEqual([...ZONES], ["near","medium","far","outside_cairo"])
  assert.deepEqual([...JOB_STATUSES], ["open","assigned","visited","waiting_parts","fixed","closed","cancelled"])
  assert.equal(MAX_VISIT_WORKERS, 4)
})
