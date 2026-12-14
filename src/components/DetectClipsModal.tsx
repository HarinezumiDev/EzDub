"use client"

import { useState } from "react"
import { firstFreeTrack, MAX_TRACKS, useStore, type DetectedSegment } from "@/store/useStore"

function fmt(seconds: number): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const whole = Math.floor(s % 60)
  const tenths = Math.floor((s * 10) % 10)
  return `${m}:${String(whole).padStart(2, "0")}.${tenths}`
}

const MIN_LENGTH_OPTIONS = [
  { value: 0, label: "All" },
  { value: 0.5, label: "≥ 0.5s" },
  { value: 1, label: "≥ 1s" },
  { value: 2, label: "≥ 2s" },
]

export function DetectClipsModal() {
  const detectOpen = useStore((s) => s.detectOpen)
  const setDetectOpen = useStore((s) => s.setDetectOpen)
  const segments = useStore((s) => s.detectedSegments)
  const clips = useStore((s) => s.project.clips)
  const characters = useStore((s) => s.project.characters)
  const characterFilter = useStore((s) => s.characterFilter)
  const videoDuration = useStore((s) => s.videoDuration)
  const createDetectedClips = useStore((s) => s.createDetectedClips)

  const [minLength, setMinLength] = useState(0)

  const [assignTo, setAssignTo] = useState<string>(characterFilter !== "all" ? characterFilter : "")
  const [syncedFilter, setSyncedFilter] = useState(characterFilter)
  if (characterFilter !== syncedFilter) {
    setSyncedFilter(characterFilter)
    setAssignTo(characterFilter !== "all" ? characterFilter : "")
  }

  if (!detectOpen || !segments) return null

  const duration = Math.max(videoDuration, 0.001)
  const visible: DetectedSegment[] = segments.filter((seg) => seg.end - seg.start >= minLength)
  // Auto-placement preview: overlaps land on free tracks, like createDetectedClips does.
  const laneOf = new Map<DetectedSegment, number | null>()
  const working: { start: number; end: number; track: number }[] = clips.map((c) => ({
    start: c.startTime,
    end: c.endTime,
    track: c.track ?? 0,
  }))
  for (const seg of [...visible].sort((a, b) => a.start - b.start)) {
    const lane = firstFreeTrack(
      working.map((w, i) => ({ id: `w${i}`, track: w.track, startTime: w.start, endTime: w.end })),
      null,
      seg.start,
      seg.end
    )
    laneOf.set(seg, lane)
    if (lane !== null) working.push({ start: seg.start, end: seg.end, track: lane })
  }
  const blocked = visible.filter((seg) => laneOf.get(seg) === null)
  const blockedSet = new Set(blocked)
  const creatable = visible.length - blocked.length

  const charColor = (id: string | null) =>
    characters.find((c) => c.id === id)?.color ?? "var(--text-disabled)"

  return (
    <div
      className="fade-in fixed inset-0 z-50 bg-[rgba(0,0,0,0.55)]"
      onClick={() => setDetectOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Detect clips"
        className="modal-in fixed left-1/2 top-1/2 w-[440px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-surface)] p-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-[16px] text-[17px] font-semibold text-[var(--text-primary)]">
          Detect Clips
        </h2>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-[var(--text-primary)]">
            {segments.length === 0
              ? "No speech segments were found in the vocals track."
              : `${segments.length} speech segment${segments.length === 1 ? "" : "s"} found in the vocals track — overlaps go to free tracks.`}
          </p>

          {}
          <div
            className="relative h-7 mt-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] overflow-hidden"
            aria-label="Detected segments overview"
            role="img"
          >
            {clips.map((clip) => (
              <div
                key={clip.id}
                className="absolute top-[3px] bottom-[3px] rounded-[2px]"
                style={{
                  left: `${(clip.startTime / duration) * 100}%`,
                  width: `${Math.max(((clip.endTime - clip.startTime) / duration) * 100, 0.4)}%`,
                  background: charColor(clip.characterId),
                  opacity: 0.55,
                }}
                title={`Existing: ${clip.label}`}
              />
            ))}
                {visible.map((seg, i) => (
                <div
                  key={i}
                  className="absolute top-[3px] bottom-[3px] rounded-[2px]"
                  style={{
                    left: `${(seg.start / duration) * 100}%`,
                    width: `${Math.max(((seg.end - seg.start) / duration) * 100, 0.4)}%`,
                    background: blockedSet.has(seg) ? "var(--text-disabled)" : "var(--accent)",
                    opacity: blockedSet.has(seg) ? 0.4 : 0.45,
                  }}
                  title={`Detected: ${fmt(seg.start)} – ${fmt(seg.end)}${laneOf.get(seg) !== null ? ` → track ${(laneOf.get(seg) ?? 0) + 1}` : ""}`}
                />
              ))}
          </div>

          {segments.length > 0 && (
            <>
              {}
              <div className="flex items-center gap-2 mt-2">
                <span className="text-[12px] text-[var(--text-secondary)]">Min length:</span>
                <div
                  className="flex rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden"
                  role="group"
                  aria-label="Minimum segment length"
                >
                  {MIN_LENGTH_OPTIONS.map((opt) => (
                    <button
                      key={opt.value}
                      className={
                        minLength === opt.value
                          ? "h-7 px-2.5 text-[12px] text-white bg-[var(--accent)]"
                          : "h-7 px-2.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                      }
                      aria-pressed={minLength === opt.value}
                      onClick={() => setMinLength(opt.value)}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>

              {}
              {characters.length > 0 && (
                <div className="flex items-center gap-2 mt-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">Assign to:</span>
                  <select
                    className="h-7 max-w-[200px] rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12px] text-[var(--text-primary)]"
                    value={assignTo}
                    aria-label="Assign created clips to character"
                    onChange={(e) => setAssignTo(e.target.value)}
                  >
                    <option value="">No character</option>
                    {characters.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {}
              <div className="mt-1 max-h-48 overflow-y-auto scroll-thin rounded-md border border-[var(--border)] bg-[var(--bg-base)]">
                {visible.length === 0 ? (
                  <p className="px-3 py-3 text-[13px] text-[var(--text-secondary)]">
                    No segments at this minimum length.
                  </p>
                ) : (
                  visible.map((seg, i) => {
                    const isBlocked = blockedSet.has(seg)
                    return (
                      <div
                        key={i}
                        className={
                          "flex items-center justify-between gap-3 px-3 py-1.5 border-b border-[var(--border)] last:border-b-0 " +
                          (isBlocked ? "opacity-50" : "")
                        }
                      >
                        <span className="flex items-center gap-2 min-w-0">
                          <span className="text-[12px] text-[var(--text-disabled)] tabular-nums">
                            {String(i + 1).padStart(2, "0")}
                          </span>
                          <span className="text-[13px] text-[var(--text-primary)] tabular-nums truncate">
                            {fmt(seg.start)} – {fmt(seg.end)}
                          </span>
                          {laneOf.get(seg) !== null && (laneOf.get(seg) ?? 0) > 0 && (
                            <span className="shrink-0 text-[10px] px-1 rounded border border-[var(--border)] text-[var(--text-secondary)] tabular-nums">
                              T{(laneOf.get(seg) ?? 0) + 1}
                            </span>
                          )}
                        </span>
                        <span className="flex items-center gap-2 shrink-0">
                          {isBlocked && (
                            <span
                              className="text-[11px] px-1.5 py-0.5 rounded border border-[var(--border)] text-[var(--text-secondary)]"
                              title="Fully overlaps an existing clip — will be skipped"
                            >
                              overlap
                            </span>
                          )}
                          <span className="text-[12px] text-[var(--text-secondary)] tabular-nums">
                            {(seg.end - seg.start).toFixed(1)}s
                          </span>
                        </span>
                      </div>
                    )
                  })
                )}
              </div>

              {blocked.length > 0 && (
                <p className="text-[12px] text-[var(--text-secondary)]">
                  {blocked.length} of {visible.length} overlap on all {MAX_TRACKS} tracks and will be skipped.
                </p>
              )}
            </>
          )}
        </div>

        <div className="mt-[20px] flex justify-end gap-2">
          <button
            type="button"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setDetectOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={creatable === 0}
            className="h-8 rounded-md bg-[var(--accent)] px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-dim)] disabled:opacity-60"
            onClick={() => createDetectedClips(visible.filter((seg) => !blockedSet.has(seg)), assignTo || null)}
          >
            {creatable === 0 ? "Create Clips" : `Create ${creatable} Clip${creatable === 1 ? "" : "s"}`}
          </button>
        </div>
      </div>
    </div>
  )
}

export default DetectClipsModal
