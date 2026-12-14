"use client"

import { useEffect, useLayoutEffect, useRef, useState } from "react"
import { useStore, ZOOM_STEPS } from "@/store/useStore"
import { media, seekTo } from "@/utils/playback"
import { formatTime } from "@/utils/formatTime"
import Toolbar from "./Toolbar"
import OriginalTrack from "./OriginalTrack"
import RecordedTrack from "./RecordedTrack"
import Timeline from "./Timeline"
import ClipStrip from "./ClipStrip"

export default function WaveformEditor() {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const playheadRef = useRef<HTMLDivElement>(null)
  const [editorWidth, setEditorWidth] = useState(0)
  const duration = useStore((s) => (s.vocalsBuffer ? s.vocalsBuffer.duration : 0))
  const zoom = useStore((s) => s.zoom)

  useLayoutEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const ro = new ResizeObserver(() => setEditorWidth(el.clientWidth))
    ro.observe(el)
    setEditorWidth(el.clientWidth)
    return () => ro.disconnect()
  }, [])

  const pxPerSec = duration > 0 && editorWidth > 0 ? (editorWidth / duration) * zoom : 0
  const trackWidth = Math.max(duration * pxPerSec, editorWidth)

  useEffect(() => {
    const sc = scrollRef.current
    if (sc) sc.scrollLeft = 0
  }, [duration])

  const [playheadTime, setPlayheadTime] = useState(0)
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const v = media.videoEl
      const ph = playheadRef.current
      const sc = scrollRef.current
      if (v && ph && pxPerSec > 0) {
        const x = v.currentTime * pxPerSec
        ph.style.transform = `translateX(${x}px)`

        if (Math.abs(v.currentTime - playheadTime) > 0.05) setPlayheadTime(v.currentTime)
        const s = useStore.getState()
        if (s.playing && sc) {
          const sl = sc.scrollLeft
          if (x < sl + 40 || x > sl + sc.clientWidth - 80) {
            sc.scrollLeft = Math.max(0, x - 80)
          }
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [pxPerSec, playheadTime])

  const onContentClick = (e: React.MouseEvent) => {
    if (pxPerSec <= 0) return
    const el = contentRef.current
    if (!el) return
    const rect = el.getBoundingClientRect()
    seekTo((e.clientX - rect.left) / pxPerSec)
  }

  useEffect(() => {
    const sc = scrollRef.current
    if (!sc || duration <= 0 || pxPerSec <= 0) return
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault()
        const s = useStore.getState()
        const idx = ZOOM_STEPS.indexOf(s.zoom as (typeof ZOOM_STEPS)[number])
        const nextIdx = e.deltaY < 0 ? idx + 1 : idx - 1
        if (nextIdx < 0 || nextIdx >= ZOOM_STEPS.length) return
        const newZoom = ZOOM_STEPS[nextIdx]
        const rect = sc.getBoundingClientRect()
        const cursorX = e.clientX - rect.left
        const timeAt = (sc.scrollLeft + cursorX) / pxPerSec
        s.setZoom(newZoom)
        const newPxPerSec = (editorWidth / duration) * newZoom

        requestAnimationFrame(() => {
          sc.scrollLeft = Math.max(0, timeAt * newPxPerSec - cursorX)
        })
      } else if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        e.preventDefault()
        sc.scrollLeft += e.deltaY
      }
    }
    sc.addEventListener("wheel", onWheel, { passive: false })
    return () => sc.removeEventListener("wheel", onWheel)
  }, [pxPerSec, duration, editorWidth])

  const fitSelection = () => {
    const sc = scrollRef.current
    if (!sc || duration <= 0 || editorWidth <= 0) return
    const s = useStore.getState()
    const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
    if (!clip) {
      s.setZoom(1)
      sc.scrollLeft = 0
      return
    }
    const clipDur = Math.max(clip.endTime - clip.startTime, 0.05)
    const maxZoom = duration / clipDur
    let fitIdx = 0
    for (let i = 0; i < ZOOM_STEPS.length; i++) {
      if (ZOOM_STEPS[i] <= maxZoom) fitIdx = i
    }
    const newZoom = ZOOM_STEPS[fitIdx]
    s.setZoom(newZoom)
    const newPxPerSec = (editorWidth / duration) * newZoom
    requestAnimationFrame(() => {
      const maxScroll = duration * newPxPerSec - editorWidth
      sc.scrollLeft = Math.max(0, Math.min(clip.startTime * newPxPerSec - 8, maxScroll))
    })
  }

  return (
    <div className="flex-1 min-h-0 flex flex-col bg-[var(--bg-base)] select-none">
      <Toolbar onFitSelection={fitSelection} />
      <div ref={scrollRef} className="flex-1 min-h-0 overflow-x-auto overflow-y-hidden scroll-thin">
        <div
          ref={contentRef}
          className="relative"
          style={{ width: trackWidth > 0 ? trackWidth : "100%" }}
          onClick={onContentClick}
        >
          <OriginalTrack pxPerSec={pxPerSec} />
          <RecordedTrack pxPerSec={pxPerSec} />
          <Timeline pxPerSec={pxPerSec} duration={duration} />
          <ClipStrip pxPerSec={pxPerSec} duration={duration} />
          {}
          <div
            ref={playheadRef}
            className="absolute top-0 bottom-0 left-0 z-20 pointer-events-none"
            style={{ opacity: 0.9 }}
            aria-hidden
          >
            <div className="h-full w-px" style={{ background: "var(--text-primary)" }} />
            <div className="playhead-cap" />
            {}
            <div
              className="absolute left-2 -top-0 px-1.5 py-0.5 rounded text-[10px] tabular-nums whitespace-nowrap"
              style={{
                color: "var(--text-primary)",
                background: "color-mix(in srgb, var(--bg-surface) 85%, transparent)",
                border: "1px solid var(--border)",
              }}
            >
              {formatTime(playheadTime)}
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
