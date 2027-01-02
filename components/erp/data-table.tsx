"use client"

import { useEffect, useRef, type ComponentProps } from "react"
import { Table, TableCell, TableHead } from "@/components/ui/table"
import { useI18n } from "@/lib/i18n-context"
import { cn } from "@/lib/utils"

// Thin styled wrappers over components/ui/table. Header cells start-align (RTL-safe); the end-aligned heads
// use `!` because ErpTable's descendant rule outranks a plain class on the cell.
// The Actions column is pinned (with its own background) only while the table is wider than its box and
// scrolls sideways; otherwise it is an ordinary column, so its shade matches the rest of the row (owner,
// 2027-01-02: "a discrepancy in the shade between overview and status").
export function ErpTable({ className, ...props }: ComponentProps<typeof Table>) {
  const ref = useRef<HTMLTableElement>(null)
  useEffect(() => {
    const table = ref.current
    const box = table?.parentElement
    if (!table || !box || typeof ResizeObserver === "undefined") return
    const check = () => {
      table.dataset.scrolls = box.scrollWidth > box.clientWidth + 1 ? "true" : "false"
    }
    check()
    const watch = new ResizeObserver(check)
    watch.observe(box)
    watch.observe(table)
    return () => watch.disconnect()
  }, [])
  return (
    <Table
      ref={ref}
      className={cn(
        "group/erp [&_tbody_tr]:h-[38px] [&_th]:h-8 [&_th]:text-start [&_th]:text-xs [&_th]:uppercase [&_th]:tracking-wide [&_th]:text-muted-foreground",
        className,
      )}
      {...props}
    />
  )
}

// pinned only while the table scrolls sideways (see ErpTable)
const PINNED = "group-data-[scrolls=true]/erp:sticky group-data-[scrolls=true]/erp:end-0 group-data-[scrolls=true]/erp:bg-card"

export function NumHead({ className, ...props }: ComponentProps<typeof TableHead>) {
  return <TableHead className={cn("whitespace-nowrap text-end! tabular-nums", className)} {...props} />
}

// <bdi> keeps a negative amount ("-1,500.00") in order inside Arabic pages.
export function NumCell({ className, children, ...props }: ComponentProps<typeof TableCell>) {
  return (
    <TableCell className={cn("whitespace-nowrap text-end tabular-nums", className)} {...props}>
      <bdi>{children}</bdi>
    </TableCell>
  )
}

export function IdCell({ className, ...props }: ComponentProps<typeof TableCell>) {
  return <TableCell className={cn("whitespace-nowrap font-semibold text-link", className)} {...props} />
}

export function ActionsHead({ className, children, ...props }: ComponentProps<typeof TableHead>) {
  const { t } = useI18n()
  return (
    <TableHead data-pinned="" className={cn(PINNED, "text-end!", className)} {...props}>
      {children ?? t("field.actions")}
    </TableHead>
  )
}

export function ActionsCell({ className, children, ...props }: ComponentProps<typeof TableCell>) {
  return (
    <TableCell data-pinned="" className={cn(PINNED, "whitespace-nowrap", className)} {...props}>
      <div className="flex justify-end gap-1">{children}</div>
    </TableCell>
  )
}
