"use client"
// Draws the chat's answer as real headings, bold text, lists and tables (lib/chat-markdown.ts). React elements only:
// the model's text is never put into the page as HTML.
import { Fragment } from "react"
import { parseMarkdown, type Inline } from "@/lib/chat-markdown"

function Parts({ parts }: { parts: Inline[] }) {
  return (
    <>
      {parts.map((p, i) =>
        p.t === "bold" ? (
          <strong key={i} className="font-semibold">
            {p.v}
          </strong>
        ) : p.t === "italic" ? (
          <em key={i}>{p.v}</em>
        ) : p.t === "code" ? (
          <code key={i} className="rounded bg-background/70 px-1 py-0.5 text-[0.85em]">
            {p.v}
          </code>
        ) : (
          <Fragment key={i}>{p.v}</Fragment>
        ),
      )}
    </>
  )
}

const ALIGN = { start: "text-start", center: "text-center", end: "text-end" } as const

export function ChatText({ text }: { text: string }) {
  const blocks = parseMarkdown(text)
  return (
    <div className="flex flex-col gap-2 text-sm leading-relaxed break-words" dir="auto">
      {blocks.map((b, i) => {
        if (b.k === "heading")
          return (
            <p key={i} className={b.level === 1 ? "text-base font-bold" : "font-bold"} dir="auto">
              <Parts parts={b.parts} />
            </p>
          )
        if (b.k === "rule") return <hr key={i} className="border-border" />
        if (b.k === "code")
          return (
            <pre key={i} className="overflow-x-auto rounded-md bg-background/70 p-2 text-xs" dir="ltr">
              {b.text}
            </pre>
          )
        if (b.k === "list") {
          const Tag = b.ordered ? "ol" : "ul"
          return (
            <Tag key={i} className={`${b.ordered ? "list-decimal" : "list-disc"} flex flex-col gap-0.5 ps-5`} dir="auto">
              {b.items.map((it, j) => (
                <li key={j}>
                  <Parts parts={it} />
                </li>
              ))}
            </Tag>
          )
        }
        if (b.k === "table")
          return (
            <div key={i} className="overflow-x-auto rounded-md border border-border bg-background">
              <table className="w-full border-collapse text-xs">
                <thead>
                  <tr className="bg-muted/60">
                    {b.head.map((c, j) => (
                      <th key={j} className={`border-b border-border px-2 py-1.5 font-semibold whitespace-nowrap ${ALIGN[b.align[j]]}`}>
                        <Parts parts={c} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, j) => (
                    <tr key={j} className="border-b border-border last:border-0">
                      {r.map((c, k) => (
                        <td key={k} className={`px-2 py-1.5 tabular-nums ${ALIGN[b.align[k]]}`}>
                          <Parts parts={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )
        return (
          <p key={i} dir="auto">
            {b.lines.map((l, j) => (
              <Fragment key={j}>
                {j > 0 && <br />}
                <Parts parts={l} />
              </Fragment>
            ))}
          </p>
        )
      })}
    </div>
  )
}
