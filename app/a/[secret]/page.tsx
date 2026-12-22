import type { Metadata, Viewport } from "next"
import { createAdminClient } from "@/lib/supabase/admin"
import { findLinkWorker, todayPunches, type TodayPunch } from "@/lib/attendance/link"
import { CheckInScreen } from "@/components/attendance/check-in-screen"

// The worker's check-in page (spec 2026-12-22 §5.2): no login, the secret link is the key.
export const dynamic = "force-dynamic"

type Props = { params: Promise<{ secret: string }> }

export const metadata: Metadata = {
  title: "مصر موتورز - الحضور",
  robots: { index: false, follow: false },
  referrer: "no-referrer",
  icons: { icon: "/icons/app-192.png", apple: "/apple-icon.png" },
}

export const viewport: Viewport = { width: "device-width", initialScale: 1, maximumScale: 1, viewportFit: "cover", themeColor: "#3b82f6" }

export default async function CheckInPage({ params }: Props) {
  const { secret } = await params
  const db = createAdminClient()
  let name: string | null = null
  let today: TodayPunch[] = []
  try {
    const worker = await findLinkWorker(db, secret)
    if (worker) {
      name = worker.name
      today = await todayPunches(db, worker.employeeId, new Date()).catch(() => [])
    }
  } catch (error: any) {
    console.error("[attendance-page] lookup:", error?.message || error)
  }
  if (!name) {
    return (
      <main dir="rtl" lang="ar" className="flex min-h-dvh flex-col items-center justify-center gap-4 bg-background px-6 text-center text-foreground">
        <h1 className="text-3xl font-extrabold">الرابط غير متاح</h1>
        <p className="max-w-sm text-xl leading-relaxed text-muted-foreground">هذا الرابط متوقف أو غير صحيح. اطلب رابطًا جديدًا من الإدارة.</p>
      </main>
    )
  }
  return <CheckInScreen secret={secret} name={name} today={today} />
}
