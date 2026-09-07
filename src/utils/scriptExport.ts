import type { Character, Clip } from "@/store/useStore"

export function sanitizeProjectName(name: string): string {
  const cleaned = name.replace(/[^a-zA-Z0-9 _-]/g, "").trim()
  return cleaned || "Untitled Project"
}

function srtTime(seconds: number): string {
  const s = Math.max(0, seconds)
  const h = Math.floor(s / 3600)
  const m = Math.floor((s % 3600) / 60)
  const sec = Math.floor(s % 60)
  const ms = Math.round((s - Math.floor(s)) * 1000)
  return (
    `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}:` +
    `${String(sec).padStart(2, "0")},${String(ms).padStart(3, "0")}`
  )
}

export function buildSrt(clips: Clip[], characters: Character[]): string {
  const nameOf = (id: string | null) =>
    id ? (characters.find((c) => c.id === id)?.name ?? null) : null
  const sorted = [...clips].sort((a, b) => a.startTime - b.startTime)
  return (
    sorted
      .map((clip, i) => {
        const char = nameOf(clip.characterId)
        const head = char ? `[${char}] ${clip.label}` : clip.label
        const lines = [head]
        if (clip.script) lines.push(clip.script)
        if (clip.note) lines.push(clip.note)
        return `${i + 1}\n${srtTime(clip.startTime)} --> ${srtTime(clip.endTime)}\n${lines.join("\n")}`
      })
      .join("\n\n") + "\n"
  )
}

function csvField(value: string): string {
  if (/[",\n\r]/.test(value)) return `"${value.replace(/"/g, '""')}"`
  return value
}

/**
 * Build the CSV clip report: one row per clip (ordered by start time) with the
 * full parameter set — useful for hand-off and for tracking what still needs
 * recording (`status` column: empty / recorded / retry).
 */
export function buildCsv(clips: Clip[], characters: Character[]): string {
  const nameOf = (id: string | null) =>
    id ? (characters.find((c) => c.id === id)?.name ?? "") : ""
  const header = [
    "Index",
    "Label",
    "Character",
    "Start",
    "End",
    "Duration",
    "Status",
    "Normalized",
    "Speed",
    "OffsetMs",
    "Script",
    "Note",
  ]
  const rows = [...clips]
    .sort((a, b) => a.startTime - b.startTime)
    .map((clip, i) =>
      [
        String(i + 1),
        clip.label,
        nameOf(clip.characterId),
        clip.startTime.toFixed(3),
        clip.endTime.toFixed(3),
        (clip.endTime - clip.startTime).toFixed(3),
        clip.status,
        clip.takeNormalized ? "yes" : "no",
        clip.takeSpeed.toFixed(2),
        String(Math.round(clip.takeOffset)),
        clip.script ?? "",
        clip.note ?? "",
      ]
        .map(csvField)
        .join(",")
    )
  return [header.join(","), ...rows].join("\n") + "\n"
}

/** Trigger a plain-text download (mirrors the WAV download flow in ipc.compileExport). */
export function downloadText(filename: string, content: string, mime: string): void {
  const blob = new Blob([content], { type: `${mime};charset=utf-8` })
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}
