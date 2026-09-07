"use client"

import { useStore } from "@/store/useStore"
import { formatTime } from "@/utils/formatTime"

export function ProjectStats() {
  const open = useStore((s) => s.statsOpen)
  const setOpen = useStore((s) => s.setStatsOpen)

  const project = useStore((s) => s.project)
  const videoDuration = useStore((s) => s.videoDuration)
  const videoName = useStore((s) => s.project.videoPath)
  const takeBuffers = useStore((s) => s.takeBuffers)

  if (!open) return null

  const clips = project.clips
  const total = clips.length
  const recorded = clips.filter((c) => c.status === "recorded").length
  const retry = clips.filter((c) => c.status === "retry").length
  const empty = clips.filter((c) => c.status === "empty").length

  const scripted = clips.filter((c) => c.script.trim().length > 0).length
  const completionPct = total > 0 ? Math.round((recorded / total) * 100) : 0

  let recordedSec = 0
  for (const c of clips) {
    const buf = takeBuffers[c.id]
    if (!buf) continue
    const trimStart = Math.max(0, Math.min(c.takeTrimStart, buf.duration))
    const trimEndRaw = c.takeTrimEnd ?? null
    const trimEnd = trimEndRaw === null ? buf.duration : Math.min(trimEndRaw, buf.duration)
    const trimDur = Math.max(0, trimEnd - trimStart)

    recordedSec += trimDur / Math.max(0.1, c.takeSpeed)
  }

  const byCharacter = new Map<
    string,
    { name: string; color: string; clips: number; recorded: number; recordedSec: number }
  >()
  for (const c of clips) {
    const ch = project.characters.find((p) => p.id === c.characterId)
    const key = c.characterId ?? "__unassigned"
    const existing = byCharacter.get(key)
    const buf = takeBuffers[c.id]
    let takeSec = 0
    if (buf) {
      const trimStart = Math.max(0, Math.min(c.takeTrimStart, buf.duration))
      const trimEndRaw = c.takeTrimEnd ?? null
      const trimEnd = trimEndRaw === null ? buf.duration : Math.min(trimEndRaw, buf.duration)
      takeSec = Math.max(0, trimEnd - trimStart) / Math.max(0.1, c.takeSpeed)
    }
    if (existing) {
      existing.clips += 1
      if (c.status === "recorded") existing.recorded += 1
      existing.recordedSec += takeSec
    } else {
      byCharacter.set(key, {
        name: ch?.name ?? "Unassigned",
        color: ch?.color ?? "var(--text-disabled)",
        clips: 1,
        recorded: c.status === "recorded" ? 1 : 0,
        recordedSec: takeSec,
      })
    }
  }
  const breakdown = Array.from(byCharacter.values()).sort((a, b) => b.clips - a.clips)

  const lastSaved = project.lastSaved
    ? new Date(project.lastSaved).toLocaleString()
    : "never"

  return (
    <div
      className="fade-in fixed inset-0 z-[74] bg-[rgba(0,0,0,0.55)]"
      onClick={() => setOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Project statistics"
        className="modal-in absolute left-1/2 top-1/2 w-[460px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-64px)] overflow-y-auto scroll-thin -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <h2 className="text-[17px] font-semibold text-[var(--text-primary)] truncate" title={project.name}>
              {project.name}
            </h2>
            <p className="mt-1 text-[12px] text-[var(--text-secondary)] truncate" title={videoName || "No video imported"}>
              {videoName || "No video imported"}
            </p>
          </div>
          <span className="shrink-0 px-2 py-1 rounded text-[11px] tabular-nums"
            style={{
              color: completionPct === 100 ? "var(--ok)" : "var(--text-secondary)",
              background: "color-mix(in srgb, var(--bg-elevated) 80%, transparent)",
              border: "1px solid var(--border)",
            }}
            title={`${recorded} of ${total} clips recorded`}
          >
            {completionPct}% done
          </span>
        </div>

        {}
        <div className="mt-4 grid grid-cols-3 gap-2">
          <Stat label="Video" value={formatTime(videoDuration)} />
          <Stat label="Clips" value={String(total)} />
          <Stat label="Characters" value={String(project.characters.length)} />
          <Stat label="Recorded" value={String(recorded)} accent="ok" />
          <Stat label="For retry" value={String(retry)} accent="warn" />
          <Stat label="Empty" value={String(empty)} />
          <Stat label="Scripted" value={`${scripted}/${total}`} />
        </div>

        {}
        <div className="mt-3 px-3 py-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] flex items-center justify-between">
          <span className="text-[12px] text-[var(--text-secondary)]">
            Recorded audio time
          </span>
          <span className="text-[13px] tabular-nums text-[var(--text-primary)]">
            {formatTime(recordedSec)}
          </span>
        </div>

        {}
        {breakdown.length > 0 && (
          <div className="mt-4">
            <h3 className="mb-2 text-[11px] uppercase tracking-[0.08em] text-[var(--text-secondary)]">
              By character
            </h3>
            <div className="flex flex-col gap-1">
              {breakdown.map((row) => (
                <div
                  key={row.name}
                  className="flex items-center gap-3 px-2 py-1.5 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)]"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ background: row.color }}
                    aria-hidden
                  />
                  <span className="flex-1 min-w-0 truncate text-[13px] text-[var(--text-primary)]" title={row.name}>
                    {row.name}
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {row.recorded}/{row.clips} clips
                  </span>
                  <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-secondary)]">
                    {formatTime(row.recordedSec)}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {}
        <div className="mt-4 pt-3 border-t border-[var(--border)] flex items-center justify-between">
          <span className="text-[11px] text-[var(--text-disabled)]">
            Last saved: {lastSaved}
          </span>
          <button
            type="button"
            className="h-8 px-4 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setOpen(false)}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

function Stat({
  label,
  value,
  accent,
}: {
  label: string
  value: string
  accent?: "ok" | "warn"
}) {
  const color =
    accent === "ok" ? "var(--ok)" : accent === "warn" ? "var(--warn)" : "var(--text-primary)"
  return (
    <div className="px-3 py-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] flex flex-col gap-0.5">
      <span className="text-[10px] uppercase tracking-[0.06em] text-[var(--text-disabled)]">
        {label}
      </span>
      <span className="text-[15px] tabular-nums" style={{ color }}>
        {value}
      </span>
    </div>
  )
}

export default ProjectStats
