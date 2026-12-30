// Minimal in-memory stand-in for the Supabase client, shared by the Batch 2 tests. It supports only what
// lib/returns.ts, lib/return-lines.ts and lib/invoicing.ts call. Each statement waits a random few ms (jitter) and
// then matches AND applies in one synchronous step, so a guarded UPDATE/DELETE behaves like a single SQL
// statement: two requests that read the same state can race, but only one guarded write can win.
export type Row = Record<string, any>

const PK: Record<string, string> = {
  users: "user_id",
  product_returns: "return_id",
  return_items: "return_item_id",
  inventory: "inventory_id",
  inventory_batches: "batch_id",
  supplier_credits: "credit_id",
  idempotency_log: "id",
  accounts_receivable: "invoice_id",
  sales_order_items: "so_item_id",
  delivery_permits: "permit_id",
  dp_requests: "request_id",
  delivery_permit_items: "item_id",
  purchase_orders: "po_id",
  purchase_order_items: "po_item_id",
  goods_receipts: "receipt_id",
  goods_receipt_lines: "line_id",
  warehouse_transfers: "transfer_id",
  warehouse_transfer_items: "item_id",
  inventory_transactions: "transaction_id",
  products: "product_id",
  sales_orders: "so_id",
  accounts_payable: "invoice_id",
  ap_invoice_lines: "line_id",
  payment_schedules: "schedule_id",
  supplier_payments: "payment_id",
  customer_payments: "payment_id",
  customer_credits: "credit_id",
  balance_entries: "entry_id",
  po_requests: "request_id",
  po_request_items: "item_id",
  sales_quotations: "id",
  sales_quotation_items: "id",
  workflow_events: "event_id",
  eta_item_codes: "code_id",
  eta_code_memory: "memory_id",
  eta_documents: "doc_id",
  eta_signers: "signer_id",
  eta_received_documents: "received_id",
  ap_portal_links: "link_id",
  ap_line_pair_memory: "memory_id",
  customer_tax_identities: "identity_id",
  invoice_email_log: "log_id",
  document_email_log: "log_id",
  job_orders: "id",
  customer_sites: "id",
  job_order_assignments: "id",
  job_order_events: "id",
  job_order_slip_drafts: "id",
  job_order_visits: "id",
  job_order_visit_workers: "id",
  job_order_parts: "id",
  job_order_quotes: "id",
  job_order_quote_lines: "id",
  job_order_reservations: "id",
  job_order_advances: "id",
  job_order_advance_jobs: "id",
  job_order_advance_payments: "id",
  job_order_purchases: "id",
  job_order_purchase_lines: "id",
  job_order_stock_moves: "id",
  attendance_devices: "id",
  attendance_punches: "id",
  attendance_device_users: "id",
  attendance_day_notes: "id",
  attendance_raw_requests: "id",
  attendance_advances: "id",
  job_slip_booklets: "id",
}
// Unique constraints; NULLs are distinct (Postgres semantics).
const UNIQUE: Record<string, string[][]> = {
  job_slip_booklets: [["initials", "booklet_no"], ["employee_id", "booklet_no"]],
  users: [["email"], ["username"], ["auth_user_id"]],
  inventory: [["product_id", "warehouse_id", "is_returned"]],
  idempotency_log: [["operation_type", "idempotency_key"]],
  accounts_receivable: [["invoice_number"]],
  accounts_payable: [["invoice_number"]],
  invoice_delivery_permits: [["permit_id"]],
  delivery_permits: [["permit_no"]],
  goods_receipts: [["grn_number"]],
  sales_orders: [["so_number"]],
  purchase_orders: [["po_number"]],
  sales_quotations: [["quotation_number"]],
  job_order_quotes: [["quotation_id"]],
  po_requests: [["request_number"]],
  eta_item_codes: [["item_code"]],
  eta_code_memory: [["normalized_name"]],
  eta_documents: [["invoice_id", "document_type", "environment", "version"]],
  eta_signers: [["key_hash"]],
  eta_received_documents: [["uuid", "environment"]],
  ap_portal_links: [["received_id", "ap_invoice_id"]],
  ap_line_pair_memory: [["supplier_id", "portal_name", "portal_code", "our_key"]],
  invoice_email_log: [["claim_key"]],
  job_orders: [["job_number"]],
  job_order_visits: [["slip_number"], ["draft_id"]],
  job_order_visit_workers: [["visit_id", "employee_id"]],
  job_order_advances: [["es_number"]],
  job_order_advance_jobs: [["advance_id", "job_id"]],
  job_order_purchases: [["pur_number"]],
  attendance_devices: [["serial_no"]],
  attendance_profiles: [["employee_id"], ["device_pin"], ["link_secret_hash"]],
  attendance_punches: [["device_id", "device_pin", "punched_at"]],
  attendance_device_users: [["device_id", "device_pin"]],
}
// Column defaults applied on insert (as the database does).
const DEFAULTS: Record<string, Row> = {
  eta_documents: { environment: "real", version: 1 },
}
const STAMP_CREATED_AT = new Set(["product_returns", "accounts_receivable", "return_items", "job_orders", "job_order_assignments", "job_order_slip_drafts", "job_order_visits", "job_slip_booklets"])

export class FakeDb {
  tables: Record<string, Row[]> = {}
  /** "table:op" -> error message; the statement fails (always) */
  failOn: Record<string, string> = {}
  /** "table:op" -> the error code a failOn failure carries (default XX000), e.g. 42P01 for a missing table */
  failCode: Record<string, string> = {}
  /** "table:op" -> number of calls that still succeed before the failure in failOn starts */
  failAfter: Record<string, number> = {}
  /** table -> columns that do not exist yet (SQL not applied): a select naming one, or a write carrying one, fails with 42703 */
  missingColumns: Record<string, string[]> = {}
  /** like PostgREST's row cap (1000 on Supabase): a read returns at most this many rows, also within a range */
  maxRows: number | null = null
  seq: Record<string, number> = {}
  jitter = true
  clock = Date.parse("2026-10-08T10:00:00Z")
  calls: Record<string, number> = {}

  constructor(seed: Record<string, Row[]> = {}) {
    for (const [name, rows] of Object.entries(seed)) this.tables[name] = rows.map((r) => ({ ...r }))
    for (const [table, pk] of Object.entries(PK)) {
      this.seq[table] = Math.max(0, ...(this.tables[table] || []).map((r) => Number(r[pk]) || 0))
    }
  }
  /** rpc name -> handler (Batch 4A: get_next_grn_number, generate_product_sku) */
  rpcHandlers: Record<string, (args: any) => any> = {}
  grnSeq = 0
  skuSeq = 0
  async rpc(name: string, args: any = {}) {
    await this.tick()
    const key = `rpc:${name}`
    this.calls[key] = (this.calls[key] || 0) + 1
    if (this.failOn[key]) return { data: null, error: { message: this.failOn[key], code: "XX000" } }
    // A handler that throws { code, message, hint } answers like a raised Postgres exception (PostgREST error).
    if (this.rpcHandlers[name]) {
      try {
        return { data: this.rpcHandlers[name](args), error: null }
      } catch (e: any) {
        return { data: null, error: e && typeof e === "object" && "code" in e ? e : { message: String(e?.message || e), code: "XX000" } }
      }
    }
    if (name === "get_next_grn_number") return { data: ++this.grnSeq, error: null }
    if (name === "generate_product_sku") return { data: `SKU-${100000 + ++this.skuSeq}`, error: null }
    return { data: null, error: { message: `unknown rpc ${name}`, code: "42883" } }
  }
  from(table: string) {
    this.tables[table] ||= []
    return new Query(this, table)
  }
  tick() {
    return new Promise((resolve) => setTimeout(resolve, this.jitter ? Math.random() * 4 : 0))
  }
  stamp() {
    this.clock += 1000
    return new Date(this.clock).toISOString()
  }
  snapshot() {
    return JSON.parse(JSON.stringify(this.tables))
  }
}

/** PostgREST `or` expression -> row predicate. Only the terms the routes use: "col.is.null", "col.eq.value",
 *  "col.neq.value" and "col.[not.]in.(a,b)" (excludeReplaced in lib/ar-live.ts). */
export function orFilter(expr: string): (r: Row) => boolean {
  // split on the commas between terms, not the ones inside an in.(...) list
  const parts: string[] = []
  let depth = 0
  let current = ""
  for (const ch of expr) {
    if (ch === "(") depth++
    if (ch === ")") depth--
    if (ch === "," && depth === 0) {
      parts.push(current)
      current = ""
    } else current += ch
  }
  parts.push(current)
  const terms = parts.map((t) => {
    const [col, first, ...tail] = t.split(".")
    const negate = first === "not"
    const op = negate ? tail.shift() : first
    const val = tail.join(".")
    return (r: Row): boolean => {
      const v = r[col] ?? null
      if (op === "in") {
        // SQL: NULL IN (...) and NULL NOT IN (...) are both unknown -> no match
        if (v === null) return false
        const hit = val.replace(/^\(|\)$/g, "").split(",").includes(String(v))
        return negate ? !hit : hit
      }
      if (op === "ilike") {
        const re = new RegExp("^" + val.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i")
        const m = re.test(String(v ?? ""))
        return negate ? !m : m
      }
      const hit = op === "is" ? (val === "null" ? v === null : String(v) === val) : op === "neq" ? String(v) !== val : String(v) === val
      return negate ? !hit : hit
    }
  })
  return (r) => terms.some((f) => f(r))
}

class Query {
  op = "select"
  payload: any
  filters: ((r: Row) => boolean)[] = []
  wantRows = false
  one: "none" | "single" | "maybe" = "none"
  sortBy: { col: string; asc: boolean }[] = []
  max: number | null = null
  conflict: string[] = []
  ignoreDup = false
  constructor(private db: FakeDb, private table: string) {}
  embeds: string[] = []
  /** `child_table(*)` embeds are joined on the parent's primary-key column name (e.g. purchase_orders.po_id = purchase_order_items.po_id) */
  /** `select(cols, { count: "exact" })`: the result also carries `count` (the matched rows before limit/range) */
  wantCount = false
  selected = ""
  select(columns?: string, opts: { count?: string; head?: boolean } = {}) {
    this.wantRows = true
    this.selected = String(columns || "")
    if (opts.count) this.wantCount = true
    for (const m of String(columns || "").matchAll(/(\w+)\(\*\)/g)) this.embeds.push(m[1])
    return this
  }
  insert(p: any) { this.op = "insert"; this.payload = p; return this }
  update(p: any) { this.op = "update"; this.payload = p; return this }
  upsert(p: any, opts: { onConflict?: string; ignoreDuplicates?: boolean } = {}) { this.op = "upsert"; this.payload = p; this.conflict = (opts.onConflict || "").split(",").filter(Boolean); this.ignoreDup = !!opts.ignoreDuplicates; return this }
  delete() { this.op = "delete"; return this }
  eq(c: string, v: any) { this.filters.push((r) => r[c] === v); return this }
  neq(c: string, v: any) { this.filters.push((r) => r[c] !== v); return this }
  gte(c: string, v: any) { this.filters.push((r) => r[c] >= v); return this }
  gt(c: string, v: any) { this.filters.push((r) => r[c] > v); return this }
  lt(c: string, v: any) { this.filters.push((r) => r[c] < v); return this }
  lte(c: string, v: any) { this.filters.push((r) => r[c] <= v); return this }
  in(c: string, vs: any[]) { this.filters.push((r) => vs.includes(r[c])); return this }
  is(c: string, v: any) { this.filters.push((r) => (r[c] ?? null) === v); return this }
  /** PostgREST `not`: only `not(col, "is", null)` */
  not(c: string, op: string, v: any) { this.filters.push((r) => (op === "is" ? (r[c] ?? null) !== v : r[c] !== v)); return this }
  /** PostgREST `or` (orFilter above) */
  or(expr: string) {
    const match = orFilter(expr)
    this.filters.push(match)
    return this
  }
  like(c: string, pattern: string) {
    const re = new RegExp("^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$")
    this.filters.push((r) => re.test(String(r[c] ?? "")))
    return this
  }
  ilike(c: string, pattern: string) {
    const re = new RegExp("^" + pattern.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*") + "$", "i")
    this.filters.push((r) => re.test(String(r[c] ?? "")))
    return this
  }
  order(col: string, opts: { ascending?: boolean } = {}) { this.sortBy.push({ col, asc: opts.ascending !== false }); return this }
  limit(n: number) { this.max = n; return this }
  /** PostgREST `.range(from, to)` (inclusive): slices the ordered result */
  window: { from: number; to: number } | null = null
  range(from: number, to: number) { this.window = { from, to }; return this }
  single() { this.one = "single"; return this }
  maybeSingle() { this.one = "maybe"; return this }
  then<T = any, U = never>(
    onfulfilled?: ((value: any) => T | PromiseLike<T>) | null,
    onrejected?: ((reason: any) => U | PromiseLike<U>) | null,
  ): Promise<T | U> {
    return this.run().then(onfulfilled, onrejected)
  }

  private injected() {
    const absent = this.db.missingColumns[this.table]
    if (absent?.length) {
      const writes = this.op === "insert" || this.op === "update" || this.op === "upsert"
      const named = writes
        ? (Array.isArray(this.payload) ? this.payload : [this.payload]).flatMap((p: any) => Object.keys(p || {}))
        : this.selected.split(",").map((c) => c.trim())
      const gone = absent.find((c) => named.includes(c))
      if (gone) return { data: null, error: { message: `column ${this.table}.${gone} does not exist`, code: "42703" } }
    }
    const key = `${this.table}:${this.op}`
    this.db.calls[key] = (this.db.calls[key] || 0) + 1
    const message = this.db.failOn[key]
    if (!message) return null
    const allowed = this.db.failAfter[key] || 0
    if (this.db.calls[key] <= allowed) return null
    return { data: null, error: { message, code: this.db.failCode[key] || "XX000" } }
  }
  private shape(rows: Row[]) {
    let out = rows
    const parentPk = PK[this.table]
    if (this.embeds.length > 0 && parentPk) {
      out = out.map((r) => {
        const copy: Row = { ...r }
        for (const child of this.embeds) {
          if (this.db.tables[child]) copy[child] = this.db.tables[child].filter((c) => c[parentPk] === r[parentPk]).map((c) => ({ ...c }))
        }
        return copy
      })
    }
    if (this.sortBy.length) {
      out = [...out].sort((a, b) => {
        for (const { col, asc } of this.sortBy) {
          const d = a[col] > b[col] ? 1 : a[col] < b[col] ? -1 : 0
          if (d) return d * (asc ? 1 : -1)
        }
        return 0
      })
    }
    const count = out.length
    if (this.max !== null) out = out.slice(0, this.max)
    if (this.window) out = out.slice(this.window.from, this.window.to + 1)
    if (this.db.maxRows !== null) out = out.slice(0, this.db.maxRows)
    if (this.one === "none") return this.wantCount ? { data: out.map((r) => ({ ...r })), error: null, count } : { data: out.map((r) => ({ ...r })), error: null }
    if (this.one === "maybe") return { data: out[0] ? { ...out[0] } : null, error: null }
    return out[0] ? { data: { ...out[0] }, error: null } : { data: null, error: { message: "no rows", code: "PGRST116" } }
  }
  private violates(rows: Row[], item: Row) {
    for (const cols of UNIQUE[this.table] || []) {
      if (cols.some((c) => item[c] === null || item[c] === undefined)) continue
      if (rows.some((r) => cols.every((c) => r[c] === item[c]))) return cols.join(",")
    }
    return null
  }
  async run(): Promise<any> {
    await this.db.tick()
    const injected = this.injected()
    if (injected) return injected
    if (this.op === "upsert") {
      await this.db.tick()
      const rows = this.db.tables[this.table]
      for (const raw of Array.isArray(this.payload) ? this.payload : [this.payload]) {
        const match = rows.find((r) => this.conflict.length > 0 && this.conflict.every((c) => r[c] === raw[c]))
        if (match) {
          if (!this.ignoreDup) Object.assign(match, raw)
        }
        else {
          const item = { ...raw }
          const pk = PK[this.table]
          if (pk && item[pk] === undefined) item[pk] = ++this.db.seq[this.table]
          rows.push(item)
        }
      }
      return { data: null, error: null }
    }
    if (this.op === "insert") {
      await this.db.tick()
      const rows = this.db.tables[this.table] // read after the latency: the check + push below are one sync step
      const inserted: Row[] = []
      for (const raw of Array.isArray(this.payload) ? this.payload : [this.payload]) {
        const item = { ...raw }
        const pk = PK[this.table]
        if (pk) {
          if (item[pk] === undefined) item[pk] = ++this.db.seq[this.table]
          else this.db.seq[this.table] = Math.max(this.db.seq[this.table], Number(item[pk]))
        }
        for (const [k, v] of Object.entries(DEFAULTS[this.table] || {})) if (item[k] === undefined) item[k] = v
        if (STAMP_CREATED_AT.has(this.table) && !item.created_at) item.created_at = this.db.stamp()
        const unique = this.violates(rows, item)
        if (unique) return { data: null, error: { code: "23505", message: `duplicate key (${unique})` } }
        rows.push(item)
        inserted.push(item)
      }
      return this.wantRows ? this.shape(inserted) : { data: null, error: null }
    }
    await this.db.tick() // latency before the statement; match + apply below are one synchronous step
    const rows = this.db.tables[this.table]
    const matched = rows.filter((r) => this.filters.every((f) => f(r)))
    if (this.op === "update") {
      for (const r of matched) {
        const unique = this.violates(rows.filter((o) => !matched.includes(o)), { ...r, ...this.payload })
        if (unique) return { data: null, error: { code: "23505", message: `duplicate key (${unique})` } }
      }
      matched.forEach((r) => Object.assign(r, this.payload))
      return this.wantRows ? this.shape(matched) : { data: null, error: null }
    }
    if (this.op === "delete") {
      this.db.tables[this.table] = rows.filter((r) => !matched.includes(r))
      return this.wantRows ? this.shape(matched) : { data: null, error: null }
    }
    return this.shape(matched)
  }
}
