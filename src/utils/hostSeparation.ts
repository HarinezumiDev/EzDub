"use client"

import type {
  Capabilities,
  JobStatusJson,
  SeparationSelection,
} from "@/lib/separation/types"

const POLL_INTERVAL_MS = 700
const ACTIVE_JOB_KEY = "ezdub.activeSeparationJob"
const REQUEST_TIMEOUT_MS = 15_000

const CAPABILITIES_TIMEOUT_MS = 30_000

async function fetchJson<T>(url: string, init?: RequestInit, timeoutMs: number = REQUEST_TIMEOUT_MS): Promise<T> {
  const ctrl = new AbortController()
  const timer = setTimeout(() => ctrl.abort(), timeoutMs)
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal, cache: "no-store" })
    const text = await res.text()
    let body: unknown = null
    try {
      body = text ? JSON.parse(text) : null
    } catch {
      body = null
    }
    if (!res.ok) {
      const message =
        body && typeof body === "object" && "error" in body && typeof (body as { error: unknown }).error === "string"
          ? (body as { error: string }).error
          : `HTTP ${res.status}`
      throw new Error(message)
    }
    return body as T
  } finally {
    clearTimeout(timer)
  }
}

export async function fetchSeparationCapabilities(): Promise<Capabilities | null> {
  try {
    return await fetchJson<Capabilities>("/api/separate/capabilities", undefined, CAPABILITIES_TIMEOUT_MS)
  } catch {
    return null
  }
}

export interface HostSeparationResult {
  vocals: AudioBuffer
  accompaniment: AudioBuffer
}

export type HostProgressFn = (fraction: number, stage: string) => void

function fileExtension(name: string): string {
  const m = /\.([a-z0-9]{1,8})$/i.exec(name)
  return m ? m[1].toLowerCase() : "bin"
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export interface ActiveSeparationJob {
  jobId: string
  fileName: string
  selection: SeparationSelection
  createdAt: number
}

function storeActiveJob(job: ActiveSeparationJob): void {
  try {
    localStorage.setItem(ACTIVE_JOB_KEY, JSON.stringify(job))
  } catch {  }
}

function clearActiveJob(): void {
  try {
    localStorage.removeItem(ACTIVE_JOB_KEY)
  } catch {  }
}

export function getActiveSeparationJob(): ActiveSeparationJob | null {
  try {
    const raw = localStorage.getItem(ACTIVE_JOB_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as ActiveSeparationJob
    if (!parsed.jobId) return null
    return parsed
  } catch {
    return null
  }
}

export async function fetchActiveJobs(): Promise<JobStatusJson[]> {
  try {
    return await fetchJson<JobStatusJson[]>("/api/separate/jobs", undefined, REQUEST_TIMEOUT_MS)
  } catch {
    return []
  }
}

export async function fetchJobStatus(jobId: string): Promise<JobStatusJson | null> {
  try {
    return await fetchJson<JobStatusJson>(`/api/separate/jobs?id=${encodeURIComponent(jobId)}`)
  } catch {
    return null
  }
}

export async function pollExistingJob(
  jobId: string,
  onProgress: HostProgressFn,
): Promise<HostSeparationResult> {
  let job: JobStatusJson | null = null
  for (;;) {
    job = await fetchJson<JobStatusJson>(`/api/separate/jobs?id=${encodeURIComponent(jobId)}`)
    onProgress(Math.min(0.99, Math.max(0, job.progress)), job.stage || job.status)
    if (job.status === "done") break
    if (job.status === "error") {
      clearActiveJob()
      throw new Error(job.error || "Separation failed on the host.")
    }
    await sleep(POLL_INTERVAL_MS)
  }
  const [vocalsBuf, accompBuf] = await Promise.all([
    fetch(`${`/api/separate/jobs/result?id=${encodeURIComponent(jobId)}`}&stem=vocals`, { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(`Could not download the vocals stem (HTTP ${r.status}).`)
      return r.arrayBuffer()
    }),
    fetch(`${`/api/separate/jobs/result?id=${encodeURIComponent(jobId)}`}&stem=accompaniment`, { cache: "no-store" }).then((r) => {
      if (!r.ok) throw new Error(`Could not download the accompaniment stem (HTTP ${r.status}).`)
      return r.arrayBuffer()
    }),
  ])
  clearActiveJob()
  const ctx = new AudioContext()
  try {
    const [vocals, accompaniment] = await Promise.all([
      ctx.decodeAudioData(vocalsBuf.slice(0)),
      ctx.decodeAudioData(accompBuf.slice(0)),
    ])
    return { vocals, accompaniment }
  } finally {
    void ctx.close().catch(() => {})
  }
}

export async function runHostSeparation(
  file: File,
  selection: SeparationSelection,
  onProgress: HostProgressFn,
): Promise<HostSeparationResult> {
  const form = new FormData()
  form.set("file", file)
  form.set("engine", selection.engine)
  form.set("quality", selection.quality)
  form.set("device", selection.device)
  form.set("ext", fileExtension(file.name))

  const { jobId } = await fetchJson<{ jobId: string }>("/api/separate/jobs", {
    method: "POST",
    body: form,
  })

  storeActiveJob({ jobId, fileName: file.name, selection, createdAt: Date.now() })

  try {
    const { idbPutMedia } = await import("@/utils/idb")
    await idbPutMedia("pendingImportFile", file)

    localStorage.setItem("ezdub.pendingSelection", JSON.stringify(selection))
  } catch {  }

  try {
    const result = await pollExistingJob(jobId, onProgress)

    try {
      const { idbPutMedia: _put } = await import("@/utils/idb")

    } catch {}
    return result
  } catch (err) {
    clearActiveJob()
    throw err
  }
}
