"use client"

import { useEffect, useRef, useState } from "react"
import { useStore, type Clip } from "@/store/useStore"
import { findZeroCrossing } from "@/utils/audio"
import { restartAudioIfPlaying } from "@/utils/playback"

const MIN_TRIM = 0.05

export default function TrimDialog() {
  const open = useStore((s) => s.trimDialogOpen)
  const setTrimDialogOpen = useStore((s) => s.setTrimDialogOpen)
  const selectedClip = useStore((s) =>
    s.selectedClipId ? s.project.clips.find((c) => c.id === s.selectedClipId) : undefined
  )
  const takeBuffer = useStore((s) => (s.selectedClipId ? s.takeBuffers[s.selectedClipId] : undefined))

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        setTrimDialogOpen(false)
      } else if (e.key === "Enter") {
        e.preventDefault()
        const el = document.getElementById("trim-apply-btn") as HTMLButtonElement | null
        if (el && !el.disabled) el.click()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open, setTrimDialogOpen])

  if (!open || !selectedClip || !takeBuffer) return null

  return (
    <div
      className="fade-in fixed inset-0 z-[74] bg-[rgba(0,0,0,0.55)]"
      onClick={() => setTrimDialogOpen(false)}
      role="presentation"
    >
      <TrimDialogForm key={selectedClip.id} clip={selectedClip} buffer={takeBuffer} />
    </div>
  )
}

function TrimDialogForm({ clip, buffer }: { clip: Clip; buffer: AudioBuffer }) {
  const setTrimDialogOpen = useStore((s) => s.setTrimDialogOpen)
  const setTakeTrim = useStore((s) => s.setTakeTrim)
  const resetTakeTrim = useStore((s) => s.resetTakeTrim)

  const [startVal, setStartVal] = useState(() => clip.takeTrimStart.toFixed(3))
  const [endVal, setEndVal] = useState(() => (clip.takeTrimEnd ?? buffer.duration).toFixed(3))
  const startRef = useRef<HTMLInputElement>(null)

  const dur = buffer.duration

  useEffect(() => {
    const el = startRef.current
    if (el) {
      el.focus()
      el.select()
    }
  }, [])

  const s = parseFloat(startVal)
  const e = parseFloat(endVal)
  const haveNumbers =
    startVal.trim() !== "" && endVal.trim() !== "" && Number.isFinite(s) && Number.isFinite(e)
  const valid = haveNumbers && s >= 0 && e <= dur + 1e-9 && e - s >= MIN_TRIM

  let error: string | null = null
  if (haveNumbers) {
    if (s < 0) error = "Start must be at least 0."
    else if (e > dur + 1e-9) error = `End must be at most the take length (${dur.toFixed(3)}s).`
    else if (e - s < MIN_TRIM) error = `Keep at least ${MIN_TRIM.toFixed(2)}s of region.`
  } else if (startVal.trim() !== "" || endVal.trim() !== "") {
    error = "Enter numbers in seconds (e.g. 0.250)."
  }

  const apply = () => {
    if (!valid) return
    setTakeTrim(clip.id, s, e)
    restartAudioIfPlaying()
    setTrimDialogOpen(false)
  }

  const alignToZeroCrossings = () => {
    const s0 = Number.isFinite(s) ? Math.max(0, Math.min(s, dur)) : 0
    const e0 = Number.isFinite(e) ? Math.max(0, Math.min(e, dur)) : dur
    const zs = findZeroCrossing(buffer, s0) ?? s0
    let ze = findZeroCrossing(buffer, e0) ?? e0

    if (ze - zs < MIN_TRIM) ze = Math.min(dur, zs + MIN_TRIM)
    setStartVal(zs.toFixed(3))
    setEndVal(Math.min(ze, dur).toFixed(3))
  }

  const regionLen = haveNumbers ? Math.max(0, e - s) : 0
  const trimActive = clip.takeTrimStart > 0.005 || clip.takeTrimEnd !== null

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Set trim precisely"
      className="modal-in absolute left-1/2 top-1/2 w-[380px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-5"
      onClick={(ev) => ev.stopPropagation()}
    >
      <h2 className="text-[15px] font-medium text-[var(--text-primary)]">
        Trim Take — {clip.label}
      </h2>
      <p className="mt-1 text-[12px] text-[var(--text-secondary)]">
        Set the active region of the take in seconds ({dur.toFixed(3)}s recorded). Playback and
        export use exactly this range.
      </p>

      <div className="mt-4 grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            Start (s)
          </span>
          <input
            ref={startRef}
            type="number"
            inputMode="decimal"
            step={0.001}
            min={0}
            max={dur}
            value={startVal}
            onChange={(ev) => setStartVal(ev.target.value)}
            className="h-8 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
            aria-label="Trim start in seconds"
            onFocus={(ev) => ev.target.select()}
          />
        </label>
        <label className="flex flex-col gap-1.5">
          <span className="text-[11px] uppercase tracking-[0.06em] text-[var(--text-secondary)]">
            End (s)
          </span>
          <input
            type="number"
            inputMode="decimal"
            step={0.001}
            min={0}
            max={dur}
            value={endVal}
            onChange={(ev) => setEndVal(ev.target.value)}
            className="h-8 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] tabular-nums focus:outline-none focus:border-[var(--accent)]"
            aria-label="Trim end in seconds"
            onFocus={(ev) => ev.target.select()}
          />
        </label>
      </div>

      {}
      <div className="mt-3 flex items-center justify-between rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-3 py-2">
        <span className="text-[12px] text-[var(--text-secondary)]">Region length</span>
        <span
          className="text-[13px] tabular-nums font-medium"
          style={{ color: valid ? "var(--ok)" : "var(--warn)" }}
        >
          {haveNumbers ? `${regionLen.toFixed(3)}s` : "—"}
          <span className="ml-1.5 text-[11px] font-normal text-[var(--text-disabled)]">
            of {dur.toFixed(3)}s
          </span>
        </span>
      </div>

      {}
      <p className="mt-2 text-[11px] text-[var(--text-disabled)]">
        Tip: <kbd className="kbd scale-90">Shift</kbd> + <kbd className="kbd scale-90">[</kbd> /{" "}
        <kbd className="kbd scale-90">]</kbd> nudges the bounds by 10 ms — hold{" "}
        <kbd className="kbd scale-90">Alt</kbd> to reverse.
      </p>

      {error && (
        <p className="mt-2 text-[12px]" style={{ color: "var(--warn)" }} role="alert">
          {error}
        </p>
      )}

      <div className="mt-4 flex items-center gap-2">
        <button
          type="button"
          className="h-8 px-2.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          onClick={alignToZeroCrossings}
          title="Nudge both bounds to the nearest zero-amplitude sample — click-free trims"
        >
          ⇄ Align to Zero-Crossings
        </button>
        <button
          type="button"
          disabled={!trimActive}
          className="h-8 px-2.5 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
          style={!trimActive ? { color: "var(--text-disabled)" } : undefined}
          title={trimActive ? "Collapse the trim back to the full take (T)" : "Take is not trimmed"}
          onClick={() => {
            resetTakeTrim(clip.id)
            restartAudioIfPlaying()
            setStartVal((0).toFixed(3))
            setEndVal(dur.toFixed(3))
          }}
        >
          Reset
        </button>
        <span className="flex-1" />
        <button
          type="button"
          className="h-8 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          onClick={() => setTrimDialogOpen(false)}
        >
          Cancel
        </button>
        <button
          id="trim-apply-btn"
          type="button"
          disabled={!valid}
          className="h-8 px-4 rounded-md bg-[var(--accent)] text-white text-[13px] font-medium hover:brightness-110 disabled:opacity-40 disabled:hover:brightness-100"
          onClick={apply}
        >
          Apply
        </button>
      </div>
    </div>
  )
}
