"use client"
// The glass look's top menu (lib/look.ts): the sections as pill tabs, and the open section's screens under them.
// Built from the same role menu as the side menu (navItemsWithJobOrders + hideIdleApprovals), never a second list.
import { useI18n } from "@/lib/i18n-context"
import { groupItems } from "@/lib/nav-groups"
import type { NavItem } from "@/components/layout/nav-config"
import { cn } from "@/lib/utils"

interface GlassNavProps {
  modules: NavItem[]
  pendingCounts: Record<string, number>
  activeModule: string
  onModuleChange: (module: string) => void
}

const badge = (n: number) =>
  n > 0 ? (
    <span className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-700 px-1 text-xs font-bold text-white">
      {n > 99 ? "99+" : n}
    </span>
  ) : null

export function GlassNav({ modules, pendingCounts, activeModule, onModuleChange }: GlassNavProps) {
  const { t } = useI18n()
  const groups = groupItems(modules)
  const open = groups.find((g) => g.items.some((m) => m.id === activeModule)) ?? groups[0]
  if (!open) return null
  const count = (m: NavItem) => (m.disabled ? 0 : pendingCounts[m.id] || 0)

  return (
    <div className="hidden md:flex flex-col gap-2 px-6 pt-3">
      <nav aria-label={t("a11y.bottom-nav")} data-glass="bar" className="flex max-w-full self-start gap-1 overflow-x-auto rounded-full p-1">
        {groups.map(({ group, items }) => {
          const on = group === open.group
          const first = items.find((m) => !m.disabled)
          const waiting = items.reduce((s, m) => s + count(m), 0)
          return (
            <button
              key={group}
              type="button"
              aria-current={on ? "true" : undefined}
              disabled={!first}
              onClick={() => first && onModuleChange(first.id)}
              className={cn(
                "flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-sm font-medium transition-colors",
                on ? "bg-white text-foreground font-semibold shadow-sm" : "text-muted-foreground hover:bg-white/60 hover:text-foreground",
              )}
            >
              {t(`group.${group}`)}
              {!on && badge(waiting)}
            </button>
          )
        })}
      </nav>
      {open.items.length > 1 && (
        <nav aria-label={t(`group.${open.group}`)} className="flex flex-wrap gap-2">
          {open.items.map((module) => {
            const Icon = module.icon
            const on = module.id === activeModule
            return (
              <button
                key={module.id}
                type="button"
                disabled={module.disabled}
                aria-disabled={module.disabled || undefined}
                aria-current={on ? "page" : undefined}
                onClick={() => {
                  if (module.disabled) return
                  onModuleChange(module.id)
                }}
                className={cn(
                  "flex h-9 items-center gap-2 rounded-full border px-3 text-sm transition-colors",
                  module.disabled
                    ? "cursor-not-allowed opacity-50"
                    : on
                      ? "border-transparent bg-[var(--g-accent)] font-semibold text-[var(--g-on-accent)]"
                      : "border-white/80 bg-white/45 text-foreground hover:bg-white/80",
                )}
              >
                <Icon className="size-4 shrink-0" />
                <span className="whitespace-nowrap">{t(module.label)}</span>
                {badge(count(module))}
              </button>
            )
          })}
        </nav>
      )}
    </div>
  )
}

// The design's side bar of round shortcut buttons, for screens people open all the time. Only screens already in
// the person's own role menu show (same source as the tabs); none of them is a new screen.
const SHORTCUTS = ["sales-orders", "approve-sales-orders", "inventory", "delivery-permits", "warehouse-delivery", "goods-receipt"]

export function GlassRail({ modules, pendingCounts, activeModule, onModuleChange }: GlassNavProps) {
  const { t } = useI18n()
  const picks = SHORTCUTS.map((id) => modules.find((m) => m.id === id && !m.disabled)).filter((m): m is NavItem => !!m)
  if (picks.length === 0) return null
  return (
    <nav
      aria-label={t("frame.shortcuts")}
      data-glass="bar"
      className="hidden md:flex my-3 ms-3 w-16 shrink-0 flex-col items-center gap-2 rounded-[28px] py-3"
    >
      {picks.map((m) => {
        const Icon = m.icon
        const on = m.id === activeModule
        const n = pendingCounts[m.id] || 0
        return (
          <button
            key={m.id}
            type="button"
            title={t(m.label)}
            aria-label={n > 0 ? `${t(m.label)} (${n})` : t(m.label)}
            aria-current={on ? "page" : undefined}
            onClick={() => onModuleChange(m.id)}
            className={cn(
              "relative flex size-11 items-center justify-center rounded-full transition-colors",
              on ? "bg-[var(--g-accent)] text-[var(--g-on-accent)]" : "text-muted-foreground hover:bg-muted hover:text-foreground",
            )}
          >
            <Icon className="size-5" aria-hidden="true" />
            {n > 0 && (
              <span className="absolute -top-0.5 -end-0.5 flex h-5 min-w-5 items-center justify-center rounded-full bg-red-700 px-1 text-[11px] font-bold text-white">
                {n > 99 ? "99+" : n}
              </span>
            )}
          </button>
        )
      })}
    </nav>
  )
}
