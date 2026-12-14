"use client"

import { useStore } from "@/store/useStore"

interface ShortcutRow {
  keys: string[]
  label: string
}

interface ShortcutSection {
  title: string
  rows: ShortcutRow[]
}

const SHORTCUT_SECTIONS: ShortcutSection[] = [
  {
    title: "Playback",
    rows: [
      { keys: ["Space"], label: "Play / pause" },
      { keys: ["A"], label: "Monitor original / dub" },
      { keys: ["P"], label: "Solo the selected clip's take" },
    ],
  },
  {
    title: "Clips",
    rows: [
      { keys: ["←"], label: "Previous clip" },
      { keys: ["→"], label: "Next clip" },
      { keys: ["K"], label: "Create a clip at the playhead" },
      { keys: ["T1–T8"], label: "Tracks — clips on different tracks overlap and layer" },
      { keys: ["Ctrl", "Click"], label: "Toggle clip in multi-selection" },
      { keys: ["Shift", "Click"], label: "Select a range of clips" },
      { keys: ["Ctrl", "A"], label: "Select all clips" },
      { keys: ["Del"], label: "Delete selected clips (undo with Ctrl+Z)" },
      { keys: ["E"], label: "Edit the selected clip's script (teleprompter)" },
      { keys: ["S"], label: "Split the selected clip at the playhead" },
      { keys: ["M"], label: "Merge the selected clip with the next one" },
    ],
  },
  {
    title: "Takes",
    rows: [
      { keys: ["R"], label: "Start / stop recording (with pre-roll)" },
      { keys: ["N"], label: "Jump to the next clip that needs a take" },
      { keys: ["F"], label: "Flag the selected take for retry / approve it" },
      { keys: ["C"], label: "Clear the selected clip's take" },
      { keys: ["["], label: "Nudge take −1 snap unit" },
      { keys: ["]"], label: "Nudge take +1 snap unit" },
      { keys: ["Shift", "["], label: "Trim head in 10 ms steps (Alt reverses)" },
      { keys: ["Shift", "]"], label: "Trim tail in 10 ms steps (Alt reverses)" },
      { keys: ["T"], label: "Reset the take's trim handles" },
      { keys: ["Z"], label: "Toggle zero-crossing snap for trim handles" },
    ],
  },
  {
    title: "Project",
    rows: [
      { keys: ["Ctrl", "S"], label: "Save project (browser session + this machine’s folder)" },
      { keys: ["Ctrl", "O"], label: "Open project.json" },
      { keys: ["Projects"], label: "Saved projects browser — topbar button (resume any project)" },
      { keys: ["Ctrl", "Z"], label: "Undo" },
      { keys: ["Ctrl", "Shift", "Z"], label: "Redo" },
      { keys: ["Ctrl", "Wheel"], label: "Zoom timeline" },
      { keys: ["Esc"], label: "Deselect clip / cancel overlays" },
      { keys: ["?"], label: "Toggle this help" },
    ],
  },
]

export function HelpOverlay() {
  const helpOpen = useStore((s) => s.helpOpen)
  const setHelpOpen = useStore((s) => s.setHelpOpen)

  if (!helpOpen) return null

  return (
    <div
      className="fade-in fixed inset-0 z-[75] bg-[rgba(0,0,0,0.55)]"
      onClick={() => setHelpOpen(false)}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Keyboard shortcuts"
        className="modal-in absolute left-1/2 top-1/2 w-[400px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between">
          <h2 className="text-[15px] font-medium text-[var(--text-primary)]">Keyboard Shortcuts</h2>
          {}
          <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
            {SHORTCUT_SECTIONS.reduce((n, s) => n + s.rows.length, 0)} shortcuts
          </span>
        </div>
        {}
        <div className="relative mt-3">
          <div className="flex flex-col max-h-[62vh] overflow-y-auto scroll-thin pr-1">
            {SHORTCUT_SECTIONS.map((section) => (
              <div key={section.title} className="mb-1 last:mb-0">
                <div className="sticky top-0 pt-2 pb-1 first:pt-0 text-[10px] uppercase tracking-[0.08em] text-[var(--text-secondary)] bg-[var(--bg-surface)]">
                  {section.title}
                </div>
                {section.rows.map((s) => (
                  <div
                    key={s.label}
                    className="flex items-center justify-between gap-4 border-b border-[var(--border)] py-[6px] last:border-b-0"
                  >
                    <span className="flex items-center gap-1">
                      {s.keys.map((k) => (
                        <kbd key={k} className="kbd">
                          {k}
                        </kbd>
                      ))}
                    </span>
                    <span className="text-right text-[13px] text-[var(--text-secondary)]">{s.label}</span>
                  </div>
                ))}
              </div>
            ))}
          </div>
          {}
          <div
            className="absolute bottom-0 left-0 right-0 h-6 pointer-events-none"
            style={{ background: "linear-gradient(to bottom, transparent, var(--bg-surface))" }}
            aria-hidden
          />
        </div>
        <div className="mt-4 flex justify-end">
          <button
            type="button"
            className="h-8 px-4 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setHelpOpen(false)}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default HelpOverlay
