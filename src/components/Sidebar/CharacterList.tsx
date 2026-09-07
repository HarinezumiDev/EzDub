'use client'

import { useEffect, useMemo, useState, type DragEvent } from "react"
import { useStore } from "@/store/useStore"

export const CHARACTER_COLORS = ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff", "#c77dff", "#ff9f43"] as const

export function characterColor(index: number): string {
  const n = CHARACTER_COLORS.length
  return CHARACTER_COLORS[((index % n) + n) % n]
}

export function CharacterList() {

  const characters = useStore((s) => s.project.characters)
  const clips = useStore((s) => s.project.clips)
  const characterFilter = useStore((s) => s.characterFilter)
  const setCharacterFilter = useStore((s) => s.setCharacterFilter)
  const addCharacter = useStore((s) => s.addCharacter)
  const assignCharacter = useStore((s) => s.assignCharacter)

  const [adding, setAdding] = useState(false)
  const [name, setName] = useState("")
  const [color, setColor] = useState<string>(CHARACTER_COLORS[0])

  const [dragOverRow, setDragOverRow] = useState<string | null>(null)

  const clipCounts = useMemo(() => {
    const byCharacter = new Map<string, number>()
    for (const clip of clips) {
      if (clip.characterId) byCharacter.set(clip.characterId, (byCharacter.get(clip.characterId) ?? 0) + 1)
    }
    return byCharacter
  }, [clips])

  useEffect(() => {
    if (dragOverRow === null) return
    const clear = () => setDragOverRow(null)
    window.addEventListener("dragend", clear)
    window.addEventListener("drop", clear)
    return () => {
      window.removeEventListener("dragend", clear)
      window.removeEventListener("drop", clear)
    }
  }, [dragOverRow])

  const handleDragOver = (e: DragEvent<HTMLDivElement>, rowId: string) => {
    e.preventDefault()
    setDragOverRow(rowId)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>, rowId: string) => {

    if (dragOverRow === rowId && !e.currentTarget.contains(e.relatedTarget as Node | null)) {
      setDragOverRow(null)
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>, characterId: string | null) => {
    e.preventDefault()
    setDragOverRow(null)
    const clipId = e.dataTransfer.getData("text/plain")

    if (clipId) assignCharacter(clipId, characterId)
  }

  const openAddForm = () => {
    setName("")
    setColor(CHARACTER_COLORS[0])
    setAdding(true)
  }

  const closeAddForm = () => {
    setAdding(false)
    setName("")
    setColor(CHARACTER_COLORS[0])
  }

  const submitAddForm = () => {
    const trimmed = name.trim()
    if (!trimmed) return
    addCharacter(trimmed, color)
    closeAddForm()
  }

  const rowClass = (active: boolean) =>
    `h-8 px-2 rounded-md flex items-center gap-2 cursor-pointer transition-colors duration-100 hover:bg-[var(--bg-hover)]${
      active ? " bg-[var(--bg-elevated)]" : ""
    }`

  return (
    <section className="flex-[0.4] min-h-0 flex flex-col border-b border-[var(--border)]">
      <h2 className="px-4 pt-3 pb-2 text-[11px] uppercase tracking-[0.08em] text-[var(--text-secondary)]">
        CHARACTERS
      </h2>

      <div className="flex-1 min-h-0 overflow-y-auto scroll-thin px-2 pb-2 flex flex-col gap-0.5">
        {}
        <div
          className={rowClass(characterFilter === "all")}
          style={dragOverRow === "all" ? { outline: "1px dashed var(--accent)" } : undefined}
          onClick={() => setCharacterFilter("all")}
          onDragOver={(e) => handleDragOver(e, "all")}
          onDragLeave={(e) => handleDragLeave(e, "all")}
          onDrop={(e) => handleDrop(e, null)}
        >
          <span className="w-3 h-3 rounded-full shrink-0" style={{ background: "var(--text-disabled)" }} />
          <span className="text-[13px] text-[var(--text-primary)]">All</span>
          <span className="ml-auto text-[11px] text-[var(--text-secondary)]">
            {clips.length} {clips.length === 1 ? "clip" : "clips"}
          </span>
        </div>

        {characters.map((character) => {
          const count = clipCounts.get(character.id) ?? 0
          return (
            <div
              key={character.id}
              className={rowClass(characterFilter === character.id)}
              style={dragOverRow === character.id ? { outline: "1px dashed var(--accent)" } : undefined}
              onClick={() => setCharacterFilter(character.id)}
              onDragOver={(e) => handleDragOver(e, character.id)}
              onDragLeave={(e) => handleDragLeave(e, character.id)}
              onDrop={(e) => handleDrop(e, character.id)}
            >
              <span className="w-3 h-3 rounded-full shrink-0" style={{ background: character.color }} />
              <span className="text-[13px] text-[var(--text-primary)] truncate">{character.name}</span>
              <span className="ml-auto shrink-0 text-[11px] text-[var(--text-secondary)]">
                {count} {count === 1 ? "clip" : "clips"}
              </span>
            </div>
          )
        })}
      </div>

      {adding ? (
        <div className="px-3 pb-3 flex flex-col gap-2">
          <input
            autoFocus
            className="h-7 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-2 text-[13px] w-full"
            placeholder="Name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter") submitAddForm()
              else if (e.key === "Escape") closeAddForm()
            }}
          />
          <div className="flex items-center gap-2">
            {CHARACTER_COLORS.map((preset) => (
              <button
                key={preset}
                type="button"
                aria-label={`Use color ${preset}`}
                aria-pressed={preset === color}
                className="w-4 h-4 rounded-full cursor-pointer"
                style={{
                  background: preset,
                  ...(preset === color ? { outline: "2px solid var(--text-primary)", outlineOffset: "2px" } : null),
                }}
                onClick={() => setColor(preset)}
              />
            ))}
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[12px] hover:bg-[var(--bg-hover)]"
              onClick={submitAddForm}
            >
              Add
            </button>
            <button
              type="button"
              className="h-7 px-3 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)]"
              onClick={closeAddForm}
            >
              Cancel
            </button>
          </div>
        </div>
      ) : (
        <button
          type="button"
          className="w-full text-left px-4 py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          onClick={openAddForm}
        >
          ＋ Add Character
        </button>
      )}
    </section>
  )
}

export default CharacterList
