"use client"

import { useEffect } from "react"
import { useStore } from "@/store/useStore"
import { media, stopAudio } from "@/utils/playback"

export function usePrerollEngine() {
  useEffect(() => {
    let raf = 0
    const tick = () => {
      const s = useStore.getState()
      const v = media.videoEl
      if (s.prerollActive && v && s.prerollClipId) {
        const clip = s.project.clips.find((c) => c.id === s.prerollClipId)
        if (clip) {
          const t = v.currentTime
          const remaining = clip.startTime - t
          if (remaining <= 0.02) {

            void s.beginTakeCapture()
          } else if (remaining <= 0.5) {

            if (s.countdown !== 0) s.setCountdown(0)
          } else {

            const cap = Math.ceil(s.prerollSeconds)
            const n = Math.max(1, Math.min(cap, Math.ceil(remaining - 0.0001)))
            if (s.countdown !== n) s.setCountdown(n)
          }
        } else {

          s.cancelPreroll()
        }
      } else if (s.recording && s.recordingClipId && v) {

        const clip = s.project.clips.find((c) => c.id === s.recordingClipId)
        if (clip && clip.endTime > clip.startTime && v.currentTime >= clip.endTime - 0.02) {
          s.stopRecording()
        }
      }
      raf = requestAnimationFrame(tick)
    }
    raf = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf)
  }, [])
}

void stopAudio
