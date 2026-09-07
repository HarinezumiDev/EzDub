"use client"

import { useEffect, useRef } from "react"
import WaveSurfer from "wavesurfer.js"
import { useStore } from "@/store/useStore"
import { cssVar } from "@/utils/css"

export default function OriginalTrack({ pxPerSec }: { pxPerSec: number }) {
  const vocalsBuffer = useStore((s) => s.vocalsBuffer)
  const containerRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = containerRef.current
    if (!el || !vocalsBuffer || pxPerSec <= 0) return
    const ws = WaveSurfer.create({
      container: el,
      height: 80,
      waveColor: cssVar("--waveform-original") || "#4a9eff",
      barWidth: 2,
      barGap: 1,
      barRadius: 2,
      cursorWidth: 0,
      interact: false,
      peaks: [vocalsBuffer.getChannelData(0)],
      duration: vocalsBuffer.duration,
    })
    return () => {
      ws.destroy()
    }
  }, [vocalsBuffer, pxPerSec])

  return (
    <div className="relative h-20 border-b border-[var(--border)] bg-[var(--waveform-bg)]">
      <div ref={containerRef} className="absolute inset-0" />
      <div className="sticky left-2 z-[15] h-full w-fit pointer-events-none flex items-center">
        <span
          className="text-[11px] text-[var(--text-secondary)] px-1 rounded"
          style={{ background: "color-mix(in srgb, var(--bg-surface) 82%, transparent)" }}
        >
          Original Voice
        </span>
      </div>
    </div>
  )
}
