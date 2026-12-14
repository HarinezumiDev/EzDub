"use client"

import type {
  TranscribeCapabilities,
  TranscribeJobStatusJson,
  TranscribeOptions,
  TranscribeResult,
} from "@/lib/transcribe/types"

const POLL_INTERVAL_MS = 1000
const REQUEST_TIMEOUT_MS = 15_000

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

export async function fetchTranscribeCapabilities(): Promise<TranscribeCapabilities | null> {
  try {
    return await fetchJson<TranscribeCapabilities>("/api/transcribe/capabilities", undefined, 30_000)
  } catch {
    return null
  }
}

export type TranscribeProgressFn = (fraction: number, stage: string) => void

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}

export async function runHostTranscription(
  vocalsWav: Blob,
  options: TranscribeOptions,
  onProgress: TranscribeProgressFn,
  signal?: AbortSignal,
): Promise<TranscribeResult> {
  const form = new FormData()
  form.set("file", vocalsWav, "vocals.wav")
  form.set("model", options.model)
  form.set("language", options.language)
  form.set("device", options.device)
  form.set("speakers", String(options.speakers))

  const { jobId } = await fetchJson<{ jobId: string }>("/api/transcribe/jobs", {
    method: "POST",
    body: form,
    signal,
  })

  try {
    for (;;) {
      if (signal?.aborted) throw new Error("Cancelled")
      const job = await fetchJson<TranscribeJobStatusJson>(
        `/api/transcribe/jobs?id=${encodeURIComponent(jobId)}`
      )
      onProgress(Math.min(0.99, Math.max(0, job.progress)), job.stage || job.status)
      if (job.status === "done") break
      if (job.status === "error") throw new Error(job.error || "Transcription failed on the host.")
      await sleep(POLL_INTERVAL_MS)
    }
    return await fetchJson<TranscribeResult>(
      `/api/transcribe/jobs/result?id=${encodeURIComponent(jobId)}`
    )
  } catch (err) {
    try {
      await fetch(`/api/transcribe/jobs?id=${encodeURIComponent(jobId)}`, { method: "DELETE" })
    } catch {
      /* best effort cleanup */
    }
    throw err
  }
}
