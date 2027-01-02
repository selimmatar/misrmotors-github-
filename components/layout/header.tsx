"use client"
import type { ReactNode } from "react"
import type { User } from "@/lib/types"
import { LanguageToggle } from "./language-toggle"
import { useI18n } from "@/lib/i18n-context"
import { Button } from "@/components/ui/button"
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu"
import { ChevronLeft, ChevronRight, Menu, RotateCw } from "lucide-react"
import { ROLE_DISPLAY_NAMES, ROLE_MODULES } from "@/components/layout/nav-config"
import { pageFor } from "@/lib/nav-groups"
import { initials } from "@/lib/format"
import { LOOKS, cleanLook, type Look } from "@/lib/look"
import { cn } from "@/lib/utils"

interface HeaderProps {
  user: User
  onLogout: () => void
  onMenuClick?: () => void
  activeModule: string
  /** back / forward between the screens opened in this session; undefined = nothing to go back / forward to */
  onBack?: () => void
  onForward?: () => void
  /** reload the open screen */
  onRefresh?: () => void
  /** the frame's look (lib/look.ts), chosen in the account menu */
  look?: Look
  onLookChange?: (look: Look) => void
  /** glass look: the section tabs, shown in this row on a laptop (there is no separate top strip then) */
  sections?: ReactNode
}

// Dark slate bar on a phone (menu, page title), white on a laptop (group label). Language and the user chip
// sit at the end.
export function Header({ user, onMenuClick, activeModule, onBack, onForward, onRefresh, look = "classic", onLookChange, sections }: HeaderProps) {
  const { t } = useI18n()
  const page = pageFor(activeModule, ROLE_MODULES[user.role] || [])
  const roleLabel = t(ROLE_DISPLAY_NAMES[user.role])
  const glass = look !== "classic"

  const moves = (className: string) => (
    <div className={cn("flex shrink-0 items-center", className)} data-glass-chip={glass ? "" : undefined}>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onBack} disabled={!onBack} aria-label={t("a11y.back")} title={t("a11y.back")}>
        <ChevronLeft className="w-4 h-4 rtl:rotate-180" />
      </Button>
      <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onForward} disabled={!onForward} aria-label={t("a11y.forward")} title={t("a11y.forward")}>
        <ChevronRight className="w-4 h-4 rtl:rotate-180" />
      </Button>
      {onRefresh && (
        <Button variant="ghost" size="icon" className="h-8 w-8" onClick={onRefresh} aria-label={t("a11y.refresh")} title={t("a11y.refresh")}>
          <RotateCw className="w-4 h-4" />
        </Button>
      )}
    </div>
  )

  return (
    <header
      data-glass={glass ? "bar" : undefined}
      className={cn(
        "bg-strong text-strong-foreground md:bg-card md:text-foreground border-b box-content h-14 pt-[env(safe-area-inset-top)] px-3 md:px-6 flex items-center gap-3",
        // glass on a laptop: no strip, just the logo, the section tabs and two small glass chips on the page
        glass && "md:h-auto md:pt-4 md:pb-2",
      )}
    >
      <Button
        variant="ghost"
        size="icon"
        className="md:hidden shrink-0"
        onClick={onMenuClick}
        aria-label={t("a11y.open-menu")}
      >
        <Menu className="w-5 h-5" />
      </Button>
      {/* classic: back / forward / refresh first; glass: on a phone here, on a laptop next to the account chip */}
      {moves(glass ? "md:hidden" : "")}
      {glass && (
        // the Misr Motors symbol without letters (owner, 2027-01-02), in a round glass tile like the other chips:
        // dark spring on the light look, light spring on the dark look
        <div data-glass-chip="" className="hidden size-12 shrink-0 items-center justify-center rounded-full md:flex">
          <img src="/images/mark-light.png" alt={t("frame.logo-alt")} className="h-9 w-auto dark:hidden" />
          <img src="/images/mark-dark.png" alt={t("frame.logo-alt")} className="hidden h-9 w-auto dark:block" />
        </div>
      )}
      {glass && sections}
      <div className="min-w-0 flex-1">
        <p className="truncate text-base font-bold md:hidden">{t(page.labelKey)}</p>
        {!glass && (
          <p className="hidden truncate text-xs font-semibold uppercase tracking-wide text-muted-foreground md:block">
            {t(`group.${page.group}`)}
          </p>
        )}
      </div>
      {glass && moves("hidden md:flex rounded-full px-1 py-1")}
      <div className="ms-auto flex shrink-0 items-center gap-2 md:rounded-full" data-glass-chip={glass ? "" : undefined}>
        <LanguageToggle className="bg-transparent border-white/30 md:border-input" />
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <button
              type="button"
              aria-label={t("nav.account")}
              className="flex items-center justify-center gap-2 rounded-md p-1 max-md:min-h-11 max-md:min-w-11 hover:bg-white/10 md:px-2 md:hover:bg-muted"
            >
              <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-strong text-xs font-bold text-strong-foreground ring-1 ring-white/40 md:ring-0">
                {initials(user.name)}
              </span>
              <span className="hidden min-w-0 max-w-48 flex-col text-start md:flex">
                <span className="truncate text-sm font-semibold">{user.name}</span>
                <span className="truncate text-xs text-muted-foreground">{roleLabel}</span>
              </span>
            </button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" className="min-w-56">
            <DropdownMenuLabel className="flex flex-col gap-0.5">
              <span className="text-sm font-semibold">{user.name}</span>
              <span className="text-xs font-normal">{roleLabel}</span>
              <span className="break-all text-xs font-normal text-muted-foreground">{user.email}</span>
            </DropdownMenuLabel>
            {onLookChange && (
              <>
                <DropdownMenuSeparator />
                <DropdownMenuLabel className="text-xs font-semibold text-muted-foreground">{t("frame.look")}</DropdownMenuLabel>
                <DropdownMenuRadioGroup value={look} onValueChange={(v) => onLookChange(cleanLook(v))}>
                  {LOOKS.map((l) => (
                    <DropdownMenuRadioItem key={l} value={l} className="max-md:min-h-11">
                      {t(`frame.look-${l}`)}
                    </DropdownMenuRadioItem>
                  ))}
                </DropdownMenuRadioGroup>
              </>
            )}
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
    </header>
  )
}
