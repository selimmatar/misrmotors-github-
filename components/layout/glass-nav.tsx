"use client"
// The glass look's top menu (lib/look.ts): the sections as pill tabs (inside the top row, next to the logo), and
// the open section's screens as pills under them. There is no side menu in the glass look on a laptop.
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

// a count bubble; in the glass looks it takes the look's own colours, not red (app/globals.css, data-count)
const badge = (n: number) =>
  n > 0 ? (
    <span data-count="" className="flex h-5 min-w-5 shrink-0 items-center justify-center rounded-full bg-red-700 px-1 text-xs font-bold text-white">
      {n > 99 ? "99+" : n}
    </span>
  ) : null

function useOpenGroup(modules: NavItem[], activeModule: string) {
  const groups = groupItems(modules)
  const open = groups.find((g) => g.items.some((m) => m.id === activeModule)) ?? groups[0]
  return { groups, open }
}

/** The sections (Overview, Sales, ...) as one glass pill of tabs; a section's red count shows when it is not open. */
export function GlassSections({ modules, pendingCounts, activeModule, onModuleChange }: GlassNavProps) {
  const { t } = useI18n()
  const { groups, open } = useOpenGroup(modules, activeModule)
  if (!open) return null
  const count = (m: NavItem) => (m.disabled ? 0 : pendingCounts[m.id] || 0)
  return (
    <nav aria-label={t("a11y.bottom-nav")} data-glass="bar" className="hidden md:flex min-w-0 max-w-full gap-1 overflow-x-auto rounded-full p-1">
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
              on ? "bg-white text-[#15171a] font-semibold shadow-sm dark:bg-white" : "text-muted-foreground hover:bg-white/60 hover:text-foreground",
            )}
          >
            {t(`group.${group}`)}
            {!on && badge(waiting)}
          </button>
        )
      })}
    </nav>
  )
}

/** The open section's screens as pills, under the top row. */
export function GlassScreens({ modules, pendingCounts, activeModule, onModuleChange }: GlassNavProps) {
  const { t } = useI18n()
  const { open } = useOpenGroup(modules, activeModule)
  if (!open || open.items.length < 2) return null
  const count = (m: NavItem) => (m.disabled ? 0 : pendingCounts[m.id] || 0)
  return (
    <nav aria-label={t(`group.${open.group}`)} className="hidden md:flex flex-wrap gap-2 px-6 pt-1">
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
            data-accent={on ? "" : undefined}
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
  )
}
