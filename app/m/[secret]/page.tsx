import type { Metadata, Viewport } from "next"
import { createAdminClient } from "@/lib/supabase/admin"
import { hashSecret, isSecretShape } from "@/lib/maintenance-photos"
import { nextMinvNumber } from "@/lib/maintenance-booklets"
import { workerNumberState } from "@/lib/shared-invoice-numbers"
import { workerSentList } from "@/lib/worker-sent-list"
import { isJobOrdersLive } from "@/lib/job-orders/access"
import { loadUploadLink, type UploadLinkKind } from "@/lib/upload-link-kind"
import { WorkerUploadScreen } from "@/components/worker-upload/worker-upload-screen"
import { WorkerLinkInactive } from "@/components/worker-upload/worker-link-inactive"

// The maintenance worker's one screen (spec 2026-11-19, Part 2): no login, the secret link is the key.
export const dynamic = "force-dynamic"

type Props = { params: Promise<{ secret: string }> }

async function findWorker(secret: string): Promise<{ id: number; name: string; kind: UploadLinkKind } | null> {
  if (!isSecretShape(secret)) return null
  try {
    const loaded = await loadUploadLink(createAdminClient(), hashSecret(secret))
    return loaded?.link.active ? { id: Number(loaded.link.id), name: loaded.link.worker_name, kind: loaded.kind } : null
  } catch (error: any) {
    console.error("[worker-page] link lookup:", error?.message || error)
    return null
  }
}

async function findNextNumber(linkId: number): Promise<string | null> {
  try {
    return await nextMinvNumber(createAdminClient())
  } catch (error: any) {
    console.error("[worker-page] next number:", error?.message || error)
    return null
  }
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { secret } = await params
  return {
    title: "مصر موتورز - صور الصيانة",
    description: "Misr Motors maintenance photos",
    manifest: `/m/${secret}/manifest`,
    robots: { index: false, follow: false },
    referrer: "no-referrer",
    alternates: { canonical: null },
    appleWebApp: { capable: true, title: "مصر موتورز", statusBarStyle: "default" },
    icons: { icon: "/icons/app-192.png", apple: "/apple-icon.png" },
  }
}

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  maximumScale: 1,
  viewportFit: "cover",
  themeColor: "#3b82f6",
}

export default async function WorkerPage({ params }: Props) {
  const { secret } = await params
  const worker = await findWorker(secret)
  if (!worker) return <WorkerLinkInactive />
  // A job-slip link never shows invoice numbers or the invoice list.
  const invoiceSide = worker.kind !== "slips"
  const numbers = !invoiceSide ? null : await workerNumberState(createAdminClient(), worker.id).catch((error: any) => {
    console.error("[worker-page] shared numbers:", error?.message || error)
    return null
  })
  const nextNumber = !invoiceSide || numbers?.enabled ? null : await findNextNumber(worker.id)
  const sent = !invoiceSide ? null : await workerSentList(createAdminClient(), worker.id).catch((error: any) => {
    console.error("[worker-page] sent list:", error?.message || error)
    return null
  })
  const jobSlips = await isJobOrdersLive(createAdminClient())
  return <WorkerUploadScreen secret={secret} workerName={worker.name} nextNumber={nextNumber} numbers={numbers} sent={sent} jobSlips={jobSlips} linkKind={worker.kind} />
}
