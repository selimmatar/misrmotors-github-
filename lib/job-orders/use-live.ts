"use client"

import { useEffect, useState } from "react"

/**
 * Is the job-orders feature on for this person's menu? CEO and admin do not need to ask (they always see it); the
 * maintenance role asks the server, which answers 404 while the switch is off.
 */
export function useJobOrdersLive(roles: readonly string[]): boolean {
  const asks = roles.includes("maintenance") && !roles.includes("ceo") && !roles.includes("admin")
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (!asks) {
      setLive(false)
      return
    }
    let on = true
    fetch("/api/job-orders/live")
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => on && setLive(d?.live === true))
      .catch(() => on && setLive(false))
    return () => {
      on = false
    }
  }, [asks])
  return live
}
