// The document-number counters table has RLS on and no policies (server-only). Every call that takes a number
// must go through the server key, or it fails for a logged-in user.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"
import path from "node:path"

const REPO = process.env.REPO_ROOT || path.resolve(__dirname, "..", "..", "..", "..")
const NUMBER_FNS = /\.rpc\("(generate_so_number|generate_po_number|generate_quotation_number|generate_product_sku)"\)/

test("number-taking routes call the counters through the server key", () => {
  const files = [
    "app/api/sales-orders/route.ts",
    "app/api/purchase-orders/route.ts",
    "app/api/sales-quotations/route.ts",
    "app/api/sales-quotations/approve/route.ts",
  ]
  for (const f of files) {
    const src = fs.readFileSync(path.join(REPO, f), "utf8")
    for (const line of src.split("\n").filter((l) => NUMBER_FNS.test(l))) {
      const client = line.match(/await (\w+(?:\(\))?)\.rpc\(/)?.[1] ?? ""
      if (client === "createAdminClient()") continue
      const declared = new RegExp(`const ${client} = (await )?(\\w+)\\(`).exec(src)?.[2]
      assert.equal(declared, "createAdminClient", `${f}: ${line.trim()}`)
    }
  }
})
