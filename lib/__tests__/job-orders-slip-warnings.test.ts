// Job orders: warning when a slip says fixed while a part is still needed (owner decision A: warn, do not block).
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import { fixedButPartsNeeded } from "../job-orders/slip-warnings"

test("fixed with a needed part warns; other cases do not", () => {
  assert.equal(fixedButPartsNeeded("fixed", [{ name: "سير مروحة", state: "needed" }]), true)
  assert.equal(fixedButPartsNeeded("fixed", [{ name: "فلتر", state: "installed" }]), false)
  assert.equal(fixedButPartsNeeded("fixed", [{ name: "  ", state: "needed" }]), false, "an empty row is ignored")
  assert.equal(fixedButPartsNeeded("needs_parts", [{ name: "سير", state: "needed" }]), false)
  assert.equal(fixedButPartsNeeded(null, [{ name: "سير", state: "needed" }]), false)
  assert.equal(fixedButPartsNeeded("fixed", []), false)
})

test("slip check screen shows the warning and still lets the manager confirm", () => {
  const src = fs.readFileSync(`${process.env.REPO_ROOT}/components/job-orders/slip-check.tsx`, "utf8")
  assert.ok(src.includes("fixedButPartsNeeded("))
  assert.ok(src.includes('t("jobs.fixed-needed-warning")'))
  assert.ok(src.includes('t("jobs.confirm-anyway")'))
})
