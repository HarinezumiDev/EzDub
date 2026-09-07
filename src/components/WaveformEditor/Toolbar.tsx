"use client"

import { useEffect, useRef, useState } from "react"
import { PREROLL_OPTIONS, useStore, ZOOM_STEPS, type SnapValue } from "@/store/useStore"
import { media, restartAudioIfPlaying } from "@/utils/playback"

const SNAP_OPTIONS: { value: SnapValue; label: string }[] = [
  { value: "off", label: "Off" },
  { value: 0.25, label: "¼s" },
  { value: 0.5, label: "½s" },
  { value: 1, label: "1s" },
]

function fmtSeconds(n: number): string {
  return `${n}s`
}

export default function Toolbar({ onFitSelection }: { onFitSelection: () => void }) {
  const zoom = useStore((s) => s.zoom)
  const setZoom = useStore((s) => s.setZoom)
  const snap = useStore((s) => s.snap)
  const setSnap = useStore((s) => s.setSnap)
  const zcSnap = useStore((s) => s.zcSnap)
  const setZcSnap = useStore((s) => s.setZcSnap)
  const recording = useStore((s) => s.recording)
  const prerollActive = useStore((s) => s.prerollActive)
  const inputLevel = useStore((s) => s.inputLevel)
  const startRecording = useStore((s) => s.startRecording)
  const stopRecording = useStore((s) => s.stopRecording)
  const updateClip = useStore((s) => s.updateClip)
  const canUndo = useStore((s) => s.past.length > 0)
  const canRedo = useStore((s) => s.future.length > 0)
  const undo = useStore((s) => s.undo)
  const redo = useStore((s) => s.redo)
  const openDetect = useStore((s) => s.openDetect)
  const hasMedia = useStore((s) => s.vocalsBuffer !== null)
  const selectedClip = useStore((s) =>
    s.selectedClipId ? s.project.clips.find((c) => c.id === s.selectedClipId) : undefined
  )
  const hasTake = useStore((s) => (s.selectedClipId ? !!s.takeBuffers[s.selectedClipId] : false))
  const solo = useStore((s) => s.solo)
  const soloTake = useStore((s) => s.soloTake)
  const stopSolo = useStore((s) => s.stopSolo)
  const splitClip = useStore((s) => s.splitClip)

  const [snapOpen, setSnapOpen] = useState(false)
  const snapRef = useRef<HTMLDivElement>(null)

  const [prerollOpen, setPrerollOpen] = useState(false)
  const prerollRef = useRef<HTMLDivElement>(null)
  const prerollSeconds = useStore((s) => s.prerollSeconds)
  const setPrerollSeconds = useStore((s) => s.setPrerollSeconds)

  useEffect(() => {
    if (!snapOpen && !prerollOpen) return
    const close = (e: MouseEvent) => {
      if (snapOpen && snapRef.current && !snapRef.current.contains(e.target as Node)) setSnapOpen(false)
      if (prerollOpen && prerollRef.current && !prerollRef.current.contains(e.target as Node)) {
        setPrerollOpen(false)
      }
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setSnapOpen(false)
        setPrerollOpen(false)
      }
    }
    window.addEventListener("mousedown", close)
    window.addEventListener("keydown", onKey)
    return () => {
      window.removeEventListener("mousedown", close)
      window.removeEventListener("keydown", onKey)
    }
  }, [snapOpen, prerollOpen])

  const zoomIndex = ZOOM_STEPS.indexOf(zoom as (typeof ZOOM_STEPS)[number])
  const snapLabel = snap === "off" ? "Off" : snap === 0.25 ? "¼s" : snap === 0.5 ? "½s" : "1s"
  const normalized = !!selectedClip?.takeNormalized && hasTake

  const smallBtn =
    "h-8 flex items-center justify-center rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] shrink-0"

  return (
    <div className="h-9 shrink-0 flex items-center gap-2 px-3 bg-[var(--bg-surface)] border-b border-[var(--border)] overflow-x-auto whitespace-nowrap scrollbar-thin">
      {}
      <div className="flex items-center gap-1">
        <button
          className={smallBtn + " px-2"}
          disabled={!canUndo}
          style={!canUndo ? { color: "var(--text-disabled)" } : undefined}
          onClick={() => {
            undo()
            restartAudioIfPlaying()
          }}
          aria-label="Undo"
          title="Undo the last edit (Ctrl/Cmd+Z)"
        >
          Undo
        </button>
        <button
          className={smallBtn + " px-2"}
          disabled={!canRedo}
          style={!canRedo ? { color: "var(--text-disabled)" } : undefined}
          onClick={() => {
            redo()
            restartAudioIfPlaying()
          }}
          aria-label="Redo"
          title="Redo (Ctrl/Cmd+Shift+Z or Ctrl/Cmd+Y)"
        >
          Redo
        </button>
      </div>

      <div className="w-px h-4 bg-[var(--border)]" aria-hidden />

      {}
      <div className="flex items-center gap-2">
        <button
          className={smallBtn + " w-7"}
          disabled={zoomIndex <= 0}
          style={zoomIndex <= 0 ? { color: "var(--text-disabled)" } : undefined}
          onClick={() => setZoom(ZOOM_STEPS[Math.max(0, zoomIndex - 1)])}
          aria-label="Zoom out"
          title="Zoom out — also Ctrl/Cmd + wheel on the timeline"
        >
          −
        </button>
        <span
          className="w-8 text-center text-[13px] text-[var(--text-secondary)] tabular-nums"
          title="Timeline zoom level"
        >
          {zoom}×
        </span>
        <button
          className={smallBtn + " w-7"}
          disabled={zoomIndex >= ZOOM_STEPS.length - 1}
          style={zoomIndex >= ZOOM_STEPS.length - 1 ? { color: "var(--text-disabled)" } : undefined}
          onClick={() => setZoom(ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, zoomIndex + 1)])}
          aria-label="Zoom in"
          title="Zoom in — also Ctrl/Cmd + wheel on the timeline"
        >
          +
        </button>
        {}
        <button
          className={smallBtn + " px-2"}
          disabled={!hasMedia}
          style={!hasMedia ? { color: "var(--text-disabled)" } : undefined}
          onClick={onFitSelection}
          title="Fit the selected clip in view — or the whole video when nothing is selected"
        >
          Fit
        </button>
      </div>

      <div className="w-px h-4 bg-[var(--border)]" aria-hidden />

      {}
      <div className="relative" ref={snapRef}>
        <button
          className="h-7 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
          onClick={() => setSnapOpen((o) => !o)}
          aria-haspopup="menu"
          aria-expanded={snapOpen}
          title="Snapping for clip edges and take nudging ([ and ] move by one snap unit). Zero-crossings apply to trim handles (Z)"
        >
          Snap {snapLabel} ▾
          {zcSnap && (
            <span
              className="ml-0.5 px-1 rounded text-[10px] font-medium leading-[14px]"
              style={{
                color: "var(--accent)",
                background: "color-mix(in srgb, var(--accent) 16%, transparent)",
              }}
              aria-label="Zero-crossing snap on"
            >
              ZC
            </span>
          )}
        </button>
        {snapOpen && (
          <div
            className="absolute top-full mt-1 left-0 z-[60] min-w-[220px] bg-[var(--bg-elevated)] border border-[var(--border)] rounded-md p-1"
            role="menu"
            aria-label="Snapping"
          >
            <div className="px-2 py-1 text-[11px] text-[var(--text-secondary)] uppercase tracking-[0.06em]">
              Time grid
            </div>
            {SNAP_OPTIONS.map((opt) => (
              <button
                key={String(opt.value)}
                role="menuitemradio"
                aria-checked={snap === opt.value}
                className="w-full flex items-center justify-between px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  setSnap(opt.value)
                  setSnapOpen(false)
                }}
              >
                <span>{opt.label}</span>
                {snap === opt.value && <span style={{ color: "var(--accent)" }}>✓</span>}
              </button>
            ))}
            <div className="my-1 h-px bg-[var(--border)]" aria-hidden />
            {}
            <button
              type="button"
              role="menuitemcheckbox"
              aria-checked={zcSnap}
              className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              title="Trim handles and trim nudging land on the nearest zero-amplitude sample — click-free edits"
              onClick={() => setZcSnap(!zcSnap)}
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
                Zero-crossings (trim)
              </span>
              <kbd className="kbd shrink-0 scale-90">Z</kbd>
            </button>
          </div>
        )}
      </div>

      <div className="w-px h-4 bg-[var(--border)]" aria-hidden />

      {}
      <button
        className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        disabled={!hasTake || !selectedClip}
        style={!hasTake || !selectedClip ? { color: "var(--text-disabled)" } : undefined}
        title={
          hasTake && selectedClip
            ? "Normalize the selected take to −1 dBFS (non-destructive)"
            : "Select a clip with a recorded take"
        }
        onClick={() => {
          if (selectedClip) {
            updateClip(selectedClip.id, { takeNormalized: !selectedClip.takeNormalized })
            restartAudioIfPlaying()
          }
        }}
      >
        {normalized ? "Normalized ✓" : "Normalize"}
      </button>

      {}
      <button
        className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        disabled={!hasMedia}
        style={!hasMedia ? { color: "var(--text-disabled)" } : undefined}
        title="Scan the vocals track for speech and create clips from every line"
        onClick={() => openDetect()}
      >
        Detect Clips
      </button>

      {}
      <button
        className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
        disabled={!hasMedia || !selectedClip}
        style={!hasMedia || !selectedClip ? { color: "var(--text-disabled)" } : undefined}
        title="Split the selected clip at the video playhead (S)"
        onClick={() => {
          const v = media.videoEl
          if (selectedClip && v) splitClip(selectedClip.id, v.currentTime)
        }}
      >
        Split
      </button>

      {}
      {hasTake && selectedClip ? (
        <button
          className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          style={solo?.clipId === selectedClip.id ? { color: "var(--accent)" } : undefined}
          title={
            solo?.clipId === selectedClip.id
              ? "Stop the solo preview (P / Esc)"
              : "Play only this take — no video, no music (P)"
          }
          onClick={() =>
            solo?.clipId === selectedClip.id ? stopSolo() : soloTake(selectedClip.id)
          }
        >
          {solo?.clipId === selectedClip.id ? "⏹ Solo" : "▶ Solo"}
        </button>
      ) : null}

      {}
      {hasMedia && (
        <div className="relative" ref={prerollRef}>
          <button
            className="h-7 px-2 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] flex items-center gap-1"
            onClick={() => setPrerollOpen((o) => !o)}
            aria-haspopup="menu"
            aria-expanded={prerollOpen}
            title="Pre-roll length — how long the video plays before take capture starts"
          >
            Pre-roll {fmtSeconds(prerollSeconds)} ▾
          </button>
          {prerollOpen && (
            <div
              className="absolute top-full mt-1 right-0 z-[60] min-w-[90px] bg-[var(--bg-elevated)] border border-[var(--border)] rounded-md p-1"
              role="menu"
              aria-label="Pre-roll length"
            >
              {PREROLL_OPTIONS.map((opt) => (
                <button
                  key={opt}
                  role="menuitemradio"
                  aria-checked={prerollSeconds === opt}
                  className="w-full flex items-center justify-between px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  onClick={() => {
                    setPrerollSeconds(opt)
                    setPrerollOpen(false)
                  }}
                >
                  <span>{fmtSeconds(opt)}</span>
                  {prerollSeconds === opt && <span style={{ color: "var(--accent)" }}>✓</span>}
                </button>
              ))}
            </div>
          )}
        </div>
      )}

      {}
      <div className="ml-auto relative h-full flex items-center">
        <button
          disabled={!recording && !prerollActive && !selectedClip}
          onClick={() => (recording || prerollActive ? stopRecording() : void startRecording())}
          title={
            recording
              ? "Stop recording (R)"
              : prerollActive
                ? "Cancel the pre-roll countdown (R)"
                : selectedClip
                  ? `Record a take for the selected clip (R) — pre-rolls ${fmtSeconds(prerollSeconds)}`
                  : "Select a clip to record"
          }
          className={
            recording || prerollActive
              ? "h-7 px-3 rounded-md bg-[var(--accent)] text-white text-[13px] font-medium recording-pulse"
              : "h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
          }
          style={!recording && !prerollActive && !selectedClip ? { color: "var(--text-disabled)" } : undefined}
        >
          {recording ? "⏹ Stop" : prerollActive ? "✕ Cancel" : "⏺ Record"}
        </button>
        {(recording || prerollActive) && (
          <div
            className="absolute bottom-0 left-0 right-0 h-[4px] rounded overflow-hidden bg-[var(--bg-hover)]"
            aria-label="Input level"
          >
            <div
              className="h-full"
              style={{
                width: `${Math.round(Math.min(1, inputLevel) * 100)}%`,
                background: prerollActive ? "var(--accent)" : "var(--ok)",
              }}
            />
          </div>
        )}
      </div>
    </div>
  )
}
