// Job orders A2a, task 1: the additive SQL file and reads that survive missing tables (the area is live).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { FakeDb } from "./fake-db"
import { readOptional } from "../job-orders/a2-read"

const sql = () => fs.readFileSync(`${process.env.REPO_ROOT}/scripts/sql/2026-11-30-job-orders-a2a.sql`, "utf8")

test("sql file is additive, has RLS on every new table and the not-applied header", () => {
  const s = sql()
  assert.ok(s.startsWith("-- WRITTEN, NOT APPLIED."))
  assert.ok(!/\bdrop\b/i.test(s), "no drop")
  for (const m of s.matchAll(/alter table\s+(?:if exists\s+)?(?:public\.)?(\w+)/gi)) assert.ok(m[1].startsWith("job_order_"), `alter only job tables: ${m[1]}`)
  for (const t of ["job_order_quotes", "job_order_quote_lines", "job_order_reservations"]) {
    assert.ok(s.includes(`create table if not exists public.${t}`), t)
    assert.ok(s.includes(`alter table public.${t} enable row level security`), `rls ${t}`)
  }
})

test("missing tables read as empty; other errors throw", async () => {
  const db = new FakeDb({ job_order_quotes: [{ id: 1 }] }) as any
  assert.deepEqual(await readOptional(db.from("job_order_quotes").select("*")), [{ id: 1 }])
  for (const code of ["PGRST205", "42P01"]) {
    db.failOn["job_order_quotes:select"] = "missing"
    db.failCode["job_order_quotes:select"] = code
    assert.deepEqual(await readOptional(db.from("job_order_quotes").select("*")), [], code)
  }
  db.failCode["job_order_quotes:select"] = "XX000"
  await assert.rejects(() => readOptional(db.from("job_order_quotes").select("*")))
})
