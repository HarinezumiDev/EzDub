"use client"

import { useStore } from "@/store/useStore"

function formatSavedAt(iso: string): string {
  if (!iso) return ""
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ""
  return d.toLocaleString(undefined, {
    month: "short",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  })
}

export function RestorePrompt() {
  const savedSession = useStore((s) => s.savedSession)
  const restoreSession = useStore((s) => s.restoreSession)
  const discardSavedSession = useStore((s) => s.discardSavedSession)

  if (!savedSession) return null

  const savedAt = formatSavedAt(savedSession.lastSaved)
  const meta = [
    savedSession.videoName,
    `${savedSession.clipCount} clip${savedSession.clipCount === 1 ? "" : "s"}`,
    `${savedSession.takeCount} take${savedSession.takeCount === 1 ? "" : "s"}`,
  ]
    .filter(Boolean)
    .join(" · ")

  const { clipCount, recordedCount, retryCount } = savedSession
  const done = clipCount > 0 && recordedCount === clipCount
  const pct = clipCount > 0 ? Math.round((recordedCount / clipCount) * 100) : 0

  return (
    <div className="fade-in flex w-[380px] max-w-full flex-col items-center gap-2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] px-8 py-6 text-center">
      <p className="text-[11px] uppercase tracking-[0.08em] text-[var(--text-secondary)]">
        Saved session found
      </p>
      <p className="text-[17px] font-medium text-[var(--text-primary)]" title={savedSession.name}>
        {savedSession.name}
      </p>
      <p className="text-[12px] text-[var(--text-secondary)]">{meta}</p>

      {}
      {clipCount > 0 && (
        <div className="mt-1 flex w-full flex-col items-center gap-1.5" aria-hidden>
          <div className="flex items-center gap-1.5 text-[12px] leading-none">
            <span className="tabular-nums" style={{ color: "var(--ok)" }}>
              {recordedCount} recorded
            </span>
            {retryCount > 0 && (
              <>
                <span className="text-[var(--text-disabled)]">·</span>
                <span className="tabular-nums" style={{ color: "var(--warn)" }}>
                  {retryCount} for retry
                </span>
              </>
            )}
            <span className="text-[var(--text-disabled)]">·</span>
            <span
              className="tabular-nums font-medium"
              style={{ color: done ? "var(--ok)" : "var(--text-secondary)" }}
            >
              {done ? "all recorded" : `${pct}%`}
            </span>
          </div>
          <div className="h-[3px] w-full overflow-hidden rounded-full bg-[var(--bg-elevated)]">
            <div
              className="h-full rounded-full transition-[width] duration-300 ease-out"
              style={{
                width: `${pct}%`,
                background: done ? "var(--ok)" : "var(--accent)",
              }}
            />
          </div>
        </div>
      )}

      {savedAt && <p className="text-[12px] text-[var(--text-disabled)]">Last saved {savedAt}</p>}
      <div className="mt-2 flex items-center gap-2">
        <button
          type="button"
          className="h-8 px-4 rounded-md bg-[var(--accent)] text-white text-[13px] font-medium hover:bg-[var(--accent-dim)]"
          onClick={() => void restoreSession()}
        >
          Restore Session
        </button>
        <button
          type="button"
          className="h-8 px-4 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
          onClick={() => void discardSavedSession()}
        >
          Discard
        </button>
      </div>
    </div>
  )
}

export default RestorePrompt
