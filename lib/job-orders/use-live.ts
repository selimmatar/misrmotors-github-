"use client"

import { useEffect, useState } from "react"

/**
 * Is the job-orders feature on for this person's menu? CEO and admin do not need to ask (they always see it); the
 * maintenance role asks the server, which answers 404 while the switch is off. The accountant (إذن صرف, A2b) asks the
 * advances route, the only job-orders address open to them.
 */
export function useJobOrdersLive(roles: readonly string[]): boolean {
  const top = roles.includes("ceo") || roles.includes("admin")
  const url = top ? null : roles.includes("maintenance") ? "/api/job-orders/live" : roles.includes("accountant") ? "/api/job-orders/advances?view=live" : null
  const [live, setLive] = useState(false)
  useEffect(() => {
    if (!url) {
      setLive(false)
      return
    }
    let on = true
    fetch(url)
      .then((r) => (r.ok ? r.json() : null))
      .then((d) => on && setLive(d?.live === true))
      .catch(() => on && setLive(false))
    return () => {
      on = false
    }
  }, [url])
  return live
}
