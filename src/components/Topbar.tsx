"use client"

import { useRef, useState } from "react"
import { useStore } from "@/store/useStore"

export default function Topbar() {
  const projectName = useStore((s) => s.project.name)
  const setProjectName = useStore((s) => s.setProjectName)
  const requestImport = useStore((s) => s.requestImport)
  const importing = useStore((s) => s.importing)
  const clips = useStore((s) => s.project.clips)
  const videoUrl = useStore((s) => s.videoUrl)
  const exporting = useStore((s) => s.exporting)
  const exportNotice = useStore((s) => s.exportNotice)
  const setExportModalOpen = useStore((s) => s.setExportModalOpen)
  const dirty = useStore((s) => s.dirty)
  const saveProject = useStore((s) => s.saveProject)
  const openProjectsBrowser = useStore((s) => s.openProjectsBrowser)
  const hostSaving = useStore((s) => s.hostSaving)
  const hostSavedAt = useStore((s) => s.hostSavedAt)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(projectName)
  const importInputRef = useRef<HTMLInputElement>(null)
  const setHelpOpen = useStore((s) => s.setHelpOpen)
  const setStatsOpen = useStore((s) => s.setStatsOpen)
  const statsOpen = useStore((s) => s.statsOpen)
  const hasRecordedTake = clips.some((c) => c.status !== "empty")
  const commitName = () => {
    setProjectName(draft)
    setEditing(false)
  }
  const onImportChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0]
    if (file) requestImport(file)
    e.target.value = ""
  }
  return (
    <header
      className="h-12 shrink-0 flex items-center gap-2 px-3 bg-[var(--bg-surface)] border-b border-[var(--border)] overflow-x-auto whitespace-nowrap scrollbar-thin"
      aria-label="Topbar"
    >
      {editing ? (
        <input
          autoFocus
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => {
            if (e.key === "Enter") commitName()
            if (e.key === "Escape") {
              setDraft(projectName)
              setEditing(false)
            }
          }}
          className="h-8 w-52 shrink-0 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-2 text-[15px] text-[var(--text-primary)] focus:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          aria-label="Project name"
        />
      ) : (
        <button
          onClick={() => {
            setDraft(projectName)
            setEditing(true)
          }}
          className="h-8 shrink-0 px-2 flex items-center gap-1.5 text-[15px] text-[var(--text-primary)] hover:text-[var(--text-secondary)] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
          title="Click to rename project"
          aria-label="Edit project name"
        >
          {projectName}
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden className="opacity-60">
            <path d="M8.5 2.5 L10.5 4.5 L4 11 H2 V9 L8.5 2.5 Z" stroke="currentColor" strokeWidth="1" strokeLinejoin="round" />
          </svg>
        </button>
      )}
      <div className="w-px h-4 bg-[var(--border)] shrink-0" aria-hidden />
      <button
        onClick={() => importInputRef.current?.click()}
        disabled={importing}
        title="Import a video file (MP4, MKV, MOV, AVI)"
        className={
          importing
            ? "h-8 shrink-0 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-disabled)] cursor-not-allowed opacity-60"
            : "h-8 shrink-0 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        }
      >
        Import Video
      </button>
      <input
        ref={importInputRef}
        type="file"
        accept=".mp4,.mkv,.mov,.avi,video/mp4,video/x-matroska,video/quicktime,video/x-msvideo"
        className="hidden"
        onChange={onImportChange}
        aria-label="Import video file"
      />
      <button
        onClick={openProjectsBrowser}
        title="Browse saved projects (ezdub-projects/)"
        className="h-8 shrink-0 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)] flex items-center gap-1.5"
      >
        <svg width="12" height="12" viewBox="0 0 14 14" fill="none" aria-hidden>
          <path
            d="M1.5 3.5C1.5 2.67 2.17 2 3 2h2.6l1.2 1.5H11c.83 0 1.5.67 1.5 1.5v5.5c0 .83-.67 1.5-1.5 1.5H3c-.83 0-1.5-.67-1.5-1.5V3.5Z"
            stroke="currentColor"
            strokeWidth="1.2"
          />
        </svg>
        Projects
      </button>
      <div className="flex-1 min-w-[12px] shrink" />
      {exporting ? (
        <span className="flex shrink-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]" title="Rendering the dubbed audio mix">
          <span className="spinner" />
          Exporting...
        </span>
      ) : (
        <button
          disabled={!videoUrl}
          onClick={() => setExportModalOpen(true)}
          title={
            !videoUrl
              ? "Import a video first"
              : hasRecordedTake
                ? "Export the dubbed mix"
                : "Export — missing takes will be silence (or original vocals if enabled)"
          }
          className={
            videoUrl
              ? "h-8 shrink-0 px-3 rounded-md bg-[var(--accent)] text-white text-[13px] font-medium hover:bg-[var(--accent-dim)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
              : "h-8 shrink-0 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-disabled)] cursor-not-allowed opacity-60"
          }
        >
          Export
        </button>
      )}
      <button
        onClick={() => setStatsOpen(!statsOpen)}
        disabled={clips.length === 0 && !videoUrl}
        title="Project statistics"
        aria-label="Project statistics"
        aria-pressed={statsOpen}
        className={
          clips.length > 0 || videoUrl
            ? "h-8 w-8 shrink-0 flex items-center justify-center rounded-md text-[15px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
            : "h-8 w-8 shrink-0 flex items-center justify-center rounded-md text-[15px] text-[var(--text-disabled)] cursor-not-allowed opacity-60"
        }
      >
        Σ
      </button>
      <button
        onClick={() => setHelpOpen(true)}
        title="Keyboard shortcuts (?)"
        aria-label="Keyboard shortcuts"
        className="h-8 w-8 shrink-0 flex items-center justify-center rounded-md text-[13px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
      >
        ?
      </button>
      <div className="w-px h-4 bg-[var(--border)] shrink-0" aria-hidden />
      {exportNotice && (
        <button
          onClick={() => useStore.setState({ exportNotice: null })}
          className="max-w-[240px] truncate h-8 shrink-0 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--accent)]"
        >
          {exportNotice}
        </button>
      )}
      <button
        onClick={() => saveProject()}
        disabled={!dirty}
        title={dirty ? "Save the project now (Ctrl/Cmd+S)" : "All changes saved"}
        className={
          dirty
            ? "h-8 shrink-0 px-2.5 rounded-md border border-[var(--warn)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--warn)]"
            : "h-8 shrink-0 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-disabled)] cursor-not-allowed opacity-60"
        }
      >
        Save
      </button>
      <span
        className="flex shrink-0 items-center gap-1.5 text-[11px] text-[var(--text-secondary)]"
        title={
          hostSaving
            ? "Saving the project to this machine’s ezdub-projects/ folder…"
            : hostSavedAt
              ? `Synced to this machine ${relativeTimeOf(hostSavedAt)} — ezdub-projects/`
              : dirty
                ? "Unsaved changes — press Ctrl/Cmd+S to save"
                : "All changes saved"
        }
      >
        {hostSaving ? (
          <>
            <span className="spinner" style={{ width: 10, height: 10 }} />
            Syncing
          </>
        ) : (
          <>
            <span
              className="w-2 h-2 rounded-full"
              style={{ background: dirty ? "var(--warn)" : "var(--ok)" }}
              aria-hidden
            />
            {dirty ? "Unsaved" : "Saved"}
            {hostSavedAt && !dirty ? (
              <span className="text-[var(--text-disabled)]">· on this machine</span>
            ) : null}
          </>
        )}
      </span>
    </header>
  )
}

function relativeTimeOf(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ""
  const min = Math.round((Date.now() - t) / 60000)
  if (min < 1) return "just now"
  if (min < 60) return `${min} min ago`
  const hours = Math.round(min / 60)
  if (hours < 24) return `${hours} h ago`
  return new Date(t).toLocaleString()
}
