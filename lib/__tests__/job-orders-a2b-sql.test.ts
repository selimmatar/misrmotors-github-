// Job orders A2b, task 1: the additive SQL file (advances, purchases, stock moves). Written, never applied.
import test from "node:test"
import assert from "node:assert/strict"
import fs from "node:fs"

const sql = () => fs.readFileSync(`${process.env.REPO_ROOT}/scripts/sql/2026-11-30-job-orders-a2b.sql`, "utf8")
const TABLES = ["job_order_advances", "job_order_advance_jobs", "job_order_advance_payments", "job_order_purchases", "job_order_purchase_lines", "job_order_stock_moves"]

test("sql file exists with the not-applied header", () => {
  assert.ok(fs.existsSync(`${process.env.REPO_ROOT}/scripts/sql/2026-11-30-job-orders-a2b.sql`))
  assert.ok(sql().startsWith("-- WRITTEN, NOT APPLIED."))
})

test("creates the six tables, each with row level security", () => {
  const s = sql()
  for (const t of TABLES) {
    assert.ok(s.includes(`create table if not exists public.${t}`), t)
    assert.ok(s.includes(`alter table public.${t} enable row level security`), `rls ${t}`)
  }
})

test("is additive: no drop, no delete, no change to reservations or inventory", () => {
  // the only drops allowed are the guard triggers' own "drop trigger if exists" (idempotent re-create)
  const s = sql().replace(/^drop trigger if exists job_order_(?:advance_payments_open_advance|purchases_open_advance_insert|purchases_open_advance_confirm) on public\.job_order_(?:advance_payments|purchases);$/gm, "")
  assert.ok(!/\bdrop\s/i.test(s), "no drop")
  assert.ok(!/delete\s+from/i.test(s), "no delete from")
  assert.ok(!/alter table\s+(?:if exists\s+)?public\.job_order_reservations/i.test(s))
  assert.ok(!/alter table\s+(?:if exists\s+)?public\.inventory/i.test(s))
  for (const m of s.matchAll(/alter table\s+(?:if exists\s+)?(?:public\.)?(\w+)/gi)) assert.ok(TABLES.includes(m[1]), `alter only new tables: ${m[1]}`)
})

test("state and enum check lists match the spec", () => {
  const s = sql().replace(/\s+/g, " ")
  const has = (frag: string) => assert.ok(s.includes(frag), frag)
  has("state text not null default 'open' check (state in ('open', 'settled'))")
  has("state text not null default 'to_check' check (state in ('to_check', 'confirmed', 'corrected'))")
  has("state text not null default 'to_check' check (state in ('to_check', 'confirmed', 'refused'))")
  has("check (reason in ('parts', 'transport', 'other'))")
  has("check (kind in ('worker_returned', 'company_paid'))")
  has("check (paid_by in ('advance', 'transfer', 'company'))")
  has("check (kind in ('part', 'transport'))")
  has("check (kind in ('take', 'return', 'missing'))")
  assert.equal([...s.matchAll(/check \(state in \(/g)].length, 3)
})

test("keys, uniques and indexes", () => {
  const s = sql().replace(/\s+/g, " ")
  for (const frag of ["es_number varchar(50) unique not null", "pur_number varchar(50) unique not null", "unique (advance_id, job_id)", "product_id integer,", "check (amount > 0)"]) assert.ok(s.includes(frag), frag)
  for (const idx of ["job_order_advance_jobs (job_id)", "job_order_advance_jobs (advance_id)", "job_order_advance_payments (advance_id)", "job_order_purchases (job_id)", "job_order_purchases (advance_id)", "job_order_purchases (state)", "job_order_purchase_lines (purchase_id)", "job_order_stock_moves (job_id)", "job_order_stock_moves (state)"]) assert.ok(s.includes(idx), idx)
  // one open («to check») move per reservation
  assert.ok(s.includes("create unique index if not exists job_order_stock_moves_one_open_idx on public.job_order_stock_moves (reservation_id) where state = 'to_check';"))
})

test("worker_id is bigint (employees) in advances and purchases", () => {
  const s = sql()
  for (const t of ["job_order_advances", "job_order_purchases"]) {
    const body = s.slice(s.indexOf(`create table if not exists public.${t} (`)).split(");")[0]
    assert.ok(/worker_id bigint not null/.test(body), `${t}.worker_id bigint`)
  }
})

test("settled-advance guard (final review I-2): one function, three triggers, row lock, confirm-only update; needs owner approval", () => {
  const raw = sql()
  const s = raw.replace(/\s+/g, " ")
  const has = (frag: string) => assert.ok(s.includes(frag), frag)
  assert.ok(raw.includes("-- needs owner approval before apply."))
  assert.ok(raw.indexOf("-- needs owner approval before apply.") < raw.indexOf("create or replace function public.job_order_advance_must_be_open()"))
  has("create or replace function public.job_order_advance_must_be_open() returns trigger language plpgsql set search_path = public")
  has("from public.job_order_advances where id = new.advance_id for update;")
  has("if adv_state is distinct from 'open' then raise exception")
  for (const [name, table] of [
    ["job_order_advance_payments_open_advance", "job_order_advance_payments"],
    ["job_order_purchases_open_advance_insert", "job_order_purchases"],
    ["job_order_purchases_open_advance_confirm", "job_order_purchases"],
  ]) {
    has(`drop trigger if exists ${name} on public.${table};`)
    assert.ok(s.indexOf(`drop trigger if exists ${name} `) < s.indexOf(`create trigger ${name} `), `${name}: drop before create`)
  }
  has("create trigger job_order_advance_payments_open_advance before insert on public.job_order_advance_payments for each row execute function public.job_order_advance_must_be_open();")
  has("create trigger job_order_purchases_open_advance_insert before insert on public.job_order_purchases for each row when (new.advance_id is not null) execute function public.job_order_advance_must_be_open();")
  // only the move to confirmed: marking corrected and saving a receipt are untouched
  has("create trigger job_order_purchases_open_advance_confirm before update of state on public.job_order_purchases for each row when (new.state = 'confirmed' and old.state is distinct from 'confirmed' and new.advance_id is not null) execute function public.job_order_advance_must_be_open();")
})
