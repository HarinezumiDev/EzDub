"use client"

import { useEffect } from "react"
import { useStore } from "@/store/useStore"
import Topbar from "@/components/Topbar"
import CharacterList from "@/components/Sidebar/CharacterList"
import ClipList from "@/components/Sidebar/ClipList"
import VideoPlayer from "@/components/VideoPreview/VideoPlayer"
import WaveformEditor from "@/components/WaveformEditor/WaveformEditor"
import Toasts from "@/components/Toasts"
import ExportModal from "@/components/ExportModal"
import ImportOverlay from "@/components/ImportOverlay"
import KeyboardShortcuts from "@/components/KeyboardShortcuts"
import DropOverlay from "@/components/DropOverlay"
import RestorePrompt from "@/components/RestorePrompt"
import HelpOverlay from "@/components/HelpOverlay"
import DetectClipsModal from "@/components/DetectClipsModal"
import TranscribeModal from "@/components/TranscribeModal"
import PrerollOverlay from "@/components/PrerollOverlay"
import ProjectStats from "@/components/ProjectStats"
import TrimDialog from "@/components/TrimDialog"
import ScriptModal from "@/components/ScriptModal"
import SeparationQualityModal from "@/components/SeparationQualityModal"
import ProjectBrowser from "@/components/ProjectBrowser"
import { usePrerollEngine } from "@/hooks/usePrerollEngine"

export default function App() {
  const videoUrl = useStore((s) => s.videoUrl)
  const savedSession = useStore((s) => s.savedSession)
  const projectsList = useStore((s) => s.projectsList)
  const openProjectsBrowser = useStore((s) => s.openProjectsBrowser)

  usePrerollEngine()

  useEffect(() => {
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      if (!useStore.getState().dirty) return
      e.preventDefault()
      e.returnValue = ""
    }
    window.addEventListener("beforeunload", onBeforeUnload)
    return () => window.removeEventListener("beforeunload", onBeforeUnload)
  }, [])

  useEffect(() => {
    void useStore.getState().checkSavedSession()
    void useStore.getState().refreshProjectsList()
    useStore.getState().initSettings()
    void useStore.getState().resumeActiveSeparation()
  }, [])

  return (
    <div className="h-screen w-screen overflow-hidden flex flex-col bg-[var(--bg-base)] text-[var(--text-primary)]">
      <Topbar />
      <div className="flex flex-1 min-h-0">
        <aside className="w-[280px] shrink-0 flex flex-col min-h-0 bg-[var(--bg-surface)] border-r border-[var(--border)]">
          <CharacterList />
          <ClipList />
        </aside>
        <main className="flex-1 min-w-0 flex flex-col relative">
          {videoUrl ? (
            <>
              <section className="flex-1 min-h-0 flex flex-col" aria-label="Video preview">
                <VideoPlayer />
              </section>
              <section
                className="flex-1 min-h-0 flex flex-col border-t border-[var(--border)]"
                aria-label="Waveform editor"
              >
                <WaveformEditor />
              </section>
            </>
          ) : (

            <div className="flex-1 flex flex-col items-center justify-center gap-5 p-8 max-w-[560px] mx-auto w-full">
              {savedSession ? <RestorePrompt /> : null}
              <div className="w-full flex flex-col items-center gap-3 px-8 py-10 rounded-xl border-2 border-dashed border-[var(--accent)]/30 bg-[var(--bg-surface)] text-center">
                <div className="w-12 h-12 rounded-full bg-[var(--accent)]/10 flex items-center justify-center">
                  <svg width="20" height="20" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M7 2.5V11.5M2.5 7H11.5" stroke="var(--accent)" strokeWidth="1.5" strokeLinecap="round" />
                  </svg>
                </div>
                <div>
                  <p className="text-[15px] font-medium text-[var(--text-primary)]">Import a video to begin</p>
                  <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                    MP4, MKV, MOV or AVI — drag & drop anywhere or
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => document.querySelector<HTMLInputElement>('input[aria-label="Import video file"]')?.click()}
                  className="mt-1 h-9 px-5 rounded-md bg-[var(--accent)] text-white text-[13px] font-medium hover:bg-[var(--accent-dim)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
                >
                  Choose Video
                </button>
                <p className="text-[11px] text-[var(--text-disabled)]">or drop a file anywhere</p>
              </div>
              {projectsList && projectsList.length > 0 ? (
                <button
                  type="button"
                  onClick={openProjectsBrowser}
                  className="w-full flex items-center gap-3 px-4 py-3 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] hover:bg-[var(--bg-hover)] text-left transition-colors"
                  title="Browse saved projects (ezdub-projects/)"
                >
                  <span
                    className="flex items-center justify-center w-8 h-8 rounded-md shrink-0"
                    style={{ background: "var(--bg-elevated)", border: "1px solid var(--border)" }}
                  >
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                      <path
                        d="M1.5 3.5C1.5 2.67 2.17 2 3 2h2.6l1.2 1.5H11c.83 0 1.5.67 1.5 1.5v5.5c0 .83-.67 1.5-1.5 1.5H3c-.83 0-1.5-.67-1.5-1.5V3.5Z"
                        stroke="var(--text-secondary)"
                        strokeWidth="1.2"
                      />
                    </svg>
                  </span>
                  <span className="flex flex-col">
                    <span className="text-[13px] text-[var(--text-primary)]">
                      Open a saved project
                    </span>
                    <span className="text-[11px] text-[var(--text-secondary)]">
                      {projectsList.length} project{projectsList.length === 1 ? "" : "s"} on this machine
                    </span>
                  </span>
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden className="ml-auto text-[var(--text-disabled)]">
                    <path d="M4 2 L8 6 L4 10" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                </button>
              ) : null}
            </div>
          )}
          <PrerollOverlay />
          <ImportOverlay />
        </main>
      </div>
      <DropOverlay />
      <Toasts />
      <ExportModal />
      <DetectClipsModal />
      <TranscribeModal />
      <HelpOverlay />
      <ProjectStats />
      <TrimDialog />
      <ScriptModal />
      <SeparationQualityModal />
      <ProjectBrowser />
      <KeyboardShortcuts />
    </div>
  )
}
