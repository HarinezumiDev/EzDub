"use client"

import { useEffect, useState } from "react"
import { useStore, type Clip } from "@/store/useStore"
import { media } from "@/utils/playback"

export function Teleprompter() {
  const playing = useStore((s) => s.playing)
  const clips = useStore((s) => s.project.clips)
  const selectedClipId = useStore((s) => s.selectedClipId)
  const recording = useStore((s) => s.recording)
  const prerollActive = useStore((s) => s.prerollActive)
  const setScriptDialogOpen = useStore((s) => s.setScriptDialogOpen)

  const selectedClip = clips.find((c) => c.id === selectedClipId)

  const [playingClipId, setPlayingClipId] = useState<string | null>(null)

  useEffect(() => {
    let raf = 0
    const tick = () => {
      const s = useStore.getState()
      if (s.playing) {
        const v = media.videoEl
        if (v) {
          const t = v.currentTime
          const active = s.project.clips.find((c) => t >= c.startTime && t < c.endTime)
          setPlayingClipId((prev) => (prev === (active?.id ?? null) ? prev : active?.id ?? null))
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])

  if (prerollActive) return null

  const activeClip: Clip | undefined = playing
    ? clips.find((c) => c.id === playingClipId)
    : selectedClip
  if (!activeClip) return null

  if (playing && !activeClip.script) return null

  if (!activeClip.script) {
    if (recording) return null
    return (
      <div className="absolute bottom-3 left-1/2 -translate-x-1/2 pointer-events-none">
        <span
          className="inline-block px-3 py-1.5 rounded-full text-[12px] text-[var(--text-secondary)]"
          style={{ background: "rgba(15,15,16,0.72)", border: "1px solid var(--border)" }}
        >
          No script yet — press <kbd className="kbd scale-90">E</kbd> to add the line to voice
        </span>
      </div>
    )
  }

  return (
    <div className="absolute bottom-3 left-1/2 -translate-x-1/2 w-[85%] max-w-[560px]">
      <div
        className="relative rounded-lg px-4 py-2.5"
        style={{
          background: recording ? "rgba(10,10,12,0.85)" : "rgba(0,0,0,0.66)",
          border: `1px solid ${recording ? "var(--accent)" : "rgba(255,255,255,0.12)"}`,
          boxShadow: recording ? "0 0 0 4px rgba(90,90,255,0.15)" : "none",
        }}
      >
        <p className="max-h-[34vh] overflow-y-auto scroll-thin text-center text-[17px] leading-[1.4] text-[var(--text-primary)] whitespace-pre-wrap">
          {activeClip.script}
        </p>
        {}
        <button
          type="button"
          aria-label="Edit script"
          title="Edit this clip's script (E)"
          className="absolute -top-2.5 -right-2.5 h-6 px-2 rounded-full text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          style={{ background: "var(--bg-elevated)", border: "1px solid var(--border)" }}
          onClick={() => setScriptDialogOpen(true)}
        >
          ✎ Edit
        </button>
      </div>
      <p className="mt-1 text-center text-[10px] text-[var(--text-disabled)] select-none">
        {activeClip.label} · teleprompter (not exported)
      </p>
    </div>
  )
}

export default Teleprompter
