'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { MAX_TRACKS, useStore, type Clip } from "@/store/useStore"
import { formatTime } from "@/utils/formatTime"
import { seekTo } from "@/utils/playback"

interface ContextMenuState {
  x: number
  y: number
  clipId: string
}

function statusDotColor(status: Clip["status"]): string {
  if (status === "recorded") return "var(--ok)"
  if (status === "retry") return "var(--warn)"
  return "var(--text-disabled)"
}

export function ClipList() {

  const clips = useStore((s) => s.project.clips)
  const characters = useStore((s) => s.project.characters)
  const selectedClipId = useStore((s) => s.selectedClipId)
  const selectedClipIds = useStore((s) => s.selectedClipIds)
  const characterFilter = useStore((s) => s.characterFilter)
  const selectClip = useStore((s) => s.selectClip)
  const toggleClipSelected = useStore((s) => s.toggleClipSelected)
  const selectAllClips = useStore((s) => s.selectAllClips)
  const clearClipSelection = useStore((s) => s.clearClipSelection)
  const deleteSelectedClips = useStore((s) => s.deleteSelectedClips)
  const moveClipsToTrack = useStore((s) => s.moveClipsToTrack)
  const updateClip = useStore((s) => s.updateClip)
  const deleteClip = useStore((s) => s.deleteClip)
  const takeBuffers = useStore((s) => s.takeBuffers)
  const solo = useStore((s) => s.solo)
  const soloTake = useStore((s) => s.soloTake)
  const stopSolo = useStore((s) => s.stopSolo)
  const splitClip = useStore((s) => s.splitClip)
  const mergeClipWithNext = useStore((s) => s.mergeClipWithNext)
  const clearTake = useStore((s) => s.clearTake)
  const resetTakeTrim = useStore((s) => s.resetTakeTrim)
  const exportScript = useStore((s) => s.exportScript)

  const jumpToNextTakeNeeded = useStore((s) => s.jumpToNextTakeNeeded)

  const toggleRetryFlag = useStore((s) => s.toggleRetryFlag)

  const setScriptDialogOpen = useStore((s) => s.setScriptDialogOpen)

  const [editingId, setEditingId] = useState<string | null>(null)
  const [editingValue, setEditingValue] = useState("")

  const [editingNoteId, setEditingNoteId] = useState<string | null>(null)
  const [noteValue, setNoteValue] = useState("")

  const [menu, setMenu] = useState<ContextMenuState | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [confirmingBulkDelete, setConfirmingBulkDelete] = useState(false)
  const menuRef = useRef<HTMLDivElement | null>(null)

  const [scriptOpen, setScriptOpen] = useState(false)
  const scriptRef = useRef<HTMLDivElement | null>(null)

  const colorById = useMemo(() => new Map(characters.map((c) => [c.id, c.color])), [characters])

  const visibleClips = useMemo(
    () =>
      clips
        .filter((clip) => characterFilter === "all" || clip.characterId === characterFilter)
        .sort((a, b) => a.startTime - b.startTime),
    [clips, characterFilter]
  )

  const recordedCount = useMemo(
    () => visibleClips.filter((c) => c.status === "recorded").length,
    [visibleClips]
  )
  const totalVisible = visibleClips.length
  const allRecorded = totalVisible > 0 && recordedCount === totalVisible
  const selectedSet = useMemo(() => new Set(selectedClipIds), [selectedClipIds])
  const selectedVisible = visibleClips.filter((c) => selectedSet.has(c.id)).length
  const allVisibleSelected = totalVisible > 0 && selectedVisible === totalVisible

  const onRowClick = (e: React.MouseEvent, clip: Clip) => {
    if (e.ctrlKey || e.metaKey) {
      toggleClipSelected(clip.id)
      return
    }
    if (e.shiftKey && selectedClipId) {
      const order = visibleClips.map((c) => c.id)
      const a = order.indexOf(selectedClipId)
      const b = order.indexOf(clip.id)
      if (a !== -1 && b !== -1) {
        const [from, to] = a < b ? [a, b] : [b, a]
        const range = order.slice(from, to + 1)
        const missing = range.some((id) => !selectedSet.has(id))
        if (missing) {
          const merged = Array.from(new Set([...selectedClipIds, ...range]))
          useStore.setState({
            selectedClipIds: merged,
            selectedClipId: clip.id,
          })
        } else {
          for (const id of range) {
            if (id !== selectedClipId) toggleClipSelected(id)
          }
        }
        seekTo(clip.startTime)
        return
      }
    }
    selectClip(clip.id)
    seekTo(clip.startTime)
  }

  const closeMenu = useCallback(() => {
    setMenu(null)
    setConfirmingDelete(false)
  }, [])

  const openMenu = useCallback((x: number, y: number, clipId: string) => {
    setMenu({ x, y, clipId })
    setConfirmingDelete(false)
  }, [])

  useEffect(() => {
    if (!menu) return
    const onMouseDown = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) closeMenu()
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeMenu()
    }
    const onScroll = () => closeMenu()
    window.addEventListener("mousedown", onMouseDown)
    window.addEventListener("keydown", onKeyDown)
    window.addEventListener("scroll", onScroll, true)
    return () => {
      window.removeEventListener("mousedown", onMouseDown)
      window.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("scroll", onScroll, true)
    }
  }, [menu, closeMenu])

  useEffect(() => {
    if (!scriptOpen) return
    const onMouseDown = (e: MouseEvent) => {
      if (scriptRef.current && !scriptRef.current.contains(e.target as Node)) setScriptOpen(false)
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") setScriptOpen(false)
    }
    window.addEventListener("mousedown", onMouseDown)
    window.addEventListener("keydown", onKeyDown)
    return () => {
      window.removeEventListener("mousedown", onMouseDown)
      window.removeEventListener("keydown", onKeyDown)
    }
  }, [scriptOpen])

  const startEdit = (clip: Clip) => {
    setEditingId(clip.id)
    setEditingValue(clip.label)
  }

  const commitEdit = (clip: Clip) => {
    const next = editingValue.trim() || clip.label

    if (next !== clip.label) updateClip(clip.id, { label: next })
    setEditingId(null)
  }

  const cancelEdit = () => setEditingId(null)

  const startNoteEdit = (clip: Clip) => {
    setEditingNoteId(clip.id)
    setNoteValue(clip.note ?? "")
  }

  const commitNoteEdit = (clip: Clip) => {
    const next = noteValue.trim()
    if (next !== (clip.note ?? "")) updateClip(clip.id, { note: next })
    setEditingNoteId(null)
  }

  const cancelNoteEdit = () => setEditingNoteId(null)

  const toggleStatus = (clip: Clip) => {

    toggleRetryFlag(clip.id)
  }

  const mergeBlockerFor = useCallback(
    (clip: Clip): string | null => {
      const lane = clip.track ?? 0
      const next = clips
        .filter((c) => c.id !== clip.id && (c.track ?? 0) === lane && c.startTime >= clip.endTime - 0.001)
        .sort((a, b) => a.startTime - b.startTime)[0]
      if (!next) return "No clip after this one on the same track"
      if ((clip.characterId ?? null) !== (next.characterId ?? null)) return "Next clip belongs to another character"
      return null
    },
    [clips]
  )

  return (
    <section className="flex-[0.6] min-h-0 flex flex-col">
      <h2 className="px-4 pt-3 pb-2 flex items-center gap-2 text-[11px] uppercase tracking-[0.08em] text-[var(--text-secondary)]">
        <span className="shrink-0">CLIPS ({totalVisible})</span>

        {}
        {totalVisible > 0 && (
          <span
            className="shrink-0 normal-case tracking-normal"
            style={{ color: allRecorded ? "var(--ok)" : undefined }}
            title={`${recordedCount} of ${totalVisible} takes recorded`}
          >
            {allRecorded ? "all recorded" : `${recordedCount}/${totalVisible} recorded`}
          </span>
        )}

        <span className="flex-1" />

        {}
        {totalVisible > 0 && (
          <button
            type="button"
            className="shrink-0 w-5 h-5 flex items-center justify-center rounded text-[11px] normal-case tracking-normal hover:bg-[var(--bg-hover)]"
            style={{
              color: allRecorded ? "var(--text-disabled)" : "var(--text-secondary)",
            }}
            onClick={() => jumpToNextTakeNeeded()}
            aria-label="Jump to next clip that needs a take"
            title={
              allRecorded
                ? "All clips have approved takes"
                : "Jump to the next clip that needs a take (N)"
            }
          >
            ⏭
          </button>
        )}

        {}
        {clips.length > 0 && (
          <div className="relative" ref={scriptRef}>
            <button
              type="button"
              className="w-5 h-5 flex items-center justify-center rounded text-[11px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)] normal-case tracking-normal"
              onClick={() => setScriptOpen((o) => !o)}
              aria-haspopup="menu"
              aria-expanded={scriptOpen}
              aria-label="Download script"
              title="Download the dubbing script (SRT) or the clip report (CSV)"
            >
              ⬇
            </button>
            {scriptOpen && (
              <div
                className="absolute top-full right-0 z-[60] min-w-[120px] bg-[var(--bg-elevated)] border border-[var(--border)] rounded-md p-1"
                role="menu"
                aria-label="Script downloads"
              >
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  title="Subtitles file with character, label and delivery note per clip"
                  onClick={() => {
                    exportScript("srt")
                    setScriptOpen(false)
                  }}
                >
                  SRT script
                </button>
                <button
                  type="button"
                  role="menuitem"
                  className="w-full text-left px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                  title="Spreadsheet report: times, character, status, take params, note"
                  onClick={() => {
                    exportScript("csv")
                    setScriptOpen(false)
                  }}
                >
                  CSV report
                </button>
              </div>
            )}
          </div>
        )}
      </h2>

      {}
      {totalVisible > 0 && (
        <div
          className="mx-4 mb-2 h-[3px] rounded-full bg-[var(--bg-elevated)] overflow-hidden"
          role="progressbar"
          aria-valuemin={0}
          aria-valuemax={totalVisible}
          aria-valuenow={recordedCount}
          aria-label="Takes recorded"
          title={`${recordedCount} of ${totalVisible} takes recorded`}
        >
          <div
            className="h-full rounded-full transition-[width] duration-200"
            style={{
              width: `${Math.round((recordedCount / totalVisible) * 100)}%`,
              background: allRecorded ? "var(--ok)" : "var(--accent)",
            }}
          />
        </div>
      )}

      {}
      {totalVisible > 0 && (
        <div className="mx-2 mb-1 flex items-center gap-2 px-2 py-1 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)]">
          <input
            type="checkbox"
            checked={allVisibleSelected}
            onChange={() => (allVisibleSelected ? clearClipSelection() : selectAllClips())}
            aria-label={allVisibleSelected ? "Deselect all clips" : "Select all clips"}
            title={allVisibleSelected ? "Deselect all clips" : "Select all clips (Ctrl+A)"}
            className="w-3.5 h-3.5 accent-[var(--accent)] cursor-pointer"
          />
          <span className="text-[11px] text-[var(--text-secondary)] tabular-nums">
            {selectedVisible > 0 ? `${selectedVisible}/${totalVisible} selected` : "Select all"}
          </span>
          <span className="flex-1" />
          {selectedVisible > 0 && !confirmingBulkDelete && (
            <button
              type="button"
              className="text-[11px] px-2 py-0.5 rounded text-[var(--destructive)] hover:bg-[var(--bg-hover)]"
              title={`Delete ${selectedVisible} selected clip${selectedVisible === 1 ? "" : "s"} (Del)`}
              onClick={() => setConfirmingBulkDelete(true)}
            >
              Delete ({selectedVisible})
            </button>
          )}
          {confirmingBulkDelete && (
            <span className="flex items-center gap-1 text-[11px]">
              <span className="text-[var(--text-primary)]">Delete {selectedVisible}?</span>
              <button
                type="button"
                className="px-1.5 py-0.5 rounded bg-[var(--destructive)] text-white"
                onClick={() => {
                  deleteSelectedClips()
                  setConfirmingBulkDelete(false)
                }}
              >
                Yes
              </button>
              <button
                type="button"
                className="px-1.5 py-0.5 rounded bg-[var(--bg-hover)] text-[var(--text-primary)]"
                onClick={() => setConfirmingBulkDelete(false)}
              >
                No
              </button>
            </span>
          )}
        </div>
      )}

      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin pb-2">
        {clips.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--text-disabled)]">
            No clips yet — drag on the clip strip to create one
          </p>
        ) : visibleClips.length === 0 ? (
          <p className="py-8 text-center text-[13px] text-[var(--text-disabled)]">
            No clips for this character
          </p>
        ) : (
          visibleClips.map((clip, index) => {
            const selected = selectedClipId === clip.id
            const multiSelected = selectedSet.has(clip.id)
            const editing = editingId === clip.id
            const editingNote = editingNoteId === clip.id
            const assignedColor = clip.characterId ? colorById.get(clip.characterId) : undefined
            const leftBorderColor = selected ? "var(--accent)" : assignedColor ?? "var(--border)"
            const hasTake = !!takeBuffers[clip.id]
            const isSoloing = solo?.clipId === clip.id

            const showScriptLine = !!clip.script && !editing
            const showNoteLine = !editing && (editingNote || !!clip.note || selected)
            const tall = showScriptLine && showNoteLine
            return (
              <div
                key={clip.id}
                draggable={!editing && !editingNote}
                onClick={(e) => onRowClick(e, clip)}
                onDragStart={(e) => {
                  e.dataTransfer.setData("text/plain", clip.id)
                  e.dataTransfer.effectAllowed = "move"
                }}
                onContextMenu={(e) => {
                  e.preventDefault()
                  openMenu(e.clientX, e.clientY, clip.id)
                }}
                className={`relative ${tall ? "h-[64px]" : "h-[52px]"} my-1 mx-2 flex items-center gap-2 px-2 rounded-md cursor-pointer transition-colors duration-100 ${
                  selected ? "bg-[var(--bg-hover)]" : "bg-[var(--bg-elevated)] hover:brightness-110"
                }`}
                style={{
                  borderLeft: `3px solid ${leftBorderColor}`,
                  ...(multiSelected && !selected ? { outline: "1px solid var(--accent)", outlineOffset: "-1px" } : null),
                }}
              >
                <input
                  type="checkbox"
                  checked={multiSelected}
                  onChange={() => toggleClipSelected(clip.id)}
                  onClick={(e) => e.stopPropagation()}
                  aria-label={`Select ${clip.label}`}
                  title="Multi-select (Ctrl+click also works)"
                  className="w-3.5 h-3.5 shrink-0 accent-[var(--accent)] cursor-pointer"
                />
                <span className="w-5 shrink-0 text-[11px] text-[var(--text-secondary)] tabular-nums">
                  {String(index + 1).padStart(2, "0")}
                </span>
                <span
                  className="shrink-0 px-1 rounded text-[10px] tabular-nums border border-[var(--border)] text-[var(--text-secondary)]"
                  title={`Track ${(clip.track ?? 0) + 1} — clips on different tracks may overlap`}
                >
                  T{(clip.track ?? 0) + 1}
                </span>

                {}
                <div className="flex-1 min-w-0 flex flex-col justify-center gap-0.5">
                  {editing ? (
                    <input
                      autoFocus
                      className="h-7 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-2 text-[15px] w-full min-w-0"
                      value={editingValue}
                      onChange={(e) => setEditingValue(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={() => commitEdit(clip)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitEdit(clip)
                        else if (e.key === "Escape") cancelEdit()
                      }}
                    />
                  ) : (
                    <span
                      className="min-w-0 truncate text-[15px] text-[var(--text-primary)] leading-[1.2]"
                      onClick={(e) => {
                        e.stopPropagation()
                        startEdit(clip)
                      }}
                    >
                      {clip.label}
                    </span>
                  )}

                  {showScriptLine ? (
                    <span
                      className="min-w-0 truncate text-[11px] text-[var(--text-secondary)] leading-[1.2]"
                      title={`${clip.script}\n(click to edit — E on the selected clip)`}
                      onClick={(e) => {
                        e.stopPropagation()

                        selectClip(clip.id)
                        setScriptDialogOpen(true)
                      }}
                    >
                      ▤ {clip.script.split("\n")[0]}
                    </span>
                  ) : null}

                  {!editing && editingNote ? (
                    <input
                      autoFocus
                      className="h-5 rounded bg-[var(--bg-elevated)] border border-[var(--border)] px-1 text-[11px] w-full min-w-0"
                      placeholder="delivery direction…"
                      value={noteValue}
                      maxLength={200}
                      onChange={(e) => setNoteValue(e.target.value)}
                      onClick={(e) => e.stopPropagation()}
                      onBlur={() => commitNoteEdit(clip)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitNoteEdit(clip)
                        else if (e.key === "Escape") cancelNoteEdit()
                      }}
                    />
                  ) : !editing && clip.note ? (
                    <span
                      className="min-w-0 truncate text-[11px] italic text-[var(--text-secondary)] leading-[1.2]"
                      title={clip.note}
                      onClick={(e) => {
                        e.stopPropagation()
                        startNoteEdit(clip)
                      }}
                    >
                      {clip.note}
                    </span>
                  ) : !editing && selected ? (

                    <span
                      className="min-w-0 truncate text-[11px] text-[var(--text-disabled)] leading-[1.2]"
                      onClick={(e) => {
                        e.stopPropagation()
                        startNoteEdit(clip)
                      }}
                    >
                      ＋ direction…
                    </span>
                  ) : null}
                </div>

                {}
                {hasTake && !editing && !editingNote ? (
                  <button
                    type="button"
                    aria-label={isSoloing ? "Stop take preview" : "Preview this take"}
                    title={
                      isSoloing
                        ? "Stop the take preview (P / Esc)"
                        : "Preview this take in isolation (P)"
                    }
                    className="shrink-0 w-5 h-5 flex items-center justify-center rounded text-[11px] hover:bg-[var(--bg-hover)]"
                    style={isSoloing ? { color: "var(--accent)" } : { color: "var(--text-secondary)" }}
                    onClick={(e) => {
                      e.stopPropagation()
                      if (isSoloing) stopSolo()
                      else soloTake(clip.id)
                    }}
                  >
                    {isSoloing ? "⏹" : "▶"}
                  </button>
                ) : null}

                <button
                  type="button"
                  aria-label={`Status: ${clip.status}`}
                  title={
                    clip.status === "empty"
                      ? "No take recorded"
                      : "Click to toggle recorded / mark for retry (F on the selected clip)"
                  }
                  className="w-2.5 h-2.5 rounded-full shrink-0 transition-transform duration-100 hover:scale-125"
                  style={{ background: statusDotColor(clip.status) }}
                  onClick={(e) => {
                    e.stopPropagation()
                    toggleStatus(clip)
                  }}
                />

                <span className="shrink-0 text-[11px] text-[var(--text-secondary)] tabular-nums">
                  {formatTime(clip.endTime - clip.startTime)}
                </span>
              </div>
            )
          })
        )}
      </div>

      {menu && (
        <div
          ref={menuRef}
          className="fixed z-[70] min-w-[180px] bg-[var(--bg-elevated)] border border-[var(--border)] rounded-md p-1"
          style={{
            left: Math.max(8, Math.min(menu.x, window.innerWidth - 200)),
            top: Math.max(8, Math.min(menu.y, window.innerHeight - 180)),
          }}
        >
          {confirmingDelete ? (
            <div>
              <p className="px-2 py-1.5 text-[13px] text-[var(--text-primary)]">Confirm delete?</p>
              <div className="flex items-center gap-2 px-2 pb-1.5">
                <button
                  type="button"
                  className="px-2 py-1 rounded text-[12px] bg-[var(--destructive)] text-white"
                  onClick={() => {
                    deleteClip(menu.clipId)
                    closeMenu()
                  }}
                >
                  Yes
                </button>
                <button
                  type="button"
                  className="px-2 py-1 rounded text-[12px] bg-[var(--bg-hover)] text-[var(--text-primary)]"
                  onClick={closeMenu}
                >
                  No
                </button>
              </div>
            </div>
          ) : (
            <>
              {}
              <button
                type="button"
                className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  selectClip(menu.clipId)
                  setScriptDialogOpen(true)
                  closeMenu()
                }}
                title="Write the line(s) to voice — shown as a teleprompter over the video (not exported)"
              >
                <span>{clips.find((c) => c.id === menu.clipId)?.script ? "Edit Script" : "Add Script"}</span>
                <kbd className="kbd shrink-0 scale-90">E</kbd>
              </button>
              {}
              <button
                type="button"
                className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => {
                  const v = document.querySelector("video")
                  if (v) splitClip(menu.clipId, v.currentTime)
                  closeMenu()
                }}
              >
                <span>Split at Playhead</span>
                <kbd className="kbd shrink-0 scale-90">S</kbd>
              </button>
              {}
              {(() => {
                const menuClip = clips.find((c) => c.id === menu.clipId)
                const blocker = menuClip ? mergeBlockerFor(menuClip) : ""
                return (
                  <button
                    type="button"
                    disabled={!!blocker}
                    className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
                    style={{ color: blocker ? "var(--text-disabled)" : "var(--text-primary)" }}
                    title={blocker ? `Merge unavailable — ${blocker}` : "Combine this clip with the one after it (M)"}
                    onClick={() => {
                      mergeClipWithNext(menu.clipId)
                      closeMenu()
                    }}
                  >
                    <span>Merge with Next</span>
                    <kbd
                      className="kbd shrink-0 scale-90"
                      style={blocker ? { color: "var(--text-disabled)" } : undefined}
                    >
                      M
                    </kbd>
                  </button>
                )
              })()}
              {}
              {(() => {
                const menuClip = clips.find((c) => c.id === menu.clipId)
                const inSelection = menuClip && selectedSet.has(menuClip.id) && selectedVisible > 1
                const moveIds = inSelection
                  ? selectedClipIds
                  : menuClip
                    ? [menuClip.id]
                    : []
                const maxUsed = clips.reduce((m, c) => Math.max(m, c.track ?? 0), 0)
                const lanes = Array.from(
                  { length: Math.min(maxUsed + 2, MAX_TRACKS) },
                  (_, i) => i
                )
                return (
                  <div>
                    <p className="px-2 pt-1 text-[11px] uppercase tracking-[0.06em] text-[var(--text-secondary)]">
                      Move to track{inSelection ? ` (${moveIds.length} selected)` : ""}
                    </p>
                    <div className="flex flex-wrap gap-1 px-2 py-1.5">
                      {lanes.map((lane) => (
                        <button
                          key={lane}
                          type="button"
                          disabled={(menuClip?.track ?? 0) === lane && !inSelection}
                          className="px-2 py-0.5 rounded text-[12px] border border-[var(--border)] hover:bg-[var(--bg-hover)] disabled:opacity-40"
                          style={
                            (menuClip?.track ?? 0) === lane
                              ? { color: "var(--accent)", borderColor: "var(--accent)" }
                              : { color: "var(--text-primary)" }
                          }
                          title={`Move to track ${lane + 1}`}
                          onClick={() => {
                            moveClipsToTrack(moveIds, lane)
                            closeMenu()
                          }}
                        >
                          T{lane + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )
              })()}
              <div className="my-1 h-px bg-[var(--border)]" aria-hidden />

              {}
              {(() => {
                const menuClip = clips.find((c) => c.id === menu.clipId)
                const hasTake = !!menuClip && (menuClip.status !== "empty" || !!takeBuffers[menuClip.id])
                const trimActive =
                  !!menuClip &&
                  !!takeBuffers[menuClip.id] &&
                  (menuClip.takeTrimStart > 0.005 ||
                    (menuClip.takeTrimEnd !== null && menuClip.takeTrimEnd < (takeBuffers[menuClip.id]?.duration ?? 0) - 0.005))
                return (
                  <>
                    {}
                    <button
                      type="button"
                      disabled={!hasTake}
                      className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
                      style={{ color: hasTake ? "var(--text-primary)" : "var(--text-disabled)" }}
                      title={
                        hasTake
                          ? menuClip?.status === "retry"
                            ? "Clear the retry flag — approve the current take (F)"
                            : "Mark this take for re-recording (F)"
                          : "Record a take first"
                      }
                      onClick={() => {
                        toggleRetryFlag(menu.clipId)
                        closeMenu()
                      }}
                    >
                      <span>{menuClip?.status === "retry" ? "Approve Take" : "Flag for Retry"}</span>
                      <kbd
                        className="kbd shrink-0 scale-90"
                        style={hasTake ? undefined : { color: "var(--text-disabled)" }}
                      >
                        F
                      </kbd>
                    </button>
                    <button
                      type="button"
                      disabled={!hasTake}
                      className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
                      style={{ color: hasTake ? "var(--text-primary)" : "var(--text-disabled)" }}
                      title={
                        hasTake
                          ? "Drop the take — the clip stays so you can re-record (C)"
                          : "No take to clear"
                      }
                      onClick={() => {
                        clearTake(menu.clipId)
                        closeMenu()
                      }}
                    >
                      <span>Clear Take</span>
                      <kbd
                        className="kbd shrink-0 scale-90"
                        style={hasTake ? undefined : { color: "var(--text-disabled)" }}
                      >
                        C
                      </kbd>
                    </button>
                    <button
                      type="button"
                      disabled={!trimActive}
                      className="w-full flex items-center justify-between gap-4 px-2 py-1.5 rounded text-[13px] hover:bg-[var(--bg-hover)] disabled:hover:bg-transparent"
                      style={{ color: trimActive ? "var(--text-primary)" : "var(--text-disabled)" }}
                      title={
                        trimActive
                          ? "Reset the trim handles to the full take (T)"
                          : "Take is not trimmed"
                      }
                      onClick={() => {
                        resetTakeTrim(menu.clipId)
                        closeMenu()
                      }}
                    >
                      <span>Reset Trim</span>
                      <kbd
                        className="kbd shrink-0 scale-90"
                        style={trimActive ? undefined : { color: "var(--text-disabled)" }}
                      >
                        T
                      </kbd>
                    </button>
                    <div className="my-1 h-px bg-[var(--border)]" aria-hidden />
                  </>
                )
              })()}
              <button
                type="button"
                className="w-full text-left px-2 py-1.5 rounded text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={() => setConfirmingDelete(true)}
              >
                Delete Clip
              </button>
            </>
          )}
        </div>
      )}
    </section>
  )
}

export default ClipList
