export type SeparationQuality = "fast" | "balanced" | "high" | "maximum"
export type SeparationDevice = "cpu" | "gpu"
export type SeparationEngine = "builtin" | "demucs" | "ensemble"

export function engineForQuality(quality: SeparationQuality): SeparationEngine {
  if (quality === "high") return "demucs"
  if (quality === "maximum") return "ensemble"
  return "builtin"
}

export interface SeparationSelection {
  engine: SeparationEngine
  quality: SeparationQuality
  device: SeparationDevice
}

export interface LevelInfo {
  id: SeparationQuality
  engine: SeparationEngine
  label: string
  available: boolean

  note?: string
}

export type CudaReason =
  | "ok"
  | "no-gpu"
  | "no-torch"
  | "cpu-build"
  | "driver-lib"
  | "driver-old"
  | "unknown"

export interface CudaDetail {
  reason: CudaReason

  short: string

  fix: string
  torchVersion?: string

  torchCudaBuild?: string | null

  driverVersion?: string
}

export interface Capabilities {

  python: boolean

  pythonSource: "venv" | "path" | null

  demucs: boolean

  ensemble: boolean

  gpu: boolean
  gpuName?: string

  cuda: boolean

  cudaDetail: CudaDetail
  levels: LevelInfo[]

  recommended: SeparationQuality
  notes?: string
}

export interface JobStatusJson {
  id: string
  status: "queued" | "running" | "done" | "error"
  progress: number
  stage: string
  engine: SeparationEngine
  device: SeparationDevice
  quality: SeparationQuality
  error?: string
  stems?: string[]
}

export const QUALITY_LABELS: Record<SeparationQuality, string> = {
  fast: "Fast",
  balanced: "Balanced",
  high: "High",
  maximum: "Maximum",
}

export const QUALITY_ARCH: Record<SeparationQuality, string> = {
  fast: "DSP",
  balanced: "DSP",
  high: "NEURAL",
  maximum: "2× NEURAL",
}

export const QUALITY_TIME_HINTS: Record<SeparationQuality, string> = {
  fast: "seconds",
  balanced: "≈ 5–30 s",
  high: "≈ 20 s–3 min",
  maximum: "≈ 2–15 min",
}
