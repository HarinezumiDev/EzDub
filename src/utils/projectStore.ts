import type { ProjectState } from "@/store/useStore"

export interface HostProjectSummary {
  id: string
  name: string
  updatedAt: string
  createdAt: string | null
  clipCount: number
  recordedCount: number
  retryCount: number
  takeCount: number
  duration: number | null
  videoName: string | null
  sizeBytes: number
  hasVideo: boolean
  separation: { engine: string; quality: string; device: string } | null
}

export interface HostMeta {
  appVersion: string
  createdAt: number
  duration: number
  videoFileName: string
  separation: { engine: string; quality: string; device: string } | null
}

async function jsonFetch<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init)
  const text = await res.text()
  let parsed: unknown = null
  try {
    parsed = text ? JSON.parse(text) : null
  } catch {

  }
  if (!res.ok) {
    const message =
      parsed && typeof parsed === "object" && "error" in parsed && typeof (parsed as { error: unknown }).error === "string"
        ? (parsed as { error: string }).error
        : `Request failed (${res.status})`
    throw new Error(message)
  }
  return parsed as T
}

export function listHostProjects(): Promise<HostProjectSummary[]> {
  return jsonFetch<{ projects: HostProjectSummary[] }>("/api/projects").then((r) => r.projects)
}

export interface SaveHostProjectArgs {
  id: string
  project: ProjectState
  meta: HostMeta
  video?: Blob | null
  original?: Blob | null
  vocals?: Blob | null
  accomp?: Blob | null
  takes?: { name: string; blob: Blob }[]
}

export async function saveHostProject(args: SaveHostProjectArgs): Promise<HostProjectSummary> {
  const form = new FormData()
  form.set("id", args.id)
  form.set("project", JSON.stringify(args.project))
  form.set("meta", JSON.stringify(args.meta))
  if (args.video) form.set("video", args.video, "video.mp4")
  if (args.original) form.set("original", args.original, "original.wav")
  if (args.vocals) form.set("vocals", args.vocals, "vocals.wav")
  if (args.accomp) form.set("accomp", args.accomp, "accomp.wav")
  for (const t of args.takes ?? []) form.append("takes", t.blob, t.name)
  return jsonFetch<{ project: HostProjectSummary }>("/api/projects", {
    method: "POST",
    body: form,
  }).then((r) => r.project)
}

export function getHostProject(id: string): Promise<{ project: ProjectState; meta: HostMeta | null }> {
  return jsonFetch<{ project: ProjectState; meta: HostMeta | null }>(`/api/projects/${id}`)
}

export function deleteHostProject(id: string): Promise<void> {
  return jsonFetch<{ deleted: string }>(`/api/projects/${id}`, { method: "DELETE" }).then(() => undefined)
}

export function hostMediaUrl(id: string, file: string): string {
  return `/api/projects/${encodeURIComponent(id)}/media/${file
    .split("/")
    .map(encodeURIComponent)
    .join("/")}`
}

export async function fetchHostMediaBlob(id: string, file: string): Promise<Blob> {
  const res = await fetch(hostMediaUrl(id, file))
  if (!res.ok) throw new Error(`Media ${file} not available (${res.status})`)
  return res.blob()
}

export interface ExportCapabilities {
  ffmpeg: boolean
  version: string | null
}

export function getExportCapabilities(): Promise<ExportCapabilities> {
  return jsonFetch<ExportCapabilities>("/api/export/capabilities")
}

export interface HostMp4ExportArgs {
  projectId: string | null
  filename: string
  newVoice: Blob
  accomp?: Blob | null
  video?: Blob | null
  voiceWeight?: number
  musicWeight?: number
}

export async function exportHostMp4(args: HostMp4ExportArgs): Promise<Blob> {
  const form = new FormData()
  if (args.projectId) form.set("projectId", args.projectId)
  form.set("filename", args.filename)
  form.set("newVoice", args.newVoice, "new_voice.wav")
  if (args.accomp) form.set("accomp", args.accomp, "accomp.wav")
  if (args.video) form.set("video", args.video, "video.mp4")
  if (args.voiceWeight !== undefined) form.set("voiceWeight", String(args.voiceWeight))
  if (args.musicWeight !== undefined) form.set("musicWeight", String(args.musicWeight))
  const res = await fetch("/api/export", { method: "POST", body: form })
  if (!res.ok) {
    let message = `Export failed (${res.status})`
    try {
      const parsed = (await res.json()) as { error?: unknown }
      if (typeof parsed.error === "string") message = parsed.error
    } catch {

    }
    throw new Error(message)
  }
  return res.blob()
}
