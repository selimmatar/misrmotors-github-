"use client"

import { WorkerLinksManager } from "@/components/accounting/worker-links-manager"
import { BookletPrint } from "@/components/job-orders/booklet-print"
import { WorkerSlipBooklets } from "@/components/job-orders/worker-slip-booklets"
import { useI18n } from "@/lib/i18n-context"

// Admin / CEO only (owner request 2026-11-19): the upload links. The booklet list is no longer shown (owner, 2026-12-01:
// not in use); a booklet of 50 job slips per maintenance worker (owner, 2026-12-24) and the purchase-slip booklet print (the
// job-slip print with free numbering is removed, owner 2026-12-27), moved here from the job orders screen; the page sits with the admin screens, named «روابط الرفع» so it is not mixed up with the maintenance screens.
export function MaintenanceWorkersModule() {
  const { language } = useI18n()
  const ar = language === "ar"
  return (
    <div className="flex flex-col gap-4 p-4 md:p-6">
      <div className="flex flex-col gap-1">
        <h1 className="text-2xl font-bold text-balance">{ar ? "روابط الرفع" : "Upload links"}</h1>
        <p className="text-sm leading-relaxed text-muted-foreground text-pretty">
          {ar
            ? "روابط رفع الصور: رابط الفواتير لمدير الصيانة، وروابط ورق الشغل للفنيين."
            : "Photo upload links: the invoice link for the maintenance manager, and job-slip links for the workers."}
        </p>
      </div>
      <WorkerSlipBooklets />
      <BookletPrint />
      <WorkerLinksManager />
    </div>
  )
}
