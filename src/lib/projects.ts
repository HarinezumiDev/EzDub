import { promises as fs } from "fs"
import { createWriteStream, type Dirent } from "node:fs"
import path from "node:path"
import { Readable } from "node:stream"
import { pipeline } from "node:stream/promises"
import { projectFile } from "./runtimePaths"

interface StoredClip {
  id?: unknown
  label?: unknown
  status?: unknown
  [key: string]: unknown
}

interface StoredProject {
  version?: unknown
  name?: unknown
  lastSaved?: unknown
  clips?: unknown
  [key: string]: unknown
}

export interface HostMeta {
  appVersion: string
  createdAt: number
  duration: number
  videoFileName: string
  separation: { engine: string; quality: string; device: string } | null
}

export interface ProjectSummary {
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

export const APP_VERSION = "1.1.0"

export function projectsRoot(): string {

  return projectFile("ezdub-projects")
}

export function isValidProjectId(id: string): boolean {
  return /^prj-[A-Za-z0-9][A-Za-z0-9-]{2,80}$/.test(id)
}

function isValidTakeFileName(name: string): boolean {
  return /^[A-Za-z0-9_-]{1,96}\.wav$/.test(name)
}

export async function ensureProjectsDir(): Promise<string> {
  const root = projectsRoot()
  await fs.mkdir(root, { recursive: true })
  return root
}

export function projectDir(id: string): string {
  if (!isValidProjectId(id)) throw new Error("Invalid project id")
  return path.join(projectsRoot(), id)
}

export function resolveMediaPath(id: string, segments: string[]): string {
  if (segments.length === 1) {
    const f = segments[0]
    if (f === "video.mp4" || f === "vocals.wav" || f === "accomp.wav" || f === "original.wav") {
      return path.join(projectDir(id), f)
    }
  }
  if (segments.length === 2 && segments[0] === "takes" && isValidTakeFileName(segments[1])) {
    return path.join(projectDir(id), "takes", segments[1])
  }
  throw new Error("Invalid media path")
}

async function pathExists(p: string): Promise<boolean> {
  try {
    await fs.stat(p)
    return true
  } catch {
    return false
  }
}

export async function writeStream(filePath: string, source: Blob): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  const nodeStream = Readable.fromWeb(source.stream() as Parameters<typeof Readable.fromWeb>[0])
  await pipeline(nodeStream, createWriteStream(filePath))
}

async function writeJson(filePath: string, value: unknown): Promise<void> {
  const dir = path.dirname(filePath)
  await fs.mkdir(dir, { recursive: true })
  await fs.writeFile(filePath, JSON.stringify(value, null, 2), "utf8")
}

async function readJsonFile<T>(filePath: string): Promise<T | null> {
  try {
    return JSON.parse(await fs.readFile(filePath, "utf8")) as T
  } catch {
    return null
  }
}

function countClips(project: StoredProject | null): {
  clipCount: number
  recordedCount: number
  retryCount: number
} {
  const clips = Array.isArray(project?.clips) ? (project?.clips as StoredClip[]) : []
  return {
    clipCount: clips.length,
    recordedCount: clips.filter((c) => c.status === "recorded").length,
    retryCount: clips.filter((c) => c.status === "retry").length,
  }
}

async function dirSizeBytes(dir: string): Promise<number> {
  let total = 0
  let entries: Dirent[]
  try {
    entries = await fs.readdir(dir, { withFileTypes: true })
  } catch {
    return 0
  }
  for (const e of entries) {
    const p = path.join(dir, e.name)
    if (e.isDirectory()) total += await dirSizeBytes(p)
    else {
      try {
        total += (await fs.stat(p)).size
      } catch {

      }
    }
  }
  return total
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const root = await ensureProjectsDir()
  const entries: Dirent[] = await fs.readdir(root, { withFileTypes: true })
  const summaries: ProjectSummary[] = []
  for (const e of entries) {
    if (!e.isDirectory() || !isValidProjectId(e.name)) continue
    const dir = path.join(root, e.name)
    const project = await readJsonFile<StoredProject>(path.join(dir, "project.json"))
    if (!project) continue
    const meta = await readJsonFile<HostMeta>(path.join(dir, "meta.json"))
    let updatedAt = typeof project.lastSaved === "string" ? project.lastSaved : ""
    try {
      const st = await fs.stat(path.join(dir, "project.json"))
      const fileIso = st.mtime.toISOString()
      if (fileIso > updatedAt) updatedAt = fileIso
    } catch {

    }
    let takeCount = 0
    try {
      takeCount = (await fs.readdir(path.join(dir, "takes"))).filter((f) => f.endsWith(".wav")).length
    } catch {

    }
    const hasVideo = await pathExists(path.join(dir, "video.mp4"))
    summaries.push({
      id: e.name,
      name: typeof project.name === "string" && project.name ? project.name : "Untitled Project",
      updatedAt: updatedAt || new Date().toISOString(),
      createdAt:
        meta && typeof meta.createdAt === "number" && meta.createdAt > 0
          ? new Date(meta.createdAt).toISOString()
          : null,
      ...countClips(project),
      takeCount,
      duration: meta && typeof meta.duration === "number" && meta.duration > 0 ? meta.duration : null,
      videoName: meta && typeof meta.videoFileName === "string" ? meta.videoFileName : null,
      sizeBytes: await dirSizeBytes(dir),
      hasVideo,
      separation: meta?.separation ?? null,
    })
  }
  summaries.sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
  return summaries
}

export interface SaveProjectArgs {
  id: string
  project: unknown
  meta: unknown
  video?: Blob | null
  original?: Blob | null
  vocals?: Blob | null
  accomp?: Blob | null
  takes?: File[]
}

export async function saveProject(args: SaveProjectArgs): Promise<ProjectSummary> {
  const { id, project, meta } = args
  if (!isValidProjectId(id)) throw new Error("Invalid project id")
  const dir = projectDir(id)
  await fs.mkdir(path.join(dir, "takes"), { recursive: true })
  await writeJson(path.join(dir, "project.json"), project)
  if (meta) await writeJson(path.join(dir, "meta.json"), meta)
  if (args.video) await writeStream(path.join(dir, "video.mp4"), args.video)
  if (args.original) await writeStream(path.join(dir, "original.wav"), args.original)
  if (args.vocals) await writeStream(path.join(dir, "vocals.wav"), args.vocals)
  if (args.accomp) await writeStream(path.join(dir, "accomp.wav"), args.accomp)
  for (const take of args.takes ?? []) {
    if (!isValidTakeFileName(take.name)) continue
    await writeStream(path.join(dir, "takes", take.name), take)
  }
  const summaries = await listProjects()
  const summary = summaries.find((s) => s.id === id)
  if (!summary) throw new Error("Project save failed verification")
  return summary
}

export async function readProject(id: string): Promise<{
  project: StoredProject
  meta: HostMeta | null
} | null> {
  if (!isValidProjectId(id)) return null
  const dir = projectDir(id)
  const project = await readJsonFile<StoredProject>(path.join(dir, "project.json"))
  if (!project) return null
  const meta = await readJsonFile<HostMeta>(path.join(dir, "meta.json"))
  return { project, meta }
}

export async function deleteProject(id: string): Promise<boolean> {
  if (!isValidProjectId(id)) return false
  const dir = projectDir(id)
  if (!(await pathExists(path.join(dir, "project.json")))) return false
  await fs.rm(dir, { recursive: true, force: true })
  return true
}
