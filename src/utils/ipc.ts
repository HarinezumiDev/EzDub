import type { Clip, ProjectState } from "@/store/useStore"
import {
  decodeAudioFile,
  encodeWav,
  normalizationGain,
  renderDubMix,
  vocalMatchedGain,
  type MixTake,
} from "./audio"
import type { SeparationDevice, SeparationEngine, SeparationQuality } from "@/lib/separation/types"

const PROJECT_KEY = "ezdub.project.json"
const SETTINGS_KEY = "ezdub.settings"

export interface EzdubSettings {
  prerollSeconds: number
  zcSnap?: boolean
  separationQuality?: SeparationQuality
  separationEngine?: SeparationEngine
  separationDevice?: SeparationDevice
}

export function loadSettings(): Partial<EzdubSettings> {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    return raw ? (JSON.parse(raw) as Partial<EzdubSettings>) : {}
  } catch {
    return {}
  }
}

export function saveSettings(settings: Partial<EzdubSettings>): void {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY)
    const prev: Partial<EzdubSettings> = raw ? (JSON.parse(raw) as Partial<EzdubSettings>) : {}
    localStorage.setItem(SETTINGS_KEY, JSON.stringify({ ...prev, ...settings }))
  } catch {}
}

export interface ImportMediaResult {
  videoUrl: string
  audioBuffer: AudioBuffer
}

export function ping(): { status: "ok" } | { status: "error" } {
  const supported =
    typeof window !== "undefined" &&
    !!(window.AudioContext || (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext)
  return supported ? { status: "ok" } : { status: "error" }
}

export async function importVideoMedia(file: File): Promise<ImportMediaResult> {
  const videoUrl = URL.createObjectURL(file)
  try {
    const audioBuffer = await decodeAudioFile(await file.arrayBuffer())
    return { videoUrl, audioBuffer }
  } catch (err) {
    URL.revokeObjectURL(videoUrl)
    throw err
  }
}

export function saveProjectFile(state: ProjectState): void {
  try {
    localStorage.setItem(PROJECT_KEY, JSON.stringify(state))
  } catch {}
}

export function readSavedProject(): ProjectState | null {
  try {
    const raw = localStorage.getItem(PROJECT_KEY)
    return raw ? (JSON.parse(raw) as ProjectState) : null
  } catch {
    return null
  }
}

export function clearSavedProjectFile(): void {
  try {
    localStorage.removeItem(PROJECT_KEY)
  } catch {}
}

export async function loadProjectFile(file: File): Promise<ProjectState> {
  const text = await file.text()
  const parsed = JSON.parse(text) as ProjectState
  if (!parsed || parsed.version !== 1 || !Array.isArray(parsed.clips) || !Array.isArray(parsed.characters)) {
    throw new Error("Invalid project file")
  }
  return parsed
}

export interface CompileOptions {
  accompaniment: AudioBuffer
  clips: Clip[]
  takeBuffers: Record<string, AudioBuffer>
  duration: number
  filename: string
  keepOriginalVocals?: boolean
  originalBuffer?: AudioBuffer | null
  vocalsBuffer?: AudioBuffer | null
}

export function collectMixTakes(
  clips: Clip[],
  takeBuffers: Record<string, AudioBuffer>,
  keepOriginalVocals: boolean,
  originalBuffer: AudioBuffer | null,
  vocalsBuffer: AudioBuffer | null = null,
): MixTake[] {
  const takes: MixTake[] = clips
    .filter((c) => takeBuffers[c.id] && c.status !== "empty")
    .map((c) => {
      const buf = takeBuffers[c.id]
      const trimStart = Math.max(0, Math.min(c.takeTrimStart ?? 0, buf.duration))
      const trimEndRaw = c.takeTrimEnd ?? null
      const trimEnd = trimEndRaw === null ? buf.duration : Math.min(trimEndRaw, buf.duration)
      const trimDur = Math.max(0, trimEnd - trimStart)
      return {
        buffer: buf,
        startAt: c.startTime + c.takeOffset / 1000,
        speed: c.takeSpeed,
        gain: c.takeNormalized
          ? vocalMatchedGain(buf, vocalsBuffer ?? originalBuffer, c) || normalizationGain(buf)
          : 1.6,
        bufferOffset: trimStart,
        duration: trimDur,
      }
    })
  if (keepOriginalVocals && originalBuffer) {
    for (const c of clips) {
      if (takeBuffers[c.id]) continue
      const offset = Math.max(0, c.startTime)
      if (offset >= originalBuffer.duration) continue
      const len = Math.min(c.endTime, originalBuffer.duration) - offset
      if (len <= 0) continue
      takes.push({
        buffer: originalBuffer,
        startAt: c.startTime,
        speed: 1,
        gain: 1,
        bufferOffset: offset,
        duration: len,
      })
    }
  }
  return takes
}

export async function newVoiceWav(opts: {
  clips: Clip[]
  takeBuffers: Record<string, AudioBuffer>
  duration: number
  keepOriginalVocals: boolean
  originalBuffer: AudioBuffer | null
  vocalsBuffer?: AudioBuffer | null
}): Promise<Blob> {
  const takes = collectMixTakes(
    opts.clips,
    opts.takeBuffers,
    opts.keepOriginalVocals,
    opts.originalBuffer,
    opts.vocalsBuffer ?? null
  )
  const rendered = await renderDubMix(null, takes, opts.duration)
  return encodeWav(rendered)
}

export function downloadBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const a = document.createElement("a")
  a.href = url
  a.download = filename || "ezdub-export"
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function compileExport(opts: CompileOptions): Promise<void> {
  const takes = collectMixTakes(
    opts.clips,
    opts.takeBuffers,
    opts.keepOriginalVocals ?? false,
    opts.originalBuffer ?? null,
    opts.vocalsBuffer ?? null
  )
  const mixed = await renderDubMix(opts.accompaniment, takes, opts.duration)
  const wav = encodeWav(mixed)
  downloadBlob(wav, opts.filename || "dubbed.wav")
}
