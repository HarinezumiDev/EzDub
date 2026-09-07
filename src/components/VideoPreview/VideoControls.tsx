"use client"

import { useEffect, useState } from "react"
import { useStore } from "@/store/useStore"
import { seekTo } from "@/utils/playback"
import { formatTime } from "@/utils/formatTime"

export default function VideoControls({
  videoRef,
}: {
  videoRef: React.RefObject<HTMLVideoElement | null>
}) {
  const playing = useStore((s) => s.playing)
  const setPlaying = useStore((s) => s.setPlaying)
  const loopEnabled = useStore((s) => s.loopEnabled)
  const toggleLoop = useStore((s) => s.toggleLoop)
  const monitorMode = useStore((s) => s.monitorMode)
  const setMonitorMode = useStore((s) => s.setMonitorMode)
  const hasVideo = useStore((s) => !!s.videoUrl)
  const [time, setTime] = useState(0)
  const [dur, setDur] = useState(0)

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    const update = () => {
      setTime(v.currentTime)
      setDur(Number.isFinite(v.duration) ? v.duration : 0)
    }
    v.addEventListener("timeupdate", update)
    v.addEventListener("loadedmetadata", update)
    v.addEventListener("seeked", update)
    update()
    return () => {
      v.removeEventListener("timeupdate", update)
      v.removeEventListener("loadedmetadata", update)
      v.removeEventListener("seeked", update)
    }
  }, [videoRef])

  const skip = (delta: number) => {
    const v = videoRef.current
    if (!v) return
    seekTo(v.currentTime + delta)
  }

  const btn =
    "h-9 w-9 flex items-center justify-center gap-1 rounded-md text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:text-[var(--text-disabled)] disabled:hover:bg-transparent"

  const segBtn = (mode: "original" | "dub") => {
    const active = monitorMode === mode
    return (
      <button
        key={mode}
        type="button"
        className={`h-full px-2.5 text-[12px] ${active ? "" : "text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"}`}
        style={active ? { color: "var(--accent)", background: "var(--bg-elevated)" } : undefined}
        disabled={!hasVideo}
        aria-pressed={active}
        onClick={() => setMonitorMode(mode)}
        title={mode === "original" ? "A — monitor the original mix" : "A — monitor the dub preview (music + takes)"}
      >
        {mode === "original" ? "Original" : "Dub"}
      </button>
    )
  }

  return (
    <div className="h-12 shrink-0 flex items-center justify-center gap-3 px-4 bg-[var(--bg-surface)] border-t border-[var(--border)]">
      <button
        className={btn}
        disabled={!hasVideo}
        onClick={() => skip(-5)}
        aria-label="Back 5 seconds"
        title="Back 5 seconds"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M8 3 3 8l5 5M13 3 8 8l5 5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-[11px] text-[var(--text-secondary)]">-5s</span>
      </button>

      <button
        className="h-9 w-12 flex items-center justify-center rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:text-[var(--text-disabled)]"
        disabled={!hasVideo}
        onClick={() => setPlaying(!playing)}
        aria-label={playing ? "Pause" : "Play"}
        title={playing ? "Pause (Space)" : "Play (Space)"}
      >
        {playing ? (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
            <rect x="3.5" y="2.5" width="3" height="11" rx="1" />
            <rect x="9.5" y="2.5" width="3" height="11" rx="1" />
          </svg>
        ) : (
          <svg width="14" height="14" viewBox="0 0 16 16" fill="currentColor" aria-hidden>
            <path d="M4.5 2.5v11l9-5.5z" />
          </svg>
        )}
      </button>

      <button
        className={btn}
        disabled={!hasVideo}
        onClick={() => skip(5)}
        aria-label="Forward 5 seconds"
        title="Forward 5 seconds"
      >
        <svg width="14" height="14" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M8 3l5 5-5 5M3 3l5 5-5 5"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
        <span className="text-[11px] text-[var(--text-secondary)]">+5s</span>
      </button>

      <span className="w-24 text-center text-[13px] text-[var(--text-secondary)] tabular-nums">
        {formatTime(time)} / {formatTime(dur)}
      </span>

      {}
      <div
        className="flex items-center h-9 rounded-md border border-[var(--border)] overflow-hidden"
        role="group"
        aria-label="Monitor source"
      >
        {segBtn("original")}
        <div className="w-px h-full bg-[var(--border)]" aria-hidden />
        {segBtn("dub")}
      </div>

      <button
        className="h-9 w-9 flex items-center justify-center rounded-md hover:bg-[var(--bg-hover)] disabled:text-[var(--text-disabled)] disabled:hover:bg-transparent"
        style={loopEnabled && hasVideo ? { color: "var(--accent)" } : undefined}
        disabled={!hasVideo}
        onClick={toggleLoop}
        aria-label="Loop selected clip"
        aria-pressed={loopEnabled}
        title="Loop the selected clip"
      >
        <svg width="15" height="15" viewBox="0 0 16 16" fill="none" aria-hidden>
          <path
            d="M13 8a5 5 0 1 1-1.6-3.67"
            stroke="currentColor"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <path d="M13 2.6V5.2h-2.6" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </div>
  )
}
