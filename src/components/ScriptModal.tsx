"use client"

import { useEffect, useState } from "react"
import { useStore } from "@/store/useStore"

const MAX_SCRIPT = 2000

function ScriptModalForm({ clipId, label }: { clipId: string; label: string }) {
  const script = useStore((s) => s.project.clips.find((c) => c.id === clipId)?.script ?? "")
  const setClipScript = useStore((s) => s.setClipScript)
  const setScriptDialogOpen = useStore((s) => s.setScriptDialogOpen)
  const [draft, setDraft] = useState(script)

  const close = () => setScriptDialogOpen(false)
  const save = () => {
    setClipScript(clipId, draft)
    close()
  }

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
      e.preventDefault()
      save()
    }
  }

  return (
    <div
      className="fade-in fixed inset-0 z-[76] bg-[rgba(0,0,0,0.55)]"
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Script for ${label}`}
        className="modal-in absolute left-1/2 top-1/2 w-[480px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between gap-4">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)] truncate">
            Script — {label}
          </h2>
          <span className="shrink-0 text-[11px] tabular-nums text-[var(--text-secondary)]">
            {draft.length}/{MAX_SCRIPT}
          </span>
        </div>

        <textarea
          autoFocus
          value={draft}
          maxLength={MAX_SCRIPT}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKeyDown}
          rows={5}
          placeholder={"Type the line(s) to voice in this clip…\nThe text appears as a teleprompter over the video while you dub."}
          aria-label="Clip script"
          className="mt-3 w-full resize-y min-h-[110px] max-h-[45vh] rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-3 py-2 text-[15px] leading-[1.45] text-[var(--text-primary)] placeholder:text-[var(--text-disabled)] focus:outline-none focus:border-[var(--border-focus)]"
        />

        <p className="mt-2 text-[11px] leading-[1.4] text-[var(--text-disabled)]">
          Teleprompter only — shown over the video while playing and during the pre-roll
          countdown; never included in the audio export. Included in the SRT/CSV script
          downloads. <kbd className="kbd scale-90">Ctrl</kbd>+<kbd className="kbd scale-90">Enter</kbd> saves.
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="h-8 px-4 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={close}
          >
            Cancel
          </button>
          <button
            type="button"
            className="h-8 px-4 rounded-md text-[13px] text-white"
            style={{ background: "var(--accent)" }}
            onClick={save}
          >
            Save Script
          </button>
        </div>
      </div>
    </div>
  )
}

export function ScriptModal() {
  const open = useStore((s) => s.scriptDialogOpen)
  const selectedClip = useStore((s) =>
    s.selectedClipId ? s.project.clips.find((c) => c.id === s.selectedClipId) : undefined
  )
  const setScriptDialogOpen = useStore((s) => s.setScriptDialogOpen)

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        setScriptDialogOpen(false)
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [open, setScriptDialogOpen])

  if (!open || !selectedClip) return null

  return <ScriptModalForm key={selectedClip.id} clipId={selectedClip.id} label={selectedClip.label} />
}

export default ScriptModal
