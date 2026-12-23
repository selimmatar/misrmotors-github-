// The device receiver (spec 2026-12-22 §5.1): handshake, pending devices, check-ins stored once, OK only after storing.
import test from "node:test"
import assert from "node:assert/strict"
import { FakeDb } from "./fake-db"
import { handleIclock, parseAttlog, parseUsers } from "../attendance/adms"

const NOW = new Date("2026-12-23T07:30:00Z")
const req = (method: string, path: string, query: string, body = "") => ({
  method,
  path,
  query: new URLSearchParams(query),
  body,
  now: NOW,
})
const seed = (status = "active") =>
  new FakeDb({
    attendance_devices: [{ id: 1, serial_no: "MB20ABC", status, last_seen_at: null }],
    attendance_profiles: [{ employee_id: 4, device_pin: "4", work_group: "office" }],
    attendance_punches: [],
    attendance_device_users: [],
    attendance_raw_requests: [],
  })

test("parse: tab lines in Cairo time; bad lines skipped and counted", () => {
  const p = parseAttlog("4\t2026-12-23 09:02:11\t0\t1\t0\n\nx\t2026-12-23 09:03:00\t0\t1\n7\tnot a time\t0\t1\n")
  assert.equal(p.total, 3)
  assert.equal(p.skipped, 2)
  assert.equal(p.lines[0].at.toISOString(), "2026-12-23T07:02:11.000Z")
  assert.equal(p.lines[0].status, 0)
  assert.deepEqual(parseUsers("USER PIN=4\tName=Hamouda\tPri=0\nOPLOG 4\t0\t2026-12-23 09:00:00\nUSER PIN=abc\tName=x"), [
    { pin: "4", name: "Hamouda" },
  ])
})

test("handshake names the serial and asks for check-ins in real time", async () => {
  const db = seed()
  const r = await handleIclock(db, req("GET", "cdata", "SN=MB20ABC&options=all&pushver=2.4.1"))
  assert.equal(r.status, 200)
  assert.match(r.body, /^GET OPTION FROM: MB20ABC\n/)
  assert.match(r.body, /\nRealtime=1\n/)
  assert.match(r.body, /\nTransFlag=TransData AttLog/)
  assert.equal(db.tables.attendance_raw_requests.length, 1)
})

test("a new serial is recorded as pending: handshake yes, check-ins refused (the device keeps them)", async () => {
  const db = seed()
  const hs = await handleIclock(db, req("GET", "cdata", "SN=NEW123&options=all"))
  assert.equal(hs.status, 200)
  const added = db.tables.attendance_devices.find((d) => d.serial_no === "NEW123")
  assert.equal(added?.status, "pending")
  const post = await handleIclock(db, req("POST", "cdata", "SN=NEW123&table=ATTLOG", "4\t2026-12-23 09:02:11\t0\t1\n"))
  assert.equal(post.status, 503)
  assert.equal(db.tables.attendance_punches.length, 0)
  const poll = await handleIclock(db, req("GET", "getrequest", "SN=NEW123"))
  assert.equal(poll.body, "OK")
})

test("check-ins are stored with the matched employee, unmatched numbers kept empty, resent batch stored once", async () => {
  const db = seed()
  const body = "4\t2026-12-23 09:02:11\t0\t1\t0\n9\t2026-12-23 09:05:00\t0\t15\t0\n"
  const r = await handleIclock(db, req("POST", "cdata", "SN=MB20ABC&table=ATTLOG&Stamp=1", body))
  assert.equal(r.status, 200)
  assert.equal(r.body, "OK: 2")
  const rows = db.tables.attendance_punches
  assert.equal(rows.length, 2)
  assert.equal(rows.find((p) => p.device_pin === "4")?.employee_id, 4)
  assert.equal(rows.find((p) => p.device_pin === "9")?.employee_id, null)
  assert.equal(rows[0].source, "device")
  assert.equal(rows[0].punched_at, "2026-12-23T07:02:11.000Z")
  await handleIclock(db, req("POST", "cdata", "SN=MB20ABC&table=ATTLOG", body))
  assert.equal(db.tables.attendance_punches.length, 2)
})

test("no OK when the check-ins cannot be stored; tables missing → not ready", async () => {
  const db = seed()
  db.failOn["attendance_punches:upsert"] = "boom"
  const r = await handleIclock(db, req("POST", "cdata", "SN=MB20ABC&table=ATTLOG", "4\t2026-12-23 09:02:11\t0\t1\n"))
  assert.equal(r.status, 500)
  assert.doesNotMatch(r.body, /OK/)
  const missing = new FakeDb({})
  missing.failOn["attendance_devices:select"] = "relation does not exist"
  missing.failCode["attendance_devices:select"] = "42P01"
  const m = await handleIclock(missing, req("GET", "cdata", "SN=MB20ABC"))
  assert.equal(m.status, 503)
})

test("a device switched off gets no OK; names from the device are saved; other paths answer OK", async () => {
  const off = seed("off")
  assert.equal((await handleIclock(off, req("POST", "cdata", "SN=MB20ABC&table=ATTLOG", "4\t2026-12-23 09:02:11\t0\t1\n"))).status, 403)
  const db = seed()
  const u = await handleIclock(db, req("POST", "cdata", "SN=MB20ABC&table=OPERLOG", "USER PIN=9\tName=Atef\tPri=0\n"))
  assert.equal(u.body, "OK")
  assert.equal(db.tables.attendance_device_users[0].name, "Atef")
  assert.equal((await handleIclock(db, req("POST", "devicecmd", "SN=MB20ABC", "ID=1&Return=0&CMD=INFO"))).body, "OK")
  assert.equal((await handleIclock(db, req("GET", "ping", "SN=MB20ABC"))).body, "OK")
  assert.equal((await handleIclock(db, req("GET", "cdata", ""))).status, 400)
})
