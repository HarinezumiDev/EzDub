export type TranscribeModel = "small" | "medium"
export type TranscribeLanguage = "auto" | "uk" | "en" | "ru"
export type TranscribeDevice = "cpu" | "gpu"

export interface TranscribeOptions {
  model: TranscribeModel
  language: TranscribeLanguage
  /** 0 = auto (up to 6 voices), 1..6 = fixed voice count */
  speakers: number
  device: TranscribeDevice
}

export interface TranscribeSegment {
  start: number
  end: number
  speaker: string
  text: string
}

export interface TranscribeResult {
  language: string
  model: string
  device: string
  speakers: number
  segments: TranscribeSegment[]
}

export type TranscribeJobStatus = "queued" | "running" | "done" | "error"

export interface TranscribeJobStatusJson {
  id: string
  status: TranscribeJobStatus
  progress: number
  stage: string
  options: TranscribeOptions
  error?: string
  language?: string
  speakers?: number
  segments?: number
}

export interface TranscribeCapabilities {
  available: boolean
  reason?: string
  python: string | null
  gpu: boolean
  gpuName?: string
  models: { id: TranscribeModel; label: string; size: string; note: string }[]
  languages: { id: TranscribeLanguage; label: string }[]
  notes?: string
}

export const TRANSCRIBE_MODELS: { id: TranscribeModel; label: string; size: string; note: string }[] = [
  { id: "small", label: "Small", size: "~500 MB", note: "fast — a few × realtime on GTX 1650 Super" },
  { id: "medium", label: "Medium", size: "~1.5 GB", note: "more accurate (better for Ukrainian) — still fits 4 GB in int8" },
]

export const TRANSCRIBE_LANGUAGES: { id: TranscribeLanguage; label: string }[] = [
  { id: "auto", label: "Auto-detect" },
  { id: "uk", label: "Ukrainian" },
  { id: "en", label: "English" },
  { id: "ru", label: "Russian" },
]

export const DEFAULT_TRANSCRIBE_OPTIONS: TranscribeOptions = {
  model: "medium",
  language: "auto",
  speakers: 0,
  device: "gpu",
}
