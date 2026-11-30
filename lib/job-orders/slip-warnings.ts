// Checks shown to the manager before a slip is confirmed. Dependency-free so the browser can use it.
// Owner decision (A): a slip that says «تم الإصلاح» while a part is still «مطلوبة» gets a warning, not a block:
// the machine may work now and the part only be recommended.
export function fixedButPartsNeeded(result: string | null | undefined, parts: readonly { name?: string | null; state?: string | null }[]): boolean {
  return result === "fixed" && parts.some((p) => String(p?.name ?? "").trim() !== "" && p?.state === "needed")
}
