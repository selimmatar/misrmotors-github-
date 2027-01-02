// The look of the app frame, chosen by each person (owner, 2026-12-28 / 2027-01-02): "classic" is the layout we had,
// "glass" the see-through cards over a soft coloured background, with the sections as pill tabs across the top.
// Kept in this browser only (per person, per device): nothing in the database.
import { useCallback, useEffect, useState } from "react"

export type Look = "classic" | "glass"
export const LOOKS: readonly Look[] = ["classic", "glass"]

export const cleanLook = (v: unknown): Look => (v === "glass" ? "glass" : "classic")
export const lookKey = (userId: string | number) => `mm-look:${userId}`

export function readLook(userId: string | number): Look {
  try {
    return cleanLook(window.localStorage.getItem(lookKey(userId)))
  } catch {
    return "classic"
  }
}

export function saveLook(userId: string | number, look: Look) {
  try {
    window.localStorage.setItem(lookKey(userId), look)
  } catch {
    // private mode: the choice lasts until the page closes
  }
}

/** Sets the look on <html>, so dialogs and menus (drawn outside the frame) follow it; null = none (login page). */
export function applyLook(look: Look | null) {
  if (typeof document === "undefined") return
  const root = document.documentElement
  if (look === "glass") root.dataset.look = "glass"
  else delete root.dataset.look
}

/** The signed-in person's look: read once, applied while the frame is open, removed when it closes (logout). */
export function useLook(userId: string | number): [Look, (look: Look) => void] {
  const [look, setLookState] = useState<Look>("classic")
  useEffect(() => {
    setLookState(readLook(userId))
  }, [userId])
  useEffect(() => {
    applyLook(look)
    return () => applyLook(null)
  }, [look])
  const setLook = useCallback(
    (next: Look) => {
      saveLook(userId, next)
      setLookState(next)
    },
    [userId],
  )
  return [look, setLook]
}
