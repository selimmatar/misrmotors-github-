"use client"
// The red waiting counts on the menu, one list per role (a screen two roles share shows the larger number). Moved
// out of sidebar.tsx so the side menu and the glass top menu read one list.
import { useCallback, useEffect, useState } from "react"
import type { UserRole } from "@/lib/types"

export function usePendingCounts(roles: readonly UserRole[]): Record<string, number> {
  const [pendingCounts, setPendingCounts] = useState<Record<string, number>>({})
  const roleKey = roles.join(",")

  const fetchPendingCounts = useCallback(async () => {
    const merged: Record<string, number> = {}
    let any = false
    await Promise.all(
      // the maintenance role has no counters (and may not read them)
      roleKey.split(",").filter((role) => role && role !== "maintenance").map(async (role) => {
        try {
          const response = await fetch(`/api/pending-counts?role=${role}`)
          if (!response.ok) return
          const data = (await response.json()) as Record<string, number>
          any = true
          for (const [id, n] of Object.entries(data || {})) merged[id] = Math.max(merged[id] || 0, Number(n) || 0)
        } catch {
          // silently fail
        }
      }),
    )
    if (any) setPendingCounts(merged)
  }, [roleKey])

  useEffect(() => {
    fetchPendingCounts()
    const interval = setInterval(fetchPendingCounts, 30000) // refresh every 30s
    // a suggestion hidden or shown again in "Waiting for you" updates the counter right away
    window.addEventListener("pending-counts-refresh", fetchPendingCounts)
    return () => {
      clearInterval(interval)
      window.removeEventListener("pending-counts-refresh", fetchPendingCounts)
    }
  }, [fetchPendingCounts])

  return pendingCounts
}
