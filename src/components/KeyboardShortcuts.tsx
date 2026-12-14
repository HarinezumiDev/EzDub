"use client"

import { useEffect, useRef } from "react"
import { useStore } from "@/store/useStore"
import { media, restartAudioIfPlaying, seekTo } from "@/utils/playback"

export default function KeyboardShortcuts() {
  const openInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const typing =
        !!target &&
        (target.tagName === "INPUT" || target.tagName === "TEXTAREA" || target.isContentEditable)

      const s = useStore.getState()

      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault()
        s.saveProject()
        return
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "o") {
        e.preventDefault()
        openInputRef.current?.click()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "a") {
        if (!typing && s.project.clips.length > 0) {
          e.preventDefault()
          s.selectAllClips()
          return
        }
        return
      }

      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === "z") {
        e.preventDefault()
        if (e.shiftKey) {
          s.redo()
        } else {
          s.undo()
        }
        restartAudioIfPlaying()
        return
      }
      if ((e.ctrlKey || e.metaKey) && !e.shiftKey && !e.altKey && e.key.toLowerCase() === "y") {
        e.preventDefault()
        s.redo()
        restartAudioIfPlaying()
        return
      }

      if (
        !typing &&
        !e.ctrlKey &&
        !e.metaKey &&
        e.shiftKey &&
        (e.code === "BracketLeft" || e.code === "BracketRight")
      ) {
        e.preventDefault()
        s.nudgeTrim(e.code === "BracketLeft" ? "start" : "end", e.altKey ? -1 : 1)
        restartAudioIfPlaying()
        return
      }
      if (typing || e.ctrlKey || e.metaKey || e.altKey) return

      if (e.key === "Delete" || e.key === "Backspace") {
        if (s.selectedClipIds.length > 0) {
          e.preventDefault()
          s.deleteSelectedClips()
        }
        return
      }

      switch (e.key) {
        case " ":
          e.preventDefault()
          if (s.videoUrl) s.setPlaying(!s.playing)
          break
        case "r":
        case "R":
          if (!s.selectedClipId) break
          if (s.recording || s.prerollActive) s.stopRecording()
          else void s.startRecording()
          break

        case "a":
        case "A":
          if (s.videoUrl) s.setMonitorMode(s.monitorMode === "dub" ? "original" : "dub")
          break

        case "p":
        case "P": {
          const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
          if (clip && s.takeBuffers[clip.id]) s.soloTake(clip.id)
          else if (s.solo) s.stopSolo()
          break
        }

        case "s":
        case "S": {
          const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
          const v = media.videoEl
          if (clip && v) s.splitClip(clip.id, v.currentTime)
          break
        }

        case "m":
        case "M":
          if (s.selectedClipId) s.mergeClipWithNext(s.selectedClipId)
          break

        case "k":
        case "K":
          if (s.videoUrl) s.createClipAtPlayhead()
          break

        case "e":
        case "E":
          if (s.selectedClipId) s.setScriptDialogOpen(true)
          break

        case "c":
        case "C":
          if (s.selectedClipId) s.clearTake(s.selectedClipId)
          break

        case "t":
        case "T":
          if (s.selectedClipId) s.resetTakeTrim(s.selectedClipId)
          break

        case "z":
        case "Z":
          s.setZcSnap(!s.zcSnap)
          break

        case "n":
        case "N":
          s.jumpToNextTakeNeeded()
          break

        case "f":
        case "F":
          s.toggleRetryFlag()
          break
        case "ArrowLeft":
          e.preventDefault()
          stepClip(-1)
          break
        case "ArrowRight":
          e.preventDefault()
          stepClip(1)
          break
        case "[":
          s.nudgeTake(-1)
          restartAudioIfPlaying()
          break
        case "]":
          s.nudgeTake(1)
          restartAudioIfPlaying()
          break

        case "?":
          s.setHelpOpen(!s.helpOpen)
          break
        case "Escape":
          if (s.prerollActive) s.cancelPreroll()
          else if (s.solo) s.stopSolo()
          else if (s.helpOpen) s.setHelpOpen(false)
          else if (s.transcribeOpen && !s.transcribeBusy) s.setTranscribeOpen(false)
          else if (s.detectOpen) s.setDetectOpen(false)
          else if (s.statsOpen) s.setStatsOpen(false)
          else if (s.scriptDialogOpen) s.setScriptDialogOpen(false)
          else if (s.trimDialogOpen) s.setTrimDialogOpen(false)
          else if (!s.exportModalOpen) s.selectClip(null)
          break
      }
    }

    const stepClip = (dir: -1 | 1) => {
      const s = useStore.getState()
      const sorted = [...s.project.clips].sort((a, b) => a.startTime - b.startTime)
      if (sorted.length === 0) return
      const idx = sorted.findIndex((c) => c.id === s.selectedClipId)
      let next: number
      if (idx === -1) next = dir > 0 ? 0 : sorted.length - 1
      else next = Math.min(sorted.length - 1, Math.max(0, idx + dir))
      const clip = sorted[next]
      s.selectClip(clip.id)

      seekTo(clip.startTime)
    }

    window.addEventListener("keydown", onKey)
    return () => window.removeEventListener("keydown", onKey)
  }, [])

  return (
    <input
      ref={openInputRef}
      type="file"
      accept=".json,application/json"
      className="hidden"
      aria-label="Open project file"
      onChange={(e) => {
        const file = e.target.files?.[0]
        if (file) void useStore.getState().openProjectFile(file)
        e.target.value = ""
      }}
    />
  )
}
