// The AI Assistant's mark (owner-approved, 2026-12-11): a blue circle with a coin and a check mark.
// Used by the accountant's chat and the CEO chat.
export const ASSISTANT_NAME = { ar: "المساعد الذكي", en: "AI Assistant" } as const

export function AssistantIcon({ size = 36, className = "" }: { size?: number; className?: string }) {
  return (
    <span
      aria-hidden="true"
      className={`inline-flex shrink-0 items-center justify-center rounded-full bg-blue-600 text-white ${className}`}
      style={{ width: size, height: size }}
    >
      <svg width={Math.round(size * 0.55)} height={Math.round(size * 0.55)} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
        <circle cx="12" cy="12" r="8.5" />
        <circle cx="12" cy="12" r="5.5" strokeWidth="1.2" />
        <path d="M9.6 12.2l1.7 1.7 3.2-3.4" />
      </svg>
    </span>
  )
}
