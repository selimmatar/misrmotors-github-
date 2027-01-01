"use client"

// The drop-down with a search box on a chat card (owner request 2027-01-01): when the chat is not sure which customer
// or supplier was meant, the person picks it here. The search finds an English name from Arabic letters and the
// other way round, the same way the chat does (lib/party-match).
import { useEffect, useMemo, useState } from "react"
import { Check, ChevronsUpDown, UserPlus } from "lucide-react"
import { cn } from "@/lib/utils"
import { useI18n } from "@/lib/i18n-context"
import { fill } from "@/lib/i18n-format"
import { searchParties, type Party } from "@/lib/party-match"
import { Button } from "@/components/ui/button"
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from "@/components/ui/command"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"

export type PartyChoice = { id: number; name: string } | { newName: string } | null

export function PartyPicker({
  side,
  suggestions,
  typed,
  value,
  onChange,
  allowNew = false,
  disabled = false,
}: {
  side: "customer" | "supplier"
  suggestions: Party[]
  /** the name as the person wrote it in the chat */
  typed: string
  value: PartyChoice
  onChange: (v: PartyChoice) => void
  /** a quotation may keep the typed name for a customer that is not saved yet */
  allowNew?: boolean
  disabled?: boolean
}) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const [query, setQuery] = useState("")
  const [all, setAll] = useState<Party[] | null>(null)
  const [failed, setFailed] = useState(false)

  // the whole list is read the first time the box opens
  useEffect(() => {
    if (!open || all || failed) return
    let gone = false
    fetch(side === "customer" ? "/api/customers" : "/api/suppliers")
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((rows) => {
        if (gone) return
        const list = (Array.isArray(rows) ? rows : [])
          .map((r: any) => ({ id: Number(r.id), name: String(r.name ?? "").trim() }))
          .filter((p: Party) => p.id > 0 && p.name)
          .sort((a: Party, b: Party) => a.name.localeCompare(b.name, "ar"))
        setAll(list)
      })
      .catch(() => !gone && setFailed(true))
    return () => {
      gone = true
    }
  }, [open, all, failed, side])

  const shown = useMemo(() => {
    if (!query.trim()) {
      const ids = new Set(suggestions.map((s) => s.id))
      return { guesses: suggestions, rest: (all || []).filter((p) => !ids.has(p.id)) }
    }
    return { guesses: [] as Party[], rest: searchParties(all || suggestions, query) }
  }, [query, suggestions, all])

  const label =
    value && "id" in value
      ? value.name
      : value && "newName" in value
        ? fill(t("ceo.pick-keep-new"), { name: value.newName })
        : t(side === "customer" ? "ceo.pick-customer" : "ceo.pick-supplier")

  const pick = (v: PartyChoice) => {
    onChange(v)
    setOpen(false)
    setQuery("")
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          role="combobox"
          aria-expanded={open}
          disabled={disabled}
          className={cn("w-full justify-between font-normal max-md:min-h-11", !value && "border-amber-600 text-amber-800 dark:text-amber-300")}
        >
          <bdi className="truncate">{label}</bdi>
          <ChevronsUpDown className="ms-2 size-4 shrink-0 opacity-60" aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent className="w-[min(22rem,calc(100vw-2rem))] p-0" align="start">
        <Command shouldFilter={false}>
          <CommandInput value={query} onValueChange={setQuery} placeholder={t(side === "customer" ? "ceo.pick-search-customer" : "ceo.pick-search-supplier")} />
          <CommandList className="max-h-72">
            <CommandEmpty>{failed ? t("ceo.pick-load-failed") : all ? t("ceo.pick-none") : t("ceo.pick-loading")}</CommandEmpty>
            {shown.guesses.length > 0 && (
              <CommandGroup heading={t("ceo.pick-guesses")}>
                {shown.guesses.map((p) => (
                  <Item key={`g${p.id}`} party={p} on={!!value && "id" in value && value.id === p.id} onPick={() => pick({ id: p.id, name: p.name })} />
                ))}
              </CommandGroup>
            )}
            {shown.rest.length > 0 && (
              <CommandGroup heading={query.trim() ? undefined : t(side === "customer" ? "ceo.pick-all-customers" : "ceo.pick-all-suppliers")}>
                {shown.rest.map((p) => (
                  <Item key={p.id} party={p} on={!!value && "id" in value && value.id === p.id} onPick={() => pick({ id: p.id, name: p.name })} />
                ))}
              </CommandGroup>
            )}
            {allowNew && typed.trim() && (
              <CommandGroup>
                <CommandItem value="__new__" onSelect={() => pick({ newName: typed.trim() })} className="max-md:min-h-11">
                  <UserPlus className="size-4" aria-hidden="true" />
                  {fill(t("ceo.pick-keep-new"), { name: typed.trim() })}
                </CommandItem>
              </CommandGroup>
            )}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}

function Item({ party, on, onPick }: { party: Party; on: boolean; onPick: () => void }) {
  return (
    <CommandItem value={String(party.id)} onSelect={onPick} className="max-md:min-h-11">
      <Check className={cn("size-4", on ? "opacity-100" : "opacity-0")} aria-hidden="true" />
      <bdi className="truncate">{party.name}</bdi>
    </CommandItem>
  )
}
