"use client"

import { Checkbox } from "@/components/ui/checkbox"
import { Label } from "@/components/ui/label"
import { useI18n } from "@/lib/i18n-context"
import { MAX_VISIT_WORKERS } from "@/lib/job-orders/types"

export type Person = { id: number; name: string }

// 1 to 4 workers from the HR list (names only). Once four are ticked the rest are disabled.
export function WorkerPicker({ people, value, onChange, idPrefix }: { people: Person[]; value: number[]; onChange: (ids: number[]) => void; idPrefix: string }) {
  const { t } = useI18n()
  const full = value.length >= MAX_VISIT_WORKERS
  return (
    <div className="flex flex-col gap-1">
      <div className="grid max-h-40 gap-1 overflow-y-auto rounded-md border p-2 sm:grid-cols-2">
        {people.map((p) => {
          const on = value.includes(p.id)
          const id = `${idPrefix}-w-${p.id}`
          return (
            <div key={p.id} className="flex items-center gap-2">
              <Checkbox
                id={id}
                checked={on}
                disabled={!on && full}
                onCheckedChange={(c) => onChange(c === true ? [...value, p.id] : value.filter((x) => x !== p.id))}
              />
              <Label htmlFor={id} className="text-sm font-normal">
                {p.name}
              </Label>
            </div>
          )
        })}
      </div>
      <p className="text-xs text-muted-foreground">{t("jobs.workers-hint")}</p>
    </div>
  )
}
