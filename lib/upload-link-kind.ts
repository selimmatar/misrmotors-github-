// What a worker upload link may send (owner, 2026-12-01): the manager's link sends invoices only, a worker's link
// sends job slips only. The `kind` column may not exist yet (the SQL is applied by the owner): the link is then read
// without it and treated as "both", which is how every link behaved before.
export type UploadLinkKind = "invoices" | "slips" | "both"

export const KIND_REFUSAL = {
  invoices: "هذا الرابط لإرسال الفواتير فقط",
  slips: "هذا الرابط لإرسال ورق الشغل فقط",
} as const

/** Postgres "undefined column" (42703), or a PostgREST message naming the kind column. */
export function isMissingKindColumn(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  return error.code === "42703" || /\bkind\b/i.test(String(error.message || ""))
}

export const cleanKind = (value: unknown): "invoices" | "slips" | null => (value === "invoices" || value === "slips" ? value : null)

export type LoadedUploadLink = {
  link: { id: number; active: boolean; worker_name: string; kind?: string }
  kind: UploadLinkKind
}

/** The link behind a secret hash, with its kind. Null when there is none. Throws on any other database error. */
export async function loadUploadLink(db: any, secretHash: string): Promise<LoadedUploadLink | null> {
  const read = (columns: string) => db.from("maintenance_upload_links").select(columns).eq("secret_hash", secretHash).maybeSingle()
  let { data, error } = await read("id, active, worker_name, kind")
  if (error && isMissingKindColumn(error)) ({ data, error } = await read("id, active, worker_name"))
  if (error) throw new Error(error.message || "link lookup failed")
  if (!data) return null
  return { link: data, kind: cleanKind(data.kind) ?? "both" }
}
