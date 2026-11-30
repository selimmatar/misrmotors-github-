"use client"

import { StatusBadge } from "@/components/erp/status-badge"
import { useI18n } from "@/lib/i18n-context"
import { JOB_STATUS_KEY, JOB_STATUS_TONE } from "@/components/job-orders/shared"
import type { JobStatus } from "@/lib/job-orders/types"

export function JobStatusChip({ status }: { status: string }) {
  const { t } = useI18n()
  const key = JOB_STATUS_KEY[status as JobStatus]
  return <StatusBadge status={JOB_STATUS_TONE[status as JobStatus] ?? status} label={key ? t(key) : status} />
}
