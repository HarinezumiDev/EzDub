"use client"

import { useEffect, useRef, useState } from "react"
import { useStore } from "@/store/useStore"

const VIDEO_EXT = /\.(mp4|mkv|mov|avi)$/i

export default function DropOverlay() {
  const requestImport = useStore((s) => s.requestImport)
  const importing = useStore((s) => s.importing)
  const exporting = useStore((s) => s.exporting)
  const [dragging, setDragging] = useState(false)
  const depth = useRef(0)

  useEffect(() => {
    const hasFiles = (e: DragEvent) =>
      Array.from(e.dataTransfer?.types ?? []).includes("Files")

    const onDragEnter = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current++
      setDragging(true)
    }
    const onDragOver = (e: DragEvent) => {
      if (hasFiles(e)) e.preventDefault()
    }
    const onDragLeave = (e: DragEvent) => {
      if (!hasFiles(e)) return
      depth.current = Math.max(0, depth.current - 1)
      if (depth.current === 0) setDragging(false)
    }
    const onDrop = (e: DragEvent) => {
      if (!hasFiles(e)) return
      e.preventDefault()
      depth.current = 0
      setDragging(false)
      if (importing || exporting) {
        useStore.getState().pushToast("info", exporting ? "Export in progress — wait to import." : "Import already in progress.")
        return
      }
      const file = e.dataTransfer?.files?.[0]
      if (!file) return
      const supported = VIDEO_EXT.test(file.name) || file.type.startsWith("video/")
      if (!supported) {
        useStore
          .getState()
          .pushToast("error", "Unsupported file type. Use MP4, MKV, MOV or AVI.")
        return
      }
      const state = useStore.getState()
      if (state.importing) {
        useStore.getState().pushToast("info", "Import already in progress.")
        return
      }
      void requestImport(file)
    }

    window.addEventListener("dragenter", onDragEnter)
    window.addEventListener("dragover", onDragOver)
    window.addEventListener("dragleave", onDragLeave)
    window.addEventListener("drop", onDrop)
    return () => {
      window.removeEventListener("dragenter", onDragEnter)
      window.removeEventListener("dragover", onDragOver)
      window.removeEventListener("dragleave", onDragLeave)
      window.removeEventListener("drop", onDrop)
    }
  }, [requestImport])

  if (!dragging) return null

  return (
    <div className="fixed inset-0 z-[80] pointer-events-none flex items-center justify-center fade-in" aria-hidden>
      <div
        className="absolute inset-4 rounded-lg border-2 border-dashed"
        style={{ borderColor: "var(--accent)", background: "rgba(15,15,16,0.7)" }}
      />
      <p className="relative text-[15px] text-[var(--text-primary)]">Drop video to import</p>
    </div>
  )
}
