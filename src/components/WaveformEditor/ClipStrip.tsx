"use client"

import { useRef, useState } from "react"
import { useStore, type Clip } from "@/store/useStore"
import { seekTo } from "@/utils/playback"
import { formatTime } from "@/utils/formatTime"

export default function ClipStrip({ pxPerSec, duration }: { pxPerSec: number; duration: number }) {
  const clips = useStore((s) => s.project.clips)
  const characters = useStore((s) => s.project.characters)
  const selectedClipId = useStore((s) => s.selectedClipId)
  const selectClip = useStore((s) => s.selectClip)
  const createClip = useStore((s) => s.createClip)
  const updateClip = useStore((s) => s.updateClip)

  const stripRef = useRef<HTMLDivElement>(null)
  const [ghost, setGhost] = useState<{ x0: number; x1: number } | null>(null)

  const charColor = (id: string | null) =>
    characters.find((c) => c.id === id)?.color ?? "var(--text-disabled)"

  const xToTime = (clientX: number) => {
    const el = stripRef.current
    if (!el || pxPerSec <= 0) return 0
    const rect = el.getBoundingClientRect()
    return Math.max(0, Math.min((clientX - rect.left) / pxPerSec, duration))
  }

  const onStripPointerDown = (e: React.PointerEvent) => {
    if (e.button !== 0 || pxPerSec <= 0) return
    if (e.target !== stripRef.current) return
    e.stopPropagation()
    const el = stripRef.current
    if (!el) return
    el.setPointerCapture(e.pointerId)
    const anchorT = xToTime(e.clientX)

    const gapStart = Math.max(
      0,
      ...clips.filter((c) => c.endTime <= anchorT + 0.001).map((c) => c.endTime)
    )
    const gapEnd = Math.min(
      duration,
      ...clips.filter((c) => c.startTime >= anchorT - 0.001).map((c) => c.startTime)
    )
    setGhost({ x0: anchorT * pxPerSec, x1: anchorT * pxPerSec })
    const onMove = (ev: PointerEvent) => {
      const t = Math.max(gapStart, Math.min(xToTime(ev.clientX), gapEnd))
      setGhost((g) => (g ? { ...g, x1: t * pxPerSec } : g))
    }
    const onUp = (ev: PointerEvent) => {
      el.removeEventListener("pointermove", onMove)
      el.removeEventListener("pointerup", onUp)
      setGhost(null)
      const t = Math.max(gapStart, Math.min(xToTime(ev.clientX), gapEnd))
      const start = Math.min(anchorT, t)
      const end = Math.max(anchorT, t)
      if (end - start >= 0.05) {
        createClip(start, end)
        seekTo(start)
      }
    }
    el.addEventListener("pointermove", onMove)
    el.addEventListener("pointerup", onUp)
  }

  const startResize = (e: React.PointerEvent, clip: Clip, edge: "l" | "r") => {
    e.preventDefault()
    e.stopPropagation()
    selectClip(clip.id)
    const target = e.currentTarget as HTMLElement
    target.setPointerCapture(e.pointerId)
    const others = clips.filter((c) => c.id !== clip.id)
    const leftBound = Math.max(0, ...others.map((c) => (c.endTime <= clip.endTime - 0.05 ? c.endTime : 0)))
    const rightBound = Math.min(
      duration,
      ...others.map((c) => (c.startTime >= clip.startTime + 0.05 ? c.startTime : duration))
    )
    const onMove = (ev: PointerEvent) => {
      const t = xToTime(ev.clientX)
      if (edge === "l") {
        updateClip(clip.id, {
          startTime: Math.max(leftBound, Math.min(t, clip.endTime - 0.1)),
        })
      } else {
        updateClip(clip.id, {
          endTime: Math.max(Math.min(t, rightBound), clip.startTime + 0.1),
        })
      }
    }
    const onUp = () => {
      target.removeEventListener("pointermove", onMove)
      target.removeEventListener("pointerup", onUp)
    }
    target.addEventListener("pointermove", onMove)
    target.addEventListener("pointerup", onUp)
  }

  return (
    <div
      ref={stripRef}
      className="relative h-8 bg-[var(--bg-surface)] cursor-crosshair overflow-hidden border-y border-[var(--border)]"
      onPointerDown={onStripPointerDown}
      onClick={(e) => e.stopPropagation()}
      role="listbox"
      aria-label="Clip strip — drag to create clips"
    >
      {clips.map((clip) => {
        const isCurrent = clip.id === selectedClipId
        const width = Math.max((clip.endTime - clip.startTime) * pxPerSec, 2)

        const showLabel = width >= 48
        return (
          <div
            key={clip.id}
            role="option"
            aria-selected={isCurrent}
            className="absolute top-[2px] bottom-[2px] rounded-[3px] cursor-pointer transition-[filter] duration-100 hover:brightness-110 overflow-hidden"
            style={{
              left: clip.startTime * pxPerSec,
              width,
              background: charColor(clip.characterId),
              opacity: isCurrent ? 1 : 0.6,
              borderTop: isCurrent ? "2px solid #ffffff" : "2px solid transparent",
            }}
            title={`${clip.label} · ${formatTime(clip.startTime)} – ${formatTime(clip.endTime)}${
              clip.status !== "empty" ? " · take ready" : ""
            }`}
            onPointerDown={(e) => {
              e.stopPropagation()
              selectClip(clip.id)
              seekTo(clip.startTime)
            }}
          >
            <div
              className="absolute left-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-[rgba(0,0,0,0.35)] flex items-center justify-center group/handle"
              onPointerDown={(e) => startResize(e, clip, "l")}
              aria-label="Resize clip start"
            >
              <span className="w-0.5 h-3 bg-white/60 rounded-full opacity-0 group-hover/handle:opacity-100 transition-opacity" />
            </div>
            <div
              className="absolute right-0 top-0 bottom-0 w-2.5 cursor-ew-resize hover:bg-[rgba(0,0,0,0.35)] flex items-center justify-center group/handle"
              onPointerDown={(e) => startResize(e, clip, "r")}
              aria-label="Resize clip end"
            >
              <span className="w-0.5 h-3 bg-white/60 rounded-full opacity-0 group-hover/handle:opacity-100 transition-opacity" />
            </div>
            {}
            {showLabel && (
              <span
                className="absolute left-2 top-1/2 -translate-y-1/2 text-[10px] font-medium text-[rgba(0,0,0,0.85)] truncate pointer-events-none"
                style={{ maxWidth: width - 6 }}
                aria-hidden
              >
                {clip.label}
              </span>
            )}
            {}
            {clip.status !== "empty" && (
              <div
                className="absolute bottom-0 left-0 right-0 h-[2px]"
                style={{ background: clip.status === "retry" ? "var(--warn)" : "var(--ok)" }}
                aria-hidden
              />
            )}
          </div>
        )
      })}

      {}
      {ghost && (
        <div
          className="absolute top-[2px] bottom-[2px] rounded-[3px] pointer-events-none z-10"
          style={{
            left: Math.min(ghost.x0, ghost.x1),
            width: Math.abs(ghost.x1 - ghost.x0),
            background: "rgba(90,90,255,0.25)",
            border: "1px solid var(--accent)",
          }}
          aria-hidden
        />
      )}
    </div>
  )
}
