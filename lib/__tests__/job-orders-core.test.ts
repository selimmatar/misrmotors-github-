// Maintenance job orders A1: numbers, status rules and the event log.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { jobNumber, nextJobNumber } from "../job-orders/numbers"
import { statusAfterVisit, canAssign } from "../job-orders/status"
import { logEvent } from "../job-orders/events"

test("job numbers", () => {
  assert.equal(jobNumber(2026, 118), "JOB-2026-0118")
  assert.equal(jobNumber(2026, 12345), "JOB-2026-12345")
})

test("next job number restarts each year", async () => {
  const db = new FakeDb({ job_orders: [{ id: 1, job_number: "JOB-2026-0007" }, { id: 2, job_number: "JOB-2025-0099" }] }) as any
  assert.equal(await nextJobNumber(db, 2026), "JOB-2026-0008")
  assert.equal(await nextJobNumber(db, 2027), "JOB-2027-0001")
})

test("status after a visit", () => {
  assert.equal(statusAfterVisit("assigned", "fixed"), "fixed")
  assert.equal(statusAfterVisit("assigned", "needs_parts"), "waiting_parts")
  assert.equal(statusAfterVisit("waiting_parts", "another_visit"), "visited")
  assert.equal(statusAfterVisit("cancelled", "fixed"), "cancelled")
  assert.equal(statusAfterVisit("closed", "needs_parts"), "closed")
})

test("canAssign", () => {
  for (const s of ["open", "assigned", "visited", "waiting_parts"] as const) assert.equal(canAssign(s), true)
  for (const s of ["fixed", "closed", "cancelled"] as const) assert.equal(canAssign(s), false)
})

test("logEvent never throws", async () => {
  const db = new FakeDb({}) as any
  await logEvent(db, { jobId: 1, actor: { id: null, name: "x" }, action: "a" })
  const broken = { from() { throw new Error("boom") } }
  await logEvent(broken, { jobId: 1, actor: { id: null, name: "x" }, action: "a" })
})

test("logEvent writes the event row and survives a failed insert", async () => {
  const db = new FakeDb({ job_order_events: [] }) as any
  await logEvent(db, { jobId: 5, actor: { id: "u1", name: "Sam" }, action: "assigned", details: { a: 1 } })
  assert.equal(db.tables.job_order_events.length, 1)
  assert.equal(db.tables.job_order_events[0].action, "assigned")
  assert.equal(db.tables.job_order_events[0].actor_name, "Sam")
  db.failOn["job_order_events:insert"] = "down"
  await logEvent(db, { jobId: 5, actor: { id: null, name: "Sam" }, action: "again" })
  assert.equal(db.tables.job_order_events.length, 1)
})
