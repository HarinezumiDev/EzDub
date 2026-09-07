"use client"

import { useStore } from "@/store/useStore"

export function ImportOverlay() {
  const importing = useStore((s) => s.importing)
  const restoring = useStore((s) => s.restoring)
  const stage = useStore((s) => s.importStage)
  const progress = useStore((s) => s.importProgress)

  if (!importing && !restoring) return null

  const pct = progress !== null ? Math.round(progress * 100) : null

  return (
    <div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-3 bg-[rgba(15,15,16,0.8)]">
      <div className="spinner" />
      <p className="text-[15px] text-[var(--text-primary)]">
        {restoring ? "Restoring last session..." : "Separating audio tracks..."}
      </p>

      {restoring ? (
        <p className="text-[13px] text-[var(--text-secondary)]">
          Reloading your video, stems and recorded takes.
        </p>
      ) : (
        <div className="flex flex-col items-center gap-2 w-[320px] max-w-[80%]">
          {}
          <p className="text-[13px] text-[var(--text-secondary)]" aria-live="polite">
            {stage ?? "This may take a moment"}
            {pct !== null ? ` — ${pct}%` : ""}
          </p>
          {pct !== null && (
            <div
              className="w-full h-[3px] rounded-full bg-[var(--bg-elevated)] overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={pct}
              aria-label="Separation progress"
            >
              <div
                className="h-full rounded-full"
                style={{
                  width: `${pct}%`,
                  background: "var(--accent)",
                  transition: "width 150ms linear",
                }}
              />
            </div>
          )}
          <p className="text-[13px] text-[var(--text-secondary)]">
            Higher quality takes longer — this may run minutes on slow hardware.
          </p>
        </div>
      )}
    </div>
  )
}

export default ImportOverlay
