// Small helpers the job-order screens share: calling the API and showing its error in the person's language.
import { useRef } from "react"
import type { JobStatus } from "@/lib/job-orders/types"

export type ApiResult = { ok: boolean; status: number; data: any }

export async function api(url: string, init?: { method?: string; body?: unknown }): Promise<ApiResult> {
  try {
    const res = await fetch(url, {
      method: init?.method ?? "GET",
      headers: init?.body !== undefined ? { "Content-Type": "application/json" } : undefined,
      body: init?.body !== undefined ? JSON.stringify(init.body) : undefined,
    })
    const data = await res.json().catch(() => null)
    return { ok: res.ok, status: res.status, data }
  } catch {
    return { ok: false, status: 0, data: null }
  }
}

/**
 * Double-click guard: a ref flag set before the request and cleared in finally, so a second click that lands before
 * React re-renders the disabled button is ignored. guard(fn) runs fn unless one is already in flight.
 */
export function useInFlight() {
  const flying = useRef(false)
  return async function guard<T>(fn: () => Promise<T>): Promise<T | undefined> {
    if (flying.current) return undefined
    flying.current = true
    try {
      return await fn()
    } finally {
      flying.current = false
    }
  }
}

export const errorText = (data: any, language: string, fallback: string): string =>
  (language === "ar" ? data?.errorAr || data?.error : data?.error || data?.errorAr) || fallback

/** Status words for the shared status pill (tone) and the translation key of each job status. */
export const JOB_STATUS_TONE: Record<JobStatus, string> = {
  open: "pending",
  assigned: "approved",
  visited: "in_progress",
  waiting_parts: "pending",
  waiting_customer: "pending",
  getting_parts: "in_progress",
  quote_refused: "rejected",
  fixed: "completed",
  closed: "complete",
  cancelled: "cancelled",
}
export const JOB_STATUS_KEY: Record<JobStatus, string> = {
  open: "jobs.status.open",
  assigned: "jobs.status.assigned",
  visited: "jobs.status.visited",
  waiting_parts: "jobs.status.waiting_parts",
  waiting_customer: "jobs.status.waiting_customer",
  getting_parts: "jobs.status.getting_parts",
  quote_refused: "jobs.status.quote_refused",
  fixed: "jobs.status.fixed",
  closed: "jobs.status.closed",
  cancelled: "jobs.status.cancelled",
}
export const ZONE_KEY: Record<string, string> = {
  near: "jobs.zone.near",
  medium: "jobs.zone.medium",
  far: "jobs.zone.far",
  outside_cairo: "jobs.zone.outside_cairo",
}
export const RESULT_KEY: Record<string, string> = {
  fixed: "jobs.result.fixed",
  needs_parts: "jobs.result.needs_parts",
  another_visit: "jobs.result.another_visit",
}
export const EVENT_KEY: Record<string, string> = {
  opened: "jobs.event.opened",
  assigned: "jobs.event.assigned",
  accepted: "jobs.event.accepted",
  declined: "jobs.event.declined",
  edited: "jobs.event.edited",
  visit_confirmed: "jobs.event.visit_confirmed",
  closed: "jobs.event.closed",
  cancelled: "jobs.event.cancelled",
  quote_made: "jobs.event.quote_made",
  quote_edited: "jobs.event.quote_edited",
  quote_sent: "jobs.event.quote_sent",
  quote_approved: "jobs.event.quote_approved",
  quote_refused: "jobs.event.quote_refused",
  quote_other_price: "jobs.event.quote_other_price",
  advance_made: "jobs.event.advance_made",
  advance_payment: "jobs.event.advance_payment",
  advance_settled: "jobs.event.advance_settled",
  purchase_made: "jobs.event.purchase_made",
  purchase_confirmed: "jobs.event.purchase_confirmed",
  purchase_corrected: "jobs.event.purchase_corrected",
  purchase_receipt: "jobs.event.purchase_receipt",
  purchase_line_in_stock: "jobs.event.purchase_line_in_stock",
  stock_take_said: "jobs.event.stock_take_said",
  installed_take_failed: "jobs.event.installed_take_failed",
  stock_take_confirmed: "jobs.event.stock_take_confirmed",
  stock_return_confirmed: "jobs.event.stock_return_confirmed",
  stock_missing_confirmed: "jobs.event.stock_missing_confirmed",
  stock_move_refused: "jobs.event.stock_move_refused",
  stock_count_checked: "jobs.event.stock_count_checked",
}

export const clock = (v: unknown): string => {
  const m = /^(\d{1,2}):(\d{2})/.exec(String(v ?? ""))
  return m ? `${m[1].padStart(2, "0")}:${m[2]}` : ""
}
