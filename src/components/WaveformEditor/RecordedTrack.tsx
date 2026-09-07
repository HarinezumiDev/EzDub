"use client"

import { useEffect, useMemo, useRef, useState } from "react"
import WaveSurfer from "wavesurfer.js"
import { useStore } from "@/store/useStore"
import { cssVar } from "@/utils/css"
import { computePeakRange, computeRmsRange, findZeroCrossing } from "@/utils/audio"
import { restartAudioIfPlaying } from "@/utils/playback"

const SPEED_OPTIONS = [0.75, 1, 1.1, 1.25, 1.5]

const FINE_TRIM_STEP = 0.01

export default function RecordedTrack({ pxPerSec }: { pxPerSec: number }) {
  const selectedClip = useStore((s) =>
    s.selectedClipId ? s.project.clips.find((c) => c.id === s.selectedClipId) : undefined
  )
  const takeBuffer = useStore((s) => (s.selectedClipId ? s.takeBuffers[s.selectedClipId] : undefined))
  const snap = useStore((s) => s.snap)
  const zcSnap = useStore((s) => s.zcSnap)
  const setZcSnap = useStore((s) => s.setZcSnap)
  const updateClip = useStore((s) => s.updateClip)
  const resetTakeTrim = useStore((s) => s.resetTakeTrim)
  const setTrimDialogOpen = useStore((s) => s.setTrimDialogOpen)

  const containerRef = useRef<HTMLDivElement>(null)
  const [menu, setMenu] = useState<{ x: number; y: number } | null>(null)
  const [hoveredHandle, setHoveredHandle] = useState<"start" | "end" | null>(null)

  const rate = selectedClip?.takeSpeed ?? 1

  useEffect(() => {
    const el = containerRef.current
    if (!el || !takeBuffer || pxPerSec <= 0) return
    const ws = WaveSurfer.create({
      container: el,
      height: 80,
      waveColor: cssVar("--waveform-recorded") || "#5aff8a",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      cursorWidth: 0,
      interact: false,
      peaks: [takeBuffer.getChannelData(0)],
      duration: takeBuffer.duration,
    })
    return () => {
      ws.destroy()
    }
  }, [takeBuffer, pxPerSec, rate])

  useEffect(() => {
    if (!menu) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setMenu(null)
    }
    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [menu])

  const onHandlePointerDown = (e: React.PointerEvent) => {
    if (!selectedClip || pxPerSec <= 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const startOffset = selectedClip.takeOffset
    const clipStart = selectedClip.startTime
    const snapVal = snap === "off" ? null : snap

    const onMove = (ev: PointerEvent) => {
      const dSec = (ev.clientX - startX) / pxPerSec
      let newStart = clipStart + (startOffset + dSec * 1000) / 1000
      if (snapVal) newStart = Math.round(newStart / snapVal) * snapVal
      const newOffset = Math.round((newStart - clipStart) * 1000)
      if (newOffset !== startOffset) {
        updateClip(selectedClip.id, { takeOffset: newOffset })
        restartAudioIfPlaying()
      }
    }
    const onUp = () => {
      target.removeEventListener("pointermove", onMove)
      target.removeEventListener("pointerup", onUp)
    }
    target.addEventListener("pointermove", onMove)
    target.addEventListener("pointerup", onUp)
  }

  const onTrimPointerDown = (which: "start" | "end") => (e: React.PointerEvent) => {
    if (!selectedClip || !takeBuffer || pxPerSec <= 0) return
    e.preventDefault()
    e.stopPropagation()
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const startX = e.clientX
    const bufferDur = takeBuffer.duration
    const startTrim = Math.max(0, Math.min(selectedClip.takeTrimStart, bufferDur))
    const endTrimRaw = selectedClip.takeTrimEnd ?? null
    const endTrim = endTrimRaw === null ? bufferDur : Math.min(endTrimRaw, bufferDur)
    const snapVal = snap === "off" ? null : snap
    const wasPlaying = useStore.getState().playing

    const onMove = (ev: PointerEvent) => {
      const dSec = (ev.clientX - startX) / pxPerSec

      let v = (which === "start" ? startTrim : endTrim) + dSec
      if (ev.shiftKey) {
        v = Math.round(v / FINE_TRIM_STEP) * FINE_TRIM_STEP
      } else if (zcSnap) {

        const zc = findZeroCrossing(takeBuffer, v)
        if (zc !== null) v = zc
      } else if (snapVal) {
        v = Math.round(v / snapVal) * snapVal
      }
      v = Math.max(0, Math.min(v, bufferDur))

      if (which === "start") {
        const maxStart = Math.max(0, endTrim - 0.05)
        v = Math.min(v, maxStart)
        if (v !== selectedClip.takeTrimStart) {
          updateClip(selectedClip.id, { takeTrimStart: v })
          restartAudioIfPlaying()
        }
      } else {
        const minEnd = startTrim + 0.05

        v = Math.max(v, minEnd)
        const currentNum = selectedClip.takeTrimEnd ?? bufferDur
        if (v !== currentNum) {
          updateClip(selectedClip.id, { takeTrimEnd: v >= bufferDur - 0.005 ? null : v })
          restartAudioIfPlaying()
        }
      }
    }
    const onUp = () => {
      target.removeEventListener("pointermove", onMove)
      target.removeEventListener("pointerup", onUp)
      setHoveredHandle(null)

      if (wasPlaying) restartAudioIfPlaying()
    }
    target.addEventListener("pointermove", onMove)
    target.addEventListener("pointerup", onUp)
  }

  const takeStart = selectedClip ? selectedClip.startTime + selectedClip.takeOffset / 1000 : 0
  const blockWidth = takeBuffer ? (takeBuffer.duration / rate) * pxPerSec : 0

  const bufferDur = takeBuffer?.duration ?? 0
  const trimStartPos = Math.max(0, Math.min(selectedClip?.takeTrimStart ?? 0, bufferDur))
  const trimEndRaw = selectedClip?.takeTrimEnd ?? null
  const trimEndPos = trimEndRaw === null ? bufferDur : Math.min(trimEndRaw, bufferDur)
  const trimActive = takeBuffer && (trimStartPos > 0.005 || trimEndPos < bufferDur - 0.005)

  const trimStartX = (trimStartPos / rate) * pxPerSec
  const trimEndX = (trimEndPos / rate) * pxPerSec

  const peakDb = useMemo(() => {
    if (!takeBuffer) return null
    const peak = computePeakRange(takeBuffer, trimStartPos, trimEndPos)
    return peak > 0 ? 20 * Math.log10(peak) : null
  }, [takeBuffer, trimStartPos, trimEndPos])

  const rmsDb = useMemo(() => {
    if (!takeBuffer) return null
    const rms = computeRmsRange(takeBuffer, trimStartPos, trimEndPos)
    return rms > 0 ? 20 * Math.log10(rms) : null
  }, [takeBuffer, trimStartPos, trimEndPos])

  return (
    <div className="relative h-20 border-b border-[var(--border)] bg-[var(--waveform-bg)]">
      {selectedClip && takeBuffer ? (
        <div
          className="absolute top-0 bottom-0 z-10 group"
          style={{ left: takeStart * pxPerSec, width: Math.max(blockWidth, 2) }}
          onClick={(e) => e.stopPropagation()}
          onContextMenu={(e) => {
            e.preventDefault()
            e.stopPropagation()
            setMenu({ x: e.clientX, y: e.clientY })
          }}
        >
          {}
          <div ref={containerRef} className="absolute inset-0" />

          {}
          {trimActive && (
            <>
              {}
              {trimStartX > 0 && (
                <div
                  className="absolute top-0 bottom-0 pointer-events-none"
                  style={{
                    left: 0,
                    width: trimStartX,
                    background: "rgba(0,0,0,0.55)",
                  }}
                  aria-hidden
                />
              )}
              {}
              {trimEndX < blockWidth && (
                <div
                  className="absolute top-0 bottom-0 pointer-events-none"
                  style={{
                    left: trimEndX,
                    right: 0,
                    background: "rgba(0,0,0,0.55)",
                  }}
                  aria-hidden
                />
              )}
            </>
          )}

          {}
          <div
            className="absolute top-1 left-2 z-20 px-1.5 py-0.5 rounded text-[10px] uppercase tracking-[0.08em] pointer-events-none opacity-0 group-hover:opacity-100 transition-opacity duration-150"
            style={{
              color: "var(--waveform-recorded)",
              background: "color-mix(in srgb, var(--bg-surface) 80%, transparent)",
            }}
            aria-hidden
          >
            {selectedClip.takeNormalized ? "Normalized" : "Take"}
          </div>
          {}
          {selectedClip.status === "retry" && (
            <span
              className="absolute top-1 left-2 z-20 px-1.5 py-0.5 rounded text-[10px] font-medium pointer-events-none"
              style={{
                color: "var(--warn)",
                background: "color-mix(in srgb, var(--warn) 14%, transparent)",
                border: "1px solid color-mix(in srgb, var(--warn) 45%, transparent)",
              }}
              title="Flagged for retry — press F to approve, R to re-record"
            >
              ⟳ retry
            </span>
          )}
          {}
          <div className="absolute top-1 right-1 z-20 flex flex-col items-end gap-0.5 pointer-events-none">
            {selectedClip.takeOffset !== 0 && (
              <span
                className="px-1 rounded text-[11px] tabular-nums"
                style={{
                  color: "var(--text-secondary)",
                  background: "color-mix(in srgb, var(--bg-surface) 85%, transparent)",
                }}
                title="Take timing offset — drag the left handle, or nudge with [ and ]"
              >
                {selectedClip.takeOffset > 0 ? "+" : ""}
                {(selectedClip.takeOffset / 1000).toFixed(2)}s
              </span>
            )}
            <span
              className="px-1 rounded text-[10px] tabular-nums"
              style={{
                color: "var(--text-secondary)",
                background: "color-mix(in srgb, var(--bg-surface) 85%, transparent)",
              }}
              title="Peak level of the active (trimmed) region, before normalization"
            >
              {peakDb === null ? "\u2212\u221E dBFS" : `${peakDb.toFixed(1)} dBFS`}
            </span>
            {}
            <span
              className="px-1 rounded text-[10px] tabular-nums"
              style={{
                color: "var(--text-secondary)",
                background: "color-mix(in srgb, var(--bg-surface) 85%, transparent)",
              }}
              title="Average level (RMS) of the active region — match this across takes for consistent loudness"
            >
              RMS {rmsDb === null ? "\u2212\u221E" : rmsDb.toFixed(1)} dB
            </span>
          </div>
          {}
          {trimActive && (
            <button
              type="button"
              className="group/chip absolute bottom-1 left-1/2 -translate-x-1/2 z-20 px-1.5 py-0.5 rounded text-[10px] tabular-nums cursor-pointer hover:border-[var(--accent)] transition-colors duration-100 flex items-center gap-1"
              style={{
                color: "var(--text-primary)",
                background: "color-mix(in srgb, var(--bg-surface) 90%, transparent)",
                border: "1px solid var(--border)",
              }}
              onClick={() => setTrimDialogOpen(true)}
              title={`Trimmed region: ${trimStartPos.toFixed(3)}s → ${trimEndPos.toFixed(3)}s — click to set precisely; Shift+[ / Shift+] nudge by 10 ms`}
            >
              <span>{(trimEndPos - trimStartPos).toFixed(2)}s</span>
              <span
                className="opacity-0 group-hover/chip:opacity-100 transition-opacity duration-100"
                style={{ color: "var(--accent)" }}
                aria-hidden
              >
                ✎
              </span>
            </button>
          )}
          {}
          {zcSnap && (
            <span
              className="absolute bottom-1 right-1 z-20 px-1 rounded text-[10px] font-medium pointer-events-none"
              style={{
                color: "var(--accent)",
                background: "color-mix(in srgb, var(--bg-surface) 90%, transparent)",
              }}
              title="Trim handles snap to zero-crossings (Z to toggle)"
            >
              ZC
            </span>
          )}

          {}
          <div
            className="absolute top-0 bottom-0 z-30 w-[6px] cursor-ew-resize"
            style={{
              left: trimStartX - 3,
              background:
                hoveredHandle === "start" ? "var(--accent)" : "color-mix(in srgb, var(--accent) 70%, transparent)",
              borderRadius: "2px",
              boxShadow:
                hoveredHandle === "start"
                  ? "0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 8px color-mix(in srgb, var(--accent) 55%, transparent)"
                  : undefined,
            }}
            onPointerDown={onTrimPointerDown("start")}
            onPointerEnter={() => setHoveredHandle("start")}
            onPointerLeave={() => setHoveredHandle((h) => (h === "start" ? null : h))}
            role="slider"
            aria-label="Take trim start"
            aria-valuemin={0}
            aria-valuemax={bufferDur}
            aria-valuenow={trimStartPos}
            aria-valuetext={`${trimStartPos.toFixed(2)} seconds`}
            tabIndex={-1}
            title={`Trim start: ${trimStartPos.toFixed(2)}s — drag to bound; Shift+[ nudges in 10 ms steps (Alt reverses)${zcSnap ? "; snaps to zero-crossings" : "; Shift-drag for fine trim"}`}
          >
            {}
            <div
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-[2px]"
              aria-hidden
            >
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
            </div>
          </div>
          {}
          <div
            className="absolute top-0 bottom-0 z-30 w-[6px] cursor-ew-resize"
            style={{
              left: trimEndX - 3,
              background:
                hoveredHandle === "end" ? "var(--accent)" : "color-mix(in srgb, var(--accent) 70%, transparent)",
              borderRadius: "2px",
              boxShadow:
                hoveredHandle === "end"
                  ? "0 0 0 1px color-mix(in srgb, var(--accent) 45%, transparent), 0 0 8px color-mix(in srgb, var(--accent) 55%, transparent)"
                  : undefined,
            }}
            onPointerDown={onTrimPointerDown("end")}
            onPointerEnter={() => setHoveredHandle("end")}
            onPointerLeave={() => setHoveredHandle((h) => (h === "end" ? null : h))}
            role="slider"
            aria-label="Take trim end"
            aria-valuemin={0}
            aria-valuemax={bufferDur}
            aria-valuenow={trimEndPos}
            aria-valuetext={`${trimEndPos.toFixed(2)} seconds`}
            tabIndex={-1}
            title={`Trim end: ${trimEndPos.toFixed(2)}s — drag to bound; Shift+] nudges in 10 ms steps (Alt reverses)${zcSnap ? "; snaps to zero-crossings" : "; Shift-drag for fine trim"}`}
          >
            <div
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-[2px]"
              aria-hidden
            >
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
              <span className="block w-[2px] h-[2px] rounded-[0.5px]" style={{ background: "rgba(255,255,255,0.75)" }} />
            </div>
          </div>

          {}
          <div
            className="absolute left-0 top-0 bottom-0 w-2 cursor-ew-resize z-20 hover:w-3 transition-[width] duration-100"
            style={{
              background: "rgba(90,255,138,0.22)",
              borderRight: "1px solid var(--waveform-recorded)",
            }}
            onPointerDown={onHandlePointerDown}
            aria-label="Take timing offset drag handle"
            title="Drag to shift the take — [ and ] nudge by one snap unit"
          >
            {}
            <div
              className="absolute left-1/2 top-1/2 -translate-x-1/2 -translate-y-1/2 flex flex-col gap-[3px]"
              aria-hidden
            >
              <span className="block w-[3px] h-[3px] rounded-full" style={{ background: "var(--waveform-recorded)" }} />
              <span className="block w-[3px] h-[3px] rounded-full" style={{ background: "var(--waveform-recorded)" }} />
              <span className="block w-[3px] h-[3px] rounded-full" style={{ background: "var(--waveform-recorded)" }} />
            </div>
          </div>
        </div>
      ) : (
        <div className="absolute inset-2 border border-dashed border-[var(--border)] rounded-md flex items-center justify-center gap-2">
          <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
            <path
              d="M5 3v10l8-5z"
              stroke="var(--text-disabled)"
              strokeWidth="1.2"
              strokeLinejoin="round"
            />
          </svg>
          <span className="text-[13px] text-[var(--text-disabled)]">
            {selectedClip ? "No take recorded yet — press R" : "Select a clip to record"}
          </span>
        </div>
      )}

      <div className="sticky left-2 z-[15] h-full w-fit pointer-events-none flex items-center">
        <span
          className="text-[11px] text-[var(--text-secondary)] px-1 rounded"
          style={{ background: "color-mix(in srgb, var(--bg-surface) 82%, transparent)" }}
        >
          Your Take
        </span>
      </div>

      {}
      {menu && selectedClip && takeBuffer && (
        <>
          <div
            className="fixed inset-0 z-[70]"
            onClick={() => setMenu(null)}
            onContextMenu={(e) => {
              e.preventDefault()
              setMenu(null)
            }}
          />
          <div
            className="fixed z-[71] min-w-[220px] bg-[var(--bg-elevated)] border border-[var(--border)] rounded-md p-1"
            style={{
              left: Math.min(menu.x, window.innerWidth - 240),
              top: Math.min(menu.y, window.innerHeight - 320),
            }}
          >
            <div className="px-2 py-1 text-[11px] text-[var(--text-secondary)] uppercase tracking-[0.06em]">
              Speed
            </div>
            {SPEED_OPTIONS.map((v) => (
              <button
                key={v}
                className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  updateClip(selectedClip.id, { takeSpeed: v })
                  restartAudioIfPlaying()
                  setMenu(null)
                }}
              >
                <span>{v}×</span>
                {rate === v && <span style={{ color: "var(--accent)" }}>✓</span>}
              </button>
            ))}
            <div className="my-1 h-px bg-[var(--border)]" aria-hidden />
            {}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={zcSnap}
              className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title="While on, trim drags land on the nearest zero-amplitude sample — click-free edits"
              onClick={() => {
                setZcSnap(!zcSnap)
                setMenu(null)
              }}
            >
              <span className="flex items-center gap-2">
                <span
                  className="inline-flex w-[12px] h-[12px] items-center justify-center rounded-[2px] border"
                  style={{
                    borderColor: zcSnap ? "var(--accent)" : "var(--border)",
                    background: zcSnap ? "var(--accent)" : "transparent",
                  }}
                  aria-hidden
                >
                  {zcSnap && (
                    <svg width="8" height="8" viewBox="0 0 10 10" fill="none">
                      <path
                        d="M1.5 5.5l2.5 2.5L8.5 2"
                        stroke="white"
                        strokeWidth="1.6"
                        strokeLinecap="round"
                        strokeLinejoin="round"
                      />
                    </svg>
                  )}
                </span>
                Snap to Zero-Crossings
              </span>
              <kbd className="kbd shrink-0 scale-90">Z</kbd>
            </button>
            {}
            <button
              type="button"
              className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title="Type exact trim bounds in seconds"
              onClick={() => {
                setMenu(null)
                setTrimDialogOpen(true)
              }}
            >
              <span>Set Trim Precisely…</span>
              <kbd className="kbd shrink-0 scale-90">✎</kbd>
            </button>
            <button
              type="button"
              disabled={!trimActive}
              className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
              style={{ color: trimActive ? "var(--text-primary)" : "var(--text-disabled)" }}
              title={trimActive ? "Reset the trim handles to the full take (T)" : "Take is not trimmed"}
              onClick={() => {
                resetTakeTrim(selectedClip.id)
                restartAudioIfPlaying()
                setMenu(null)
              }}
            >
              <span>Reset Trim</span>
              <kbd
                className="kbd shrink-0 scale-90"
                style={trimActive ? undefined : { color: "var(--text-disabled)" }}
              >
                T
              </kbd>
            </button>
          </div>
        </>
      )}
    </div>
  )
}
