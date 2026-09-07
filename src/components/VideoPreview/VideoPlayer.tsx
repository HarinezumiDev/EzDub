"use client"

import { useEffect, useRef } from "react"
import { useStore } from "@/store/useStore"
import { media, scheduleAudio, stopAudio, restartAudioIfPlaying } from "@/utils/playback"
import VideoControls from "./VideoControls"
import Teleprompter from "./Teleprompter"

export default function VideoPlayer() {
  const videoRef = useRef<HTMLVideoElement | null>(null)
  const videoUrl = useStore((s) => s.videoUrl)
  const playing = useStore((s) => s.playing)
  const setPlaying = useStore((s) => s.setPlaying)
  const loopEnabled = useStore((s) => s.loopEnabled)
  const monitorMode = useStore((s) => s.monitorMode)
  const selectedClip = useStore((s) =>
    s.selectedClipId ? s.project.clips.find((c) => c.id === s.selectedClipId) : undefined
  )
  const hasTake = useStore((s) => (s.selectedClipId ? !!s.takeBuffers[s.selectedClipId] : false))

  const takeKey =
    selectedClip && hasTake
      ? `${selectedClip.id}:${selectedClip.takeOffset}:${selectedClip.takeSpeed}:${selectedClip.takeNormalized}`
      : "none"

  const attachVideo = (el: HTMLVideoElement | null) => {
    videoRef.current = el
    media.videoEl = el
  }
  useEffect(() => {
    return () => {
      media.videoEl = null
    }
  }, [])

  useEffect(() => {
    const v = videoRef.current
    if (!v) return
    if (playing) {
      void v.play().catch(() => setPlaying(false))
      scheduleAudio(v.currentTime)
    } else {
      v.pause()
      stopAudio()
    }
  }, [playing, videoUrl, setPlaying])

  useEffect(() => {
    if (!playing) return
    const t = setTimeout(() => restartAudioIfPlaying(), 150)
    return () => clearTimeout(t)
  }, [takeKey, playing, monitorMode])

  useEffect(() => {
    if (!playing || !loopEnabled) return
    let raf = 0
    const tick = () => {
      const v = videoRef.current
      const s = useStore.getState()
      const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
      if (v && clip && clip.endTime > clip.startTime && v.currentTime >= clip.endTime - 0.03) {
        v.currentTime = clip.startTime
        scheduleAudio(clip.startTime)
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [playing, loopEnabled])

  return (
    <div className="flex-1 min-h-0 flex flex-col">
      {}
      <div className="relative flex-1 min-h-0 flex items-center justify-center bg-[#000000] overflow-hidden">
        <video
          ref={attachVideo}
          src={videoUrl ?? undefined}
          muted
          playsInline
          preload="auto"
          className="w-full h-full object-contain"
          onEnded={() => setPlaying(false)}
          onError={() => {
            if (videoUrl) {
              useStore
                .getState()
                .pushToast("error", "This video format is not supported by the browser. Use MP4 (H.264).")
            }
          }}
        />
        <Teleprompter />
      </div>
      <VideoControls videoRef={videoRef} />
    </div>
  )
}
