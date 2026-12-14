import { create } from "zustand"
import type {
  SeparationDevice,
  SeparationEngine,
  SeparationQuality,
  SeparationSelection,
} from "@/lib/separation/types"
import { engineForQuality } from "@/lib/separation/types"
import {
  runHostSeparation,
  pollExistingJob,
  getActiveSeparationJob,
  fetchActiveJobs,
  fetchJobStatus,
} from "@/utils/hostSeparation"
import {
  clampMixGain,
  clearSavedProjectFile,
  compileExport,
  DEFAULT_MUSIC_GAIN,
  DEFAULT_VOICE_GAIN,
  downloadBlob,
  importVideoMedia,
  loadProjectFile,
  loadSettings,
  newVoiceWav,
  saveProjectFile,
  saveSettings,
} from "@/utils/ipc"
import {
  deleteHostProject as deleteHostProjectApi,
  exportHostMp4,
  fetchHostMediaBlob,
  getHostProject,
  listHostProjects,
  saveHostProject,
  type HostMeta,
  type HostProjectSummary,
} from "@/utils/projectStore"
import { applyPreamp, decodeBlob, encodeWav, findZeroCrossing } from "@/utils/audio"
import type {
  TranscribeCapabilities,
  TranscribeOptions,
  TranscribeResult,
} from "@/lib/transcribe/types"
import { detectSpeechSegments, type SpeechSegment } from "@/utils/vad"
import { takeRecorder } from "@/utils/recorder"
import { media, playTake, restartAudioIfPlaying, scheduleAudio, seekTo, stopAudio, stopTake } from "@/utils/playback"
import { buildCsv, buildSrt, downloadText, sanitizeProjectName } from "@/utils/scriptExport"
import {
  idbClearAll,
  idbClearTakes,
  idbDeleteTake,
  idbGetAllTakes,
  idbGetMedia,
  idbGetProject,
  idbGetTakeKeys,
  idbPutMedia,
  idbPutProject,
  idbPutTake,
} from "@/utils/idb"

export type ClipStatus = "empty" | "recorded" | "retry"

export type SoloTarget = { clipId: string; fromMs: number } | null

export interface Character {
  id: string
  name: string
  color: string
}

export const MAX_TRACKS = 8

export interface Clip {
  id: string
  label: string
  characterId: string | null
  track: number
  startTime: number
  endTime: number
  takePath: string | null
  takeOffset: number
  takeSpeed: number
  takeNormalized: boolean
  status: ClipStatus

  script: string

  note: string

  takeTrimStart: number
  takeTrimEnd: number | null
}

export interface ProjectState {
  version: 1
  name: string
  videoPath: string
  vocalsPath: string
  accompPath: string
  characters: Character[]
  clips: Clip[]
  lastSaved: string
}

export type SnapValue = "off" | 0.25 | 0.5 | 1

export interface Toast {
  id: string
  kind: "error" | "info"
  message: string
}

export type MonitorMode = "dub" | "original"

export type DetectedSegment = SpeechSegment

export interface ProjectDocSnapshot {
  name: string
  characters: Character[]
  clips: Clip[]
}

const HISTORY_LIMIT = 50
const COALESCE_MS = 700

let lastHistoryKey: string | null = null
let lastHistoryPush = 0

function snapshotOf(p: ProjectState): ProjectDocSnapshot {
  return {
    name: p.name,
    characters: p.characters.map((c) => ({ ...c })),
    clips: p.clips.map((c) => ({ ...c })),
  }
}

function pushHistory(key: string | null) {
  const now = Date.now()
  if (key !== null && key === lastHistoryKey && now - lastHistoryPush < COALESCE_MS) {
    lastHistoryPush = now
    return
  }
  lastHistoryKey = key
  lastHistoryPush = now
  const s = useStore.getState()
  useStore.setState({
    past: [...s.past, snapshotOf(s.project)].slice(-HISTORY_LIMIT),
    future: [],
  })
}

function resetHistory() {
  lastHistoryKey = null
  lastHistoryPush = 0
  const s = useStore.getState()
  if (s.past.length > 0 || s.future.length > 0) useStore.setState({ past: [], future: [] })
}

function reconcileTakePersistence(s: EzdubState) {
  for (const clip of s.project.clips) {
    const buffer = s.takeBuffers[clip.id]
    if (buffer) void idbPutTake(clip.id, encodeWav(buffer)).catch(() => {})
  }
}

export interface SavedSessionInfo {
  name: string
  videoName: string
  clipCount: number
  takeCount: number
  lastSaved: string

  recordedCount: number
  retryCount: number
}

function uid(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `id-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`
}

function nextClipLabel(clips: Clip[], sourceLabel: string): string {
  const m = /^Clip\s+(\d+)$/.exec(sourceLabel)
  if (m) {
    const n = parseInt(m[1], 10) + 1

    let label = `Clip ${String(n).padStart(2, "0")}`
    let i = n + 1
    while (clips.some((c) => c.label === label)) {
      label = `Clip ${String(i).padStart(2, "0")}`
      i++
    }
    return label
  }

  return clips.some((c) => c.label === `${sourceLabel} b`) ? `${sourceLabel} c` : `${sourceLabel} b`
}

export function clampClipRange(
  clips: Clip[],
  excludeId: string | null,
  start: number,
  end: number,
  track = 0
): { start: number; end: number } | null {
  let s = Math.max(0, start)
  let e = end
  const others = clips.filter((c) => c.id !== excludeId && (c.track ?? 0) === track)
  for (let pass = 0; pass < 4; pass++) {
    let changed = false
    for (const c of others) {
      if (e > c.startTime + 0.001 && s < c.endTime - 0.001) {

        if ((s + e) / 2 < (c.startTime + c.endTime) / 2) e = c.startTime
        else s = c.endTime
        changed = true
      }
    }
    if (!changed) break
  }
  if (e - s < 0.05) return null
  return { start: s, end: e }
}

/** Smallest track (0..MAX_TRACKS-1) where [start,end) overlaps nothing. */
export function firstFreeTrack(
  clips: Pick<Clip, "id" | "track" | "startTime" | "endTime">[],
  excludeId: string | null,
  start: number,
  end: number
): number | null {
  for (let t = 0; t < MAX_TRACKS; t++) {
    const blocked = clips.some(
      (c) =>
        c.id !== excludeId &&
        (c.track ?? 0) === t &&
        end > c.startTime + 0.001 &&
        start < c.endTime - 0.001
    )
    if (!blocked) return t
  }
  return null
}

/** All track indices worth rendering: every used one + the active target. */
export function laneTracks(clips: Clip[], activeTrack: number): number[] {
  const max = Math.max(activeTrack, ...clips.map((c) => c.track ?? 0), 0)
  return Array.from({ length: Math.min(max + 1, MAX_TRACKS) }, (_, i) => i)
}

async function persistSessionMedia(
  file: File,
  original: AudioBuffer,
  vocals: AudioBuffer,
  accomp: AudioBuffer
): Promise<void> {
  try {
    await idbClearTakes()
    await Promise.all([
      idbPutMedia("video", file),
      idbPutMedia("original", encodeWav(original)),
      idbPutMedia("vocals", encodeWav(vocals)),
      idbPutMedia("accomp", encodeWav(accomp)),
    ])
  } catch {

  }
}

const ACTIVE_PROJECT_KEY = "ezdub.activeProjectId"
const HOST_APP_VERSION = "1.1.0"

let hostMediaUploaded = { video: false, original: false, vocals: false, accomp: false }
const hostSyncedTakeIds = new Set<string>()
let hostSaveChain: Promise<void> = Promise.resolve()
let hostSavePending = 0
let transcribeAbort: AbortController | null = null
let activeProjectCreatedAt: number | null = null
let hostSaveErrorNotified = false

function readStoredActiveProjectId(): string | null {
  try {
    return localStorage.getItem(ACTIVE_PROJECT_KEY)
  } catch {
    return null
  }
}

function storeActiveProjectId(id: string | null): void {
  try {
    if (id) localStorage.setItem(ACTIVE_PROJECT_KEY, id)
    else localStorage.removeItem(ACTIVE_PROJECT_KEY)
  } catch {

  }
}

function resetHostSyncState(): void {
  hostMediaUploaded = { video: false, original: false, vocals: false, accomp: false }
  hostSyncedTakeIds.clear()
  activeProjectCreatedAt = null
  hostSaveErrorNotified = false
  storeActiveProjectId(null)
}

function markTakeDirty(clipId: string): void {
  hostSyncedTakeIds.delete(clipId)
}

function initialProject(): ProjectState {
  return {
    version: 1,
    name: "Untitled Project",
    videoPath: "",
    vocalsPath: "",
    accompPath: "",
    characters: [],
    clips: [],
    lastSaved: "",
  }
}

export const ZOOM_STEPS = [1, 2, 4, 8, 16] as const
export const CHARACTER_COLORS = ["#ff6b6b", "#ffd93d", "#6bcb77", "#4d96ff", "#c77dff", "#ff9f43"]

export const PREROLL_OPTIONS = [1, 1.5, 2, 3, 5] as const
export const DEFAULT_PREROLL_SECONDS = 1.5

interface EzdubState {

  project: ProjectState

  videoUrl: string | null
  videoFile: File | null
  videoDuration: number
  originalBuffer: AudioBuffer | null
  vocalsBuffer: AudioBuffer | null
  accompBuffer: AudioBuffer | null
  takeBuffers: Record<string, AudioBuffer>

  selectedClipId: string | null
  selectedClipIds: string[]
  characterFilter: string
  zoom: number
  snap: SnapValue
  playing: boolean
  loopEnabled: boolean
  recording: boolean
  recordingClipId: string | null
  inputLevel: number

  prerollActive: boolean
  prerollClipId: string | null
  countdown: number | null

  prerollSeconds: number

  solo: SoloTarget
  importing: boolean

  pendingImportFile: File | null
  importStage: string | null
  importProgress: number | null

  separationQuality: SeparationQuality

  separationEngine: SeparationEngine | null
  separationDevice: SeparationDevice | null

  voiceGain: number
  musicGain: number
  setVoiceGain(v: number): void
  setMusicGain(v: number): void
  resetMixGains(): void

  scriptDialogOpen: boolean
  restoring: boolean
  savedSession: SavedSessionInfo | null
  monitorMode: MonitorMode
  helpOpen: boolean
  detectOpen: boolean
  detectedSegments: DetectedSegment[] | null

  statsOpen: boolean

  trimDialogOpen: boolean

  zcSnap: boolean
  past: ProjectDocSnapshot[]
  future: ProjectDocSnapshot[]
  exportModalOpen: boolean
  exporting: boolean
  exportNotice: string | null

  dirty: boolean
  takesSinceSave: number

  toasts: Toast[]

  setProjectName(name: string): void
  selectClip(id: string | null): void
  toggleClipSelected(id: string): void
  selectAllClips(): void
  clearClipSelection(): void
  deleteClips(ids: string[]): void
  deleteSelectedClips(): void
  setCharacterFilter(id: string): void
  addCharacter(name: string, color: string): void
  deleteCharacter(id: string): void
  deleteAllCharacters(): void
  assignCharacter(clipId: string, characterId: string | null): void
  createClip(start: number, end: number, track?: number): void
  createClipAtPlayhead(): void
  activeTrack: number
  setActiveTrack(n: number): void
  moveClipsToTrack(ids: string[], track: number): void
  updateClip(id: string, patch: Partial<Clip>): void
  deleteClip(id: string): void
  nudgeTake(direction: -1 | 1): void

  nudgeTrim(which: "start" | "end", dir: 1 | -1): void

  toggleRetryFlag(id?: string): void
  setZoom(z: number): void
  setSnap(s: SnapValue): void
  toggleLoop(): void
  setPlaying(p: boolean): void
  setMonitorMode(m: MonitorMode): void
  setHelpOpen(open: boolean): void
  setStatsOpen(open: boolean): void

  setTrimDialogOpen(open: boolean): void

  setZcSnap(on: boolean): void

  setTakeTrim(id: string, start: number, end: number): void

  jumpToNextTakeNeeded(): void
  undo(): void
  redo(): void
  openDetect(): void
  setDetectOpen(open: boolean): void
  createDetectedClips(segments: DetectedSegment[], assignTo: string | null): void
  transcribeOpen: boolean
  transcribeCaps: TranscribeCapabilities | null
  transcribeBusy: boolean
  transcribeProgress: number | null
  transcribeStage: string | null
  transcribeResult: TranscribeResult | null
  transcribeError: string | null
  setTranscribeOpen(open: boolean): void
  fetchTranscribeCaps(): Promise<void>
  startTranscription(options: TranscribeOptions): Promise<void>
  cancelTranscription(): void
  clearTranscribeResult(): void
  applyTranscription(input: {
    mode: "create" | "fill"
    speakerCharacter: Record<string, string>
    speakerNames: Record<string, string>
  }): void
  setExportModalOpen(open: boolean): void
  pushToast(kind: "error" | "info", message: string): void
  dismissToast(id: string): void

  startPreroll(): void
  setCountdown(n: number | null): void
  cancelPreroll(): void
  beginTakeCapture(): Promise<void>
  setPrerollSeconds(seconds: number): void
  initSettings(): void

  exportScript(kind: "srt" | "csv"): void

  soloTake(clipId: string): void
  stopSolo(): void

  splitClip(id: string, atTime: number): void

  mergeClipWithNext(id: string): void

  clearTake(id: string): void

  resetTakeTrim(id: string): void

  requestImport(file: File): void
  confirmImport(selection: SeparationSelection): void
  cancelImport(): void
  importVideoFile(file: File, selection: SeparationSelection): Promise<void>
  saveProject(): void
  openProjectFile(file: File): Promise<void>
  checkSavedSession(): Promise<void>
  restoreSession(): Promise<void>
  discardSavedSession(): Promise<void>
  startRecording(): Promise<void>
  stopRecording(): void
  runExport(filename: string, opts?: { keepOriginalVocals?: boolean; format?: "wav" | "mp4" }): Promise<void>

  setScriptDialogOpen(open: boolean): void
  setClipScript(id: string, text: string): void

  activeProjectId: string | null

  hostSaving: boolean

  hostSavedAt: string | null
  projectsBrowserOpen: boolean
  projectsList: HostProjectSummary[] | null
  projectsLoading: boolean
  projectsError: string | null

  loadingProjectId: string | null

  deletingProjectId: string | null
  openProjectsBrowser(): void
  closeProjectsBrowser(): void
  refreshProjectsList(): Promise<HostProjectSummary[]>

  saveProjectToHost(): Promise<boolean>
  loadProjectFromHost(id: string): Promise<void>
  deleteHostProjectById(id: string): Promise<void>
  resumeActiveSeparation(): Promise<void>
}

export const useStore = create<EzdubState>()((set, get) => ({
  project: initialProject(),
  videoUrl: null,
  videoFile: null,
  videoDuration: 0,
  originalBuffer: null,
  vocalsBuffer: null,
  accompBuffer: null,
  takeBuffers: {},
  selectedClipId: null,
  selectedClipIds: [],
  activeTrack: 0,
  characterFilter: "all",
  zoom: 1,
  snap: 0.5,
  playing: false,
  loopEnabled: false,
  recording: false,
  recordingClipId: null,
  inputLevel: 0,
  prerollActive: false,
  prerollClipId: null,
  countdown: null,
  prerollSeconds: DEFAULT_PREROLL_SECONDS,
  solo: null,
  importing: false,
  pendingImportFile: null,
  importStage: null,
  importProgress: null,
  separationQuality: "fast",
  separationEngine: null,
  separationDevice: null,
  voiceGain: DEFAULT_VOICE_GAIN,
  musicGain: DEFAULT_MUSIC_GAIN,
  scriptDialogOpen: false,
  restoring: false,
  savedSession: null,
  monitorMode: "dub",
  helpOpen: false,
  detectOpen: false,
  detectedSegments: null,
  transcribeOpen: false,
  transcribeCaps: null,
  transcribeBusy: false,
  transcribeProgress: null,
  transcribeStage: null,
  transcribeResult: null,
  transcribeError: null,
  statsOpen: false,
  trimDialogOpen: false,
  zcSnap: false,
  past: [],
  future: [],
  exportModalOpen: false,
  exporting: false,
  exportNotice: null,
  dirty: false,
  takesSinceSave: 0,
  toasts: [],

  activeProjectId: null,
  hostSaving: false,
  hostSavedAt: null,
  projectsBrowserOpen: false,
  projectsList: null,
  projectsLoading: false,
  projectsError: null,
  loadingProjectId: null,
  deletingProjectId: null,

  setProjectName: (name) => {
    if (!name.trim()) return
    pushHistory(null)
    set((s) => ({ project: { ...s.project, name: name.trim() }, dirty: true }))
  },

  selectClip: (id) => set({ selectedClipId: id, selectedClipIds: id ? [id] : [] }),

  toggleClipSelected: (id) => {
    const s = get()
    const has = s.selectedClipIds.includes(id)
    const next = has ? s.selectedClipIds.filter((x) => x !== id) : [...s.selectedClipIds, id]
    set({
      selectedClipIds: next,
      selectedClipId: next.length === 0 ? null : next.includes(s.selectedClipId ?? "") ? s.selectedClipId : next[next.length - 1],
    })
  },

  selectAllClips: () => {
    const s = get()
    const visible = s.project.clips.filter(
      (c) => s.characterFilter === "all" || c.characterId === s.characterFilter
    )
    const ids = visible.map((c) => c.id)
    set({
      selectedClipIds: ids,
      selectedClipId: ids.length === 0 ? null : (s.selectedClipId && ids.includes(s.selectedClipId) ? s.selectedClipId : ids[0]),
    })
  },

  clearClipSelection: () => set({ selectedClipId: null, selectedClipIds: [] }),

  deleteClips: (ids) => {
    const s = get()
    const set_ids = new Set(ids)
    const doomed = s.project.clips.filter((c) => set_ids.has(c.id))
    if (doomed.length === 0) return
    for (const clip of doomed) {
      if (clip.takePath) {
        try {
          URL.revokeObjectURL(clip.takePath)
        } catch {}
      }
      void idbDeleteTake(clip.id).catch(() => {})
    }
    pushHistory(null)
    const nextBuffers = { ...s.takeBuffers }
    for (const clip of doomed) delete nextBuffers[clip.id]
    const remaining = s.project.clips.filter((c) => !set_ids.has(c.id))
    const nextSelected = s.selectedClipIds.filter((id) => !set_ids.has(id))
    set({
      project: { ...s.project, clips: remaining },
      selectedClipIds: nextSelected,
      selectedClipId:
        s.selectedClipId && !set_ids.has(s.selectedClipId)
          ? s.selectedClipId
          : (nextSelected.length > 0 ? nextSelected[nextSelected.length - 1] : null),
      takeBuffers: nextBuffers,
      dirty: true,
    })
    get().pushToast("info", `Deleted ${doomed.length} clip${doomed.length === 1 ? "" : "s"}.`)
  },

  deleteSelectedClips: () => {
    const s = get()
    if (s.selectedClipIds.length === 0) {
      get().pushToast("info", "Nothing selected — Ctrl+click clips to multi-select.")
      return
    }
    get().deleteClips(s.selectedClipIds)
  },

  setCharacterFilter: (id) => set({ characterFilter: id }),

  addCharacter: (name, color) => {
    if (!name.trim()) return
    pushHistory(null)
    set((s) => ({
      project: {
        ...s.project,
        characters: [...s.project.characters, { id: uid(), name: name.trim(), color }],
      },
      dirty: true,
    }))
  },

  deleteCharacter: (id) => {
    const s = get()
    const char = s.project.characters.find((c) => c.id === id)
    if (!char) return
    pushHistory(null)
    const affected = s.project.clips.filter((c) => c.characterId === id).length
    set((st) => ({
      project: {
        ...st.project,
        characters: st.project.characters.filter((c) => c.id !== id),
        clips: st.project.clips.map((c) => (c.characterId === id ? { ...c, characterId: null } : c)),
      },
      characterFilter: st.characterFilter === id ? "all" : st.characterFilter,
      dirty: true,
    }))
    get().pushToast(
      "info",
      affected > 0
        ? `Deleted “${char.name}” — ${affected} clip${affected === 1 ? "" : "s"} unassigned.`
        : `Deleted “${char.name}”.`
    )
  },

  deleteAllCharacters: () => {
    const s = get()
    if (s.project.characters.length === 0) {
      get().pushToast("info", "No characters to delete.")
      return
    }
    pushHistory(null)
    set((st) => ({
      project: {
        ...st.project,
        characters: [],
        clips: st.project.clips.map((c) => ({ ...c, characterId: null })),
      },
      characterFilter: "all",
      dirty: true,
    }))
    get().pushToast("info", `Deleted all characters (${s.project.characters.length}) — clips unassigned.`)
  },

  assignCharacter: (clipId, characterId) => {
    pushHistory(null)
    set((s) => ({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => (c.id === clipId ? { ...c, characterId } : c)),
      },
      dirty: true,
    }))
  },

  createClip: (start, end, track) => {
    const s = get()
    const rawStart = Math.max(0, Math.min(start, end))
    const rawEnd = Math.max(start, end)
    if (rawEnd - rawStart < 0.05) return
    const lane = Math.max(0, Math.min(track ?? s.activeTrack, MAX_TRACKS - 1))

    const range = clampClipRange(s.project.clips, null, rawStart, rawEnd, lane)
    if (!range) {
      get().pushToast("info", `Track ${lane + 1} is occupied here — pick another track or an empty region.`)
      return
    }
    pushHistory(null)
    const startTime = range.start
    const endTime = range.end
    const n = s.project.clips.length + 1
    const clip: Clip = {
      id: uid(),
      label: `Clip ${String(n).padStart(2, "0")}`,

      characterId: s.characterFilter !== "all" ? s.characterFilter : null,
      track: lane,
      startTime,
      endTime,
      takePath: null,
      takeOffset: 0,
      takeSpeed: 1,
      takeNormalized: false,
      status: "empty",
      script: "",
      note: "",
      takeTrimStart: 0,
      takeTrimEnd: null,
    }
    set({
      project: { ...s.project, clips: [...s.project.clips, clip] },
      selectedClipId: clip.id,
      selectedClipIds: [clip.id],
      dirty: true,
    })
  },

  createClipAtPlayhead: () => {
    const s = get()
    if (!s.videoUrl) {
      get().pushToast("info", "Import a video first.")
      return
    }
    const t = media.videoEl?.currentTime ?? 0
    const duration = Math.max(s.videoDuration, t + 0.05)
    // Manual 2s clip at the playhead — shrink it to fit the free gap on the active track.
    let end = Math.min(t + 2, duration)
    const nextStart = s.project.clips
      .filter((c) => (c.track ?? 0) === s.activeTrack && c.startTime >= t - 0.001)
      .sort((a, b) => a.startTime - b.startTime)[0]?.startTime
    if (nextStart !== undefined) end = Math.min(end, nextStart)
    if (end - t < 0.05) {
      get().pushToast("info", `Track ${s.activeTrack + 1} is occupied at the playhead — switch tracks or move along.`)
      return
    }
    get().createClip(t, end)
  },

  setActiveTrack: (n) => {
    const lane = Math.max(0, Math.min(Math.round(n), MAX_TRACKS - 1))
    if (lane !== get().activeTrack) set({ activeTrack: lane })
  },

  moveClipsToTrack: (ids, track) => {
    const s = get()
    const lane = Math.max(0, Math.min(Math.round(track), MAX_TRACKS - 1))
    const targets = s.project.clips.filter((c) => ids.includes(c.id))
    if (targets.length === 0) return
    pushHistory(null)
    let moved = 0
    let skipped = 0
    // Validate against the final layout: move one by one onto a working copy.
    let working = [...s.project.clips]
    for (const clip of [...targets].sort((a, b) => a.startTime - b.startTime)) {
      if ((clip.track ?? 0) === lane) continue
      const range = clampClipRange(working, clip.id, clip.startTime, clip.endTime, lane)
      if (!range || range.start !== clip.startTime || range.end !== clip.endTime) {
        skipped++
        continue
      }
      working = working.map((c) => (c.id === clip.id ? { ...c, track: lane } : c))
      moved++
    }
    set({
      project: { ...s.project, clips: working },
      activeTrack: lane,
      dirty: true,
    })
    if (moved > 0) {
      get().pushToast("info", `Moved ${moved} clip${moved === 1 ? "" : "s"} to track ${lane + 1}${skipped > 0 ? ` — ${skipped} blocked` : ""}.`)
    } else {
      get().pushToast("info", `Track ${lane + 1} is occupied there — nothing moved.`)
    }
  },

  updateClip: (id, patch) => {

    pushHistory(`update:${id}`)
    set((s) => ({
      project: { ...s.project, clips: s.project.clips.map((c) => (c.id === id ? { ...c, ...patch } : c)) },
      dirty: true,
    }))
  },

  deleteClip: (id) => {
    get().deleteClips([id])
  },

  nudgeTake: (direction) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
    if (!clip || !s.takeBuffers[clip.id] || s.snap === "off") return
    const delta = s.snap * 1000 * direction

    pushHistory(`nudge:${clip.id}`)
    set({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => (c.id === clip.id ? { ...c, takeOffset: c.takeOffset + delta } : c)),
      },
      dirty: true,
    })
  },

  nudgeTrim: (which, dir) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
    const buf = clip ? s.takeBuffers[clip.id] : undefined
    if (!clip || !buf) {
      get().pushToast("info", "Select a clip with a recorded take to trim.")
      return
    }
    const dur = buf.duration
    const step = 0.01
    const start0 = Math.max(0, Math.min(clip.takeTrimStart, dur))
    const end0Raw = clip.takeTrimEnd ?? null
    const end0 = end0Raw === null ? dur : Math.min(end0Raw, dur)

    let nextStart = start0
    let nextEnd = end0
    if (which === "start") {

      let v = Math.round((start0 + dir * step) / step) * step
      if (s.zcSnap) {
        const zc = findZeroCrossing(buf, v)
        if (zc !== null) v = zc
      }
      nextStart = Math.max(0, Math.min(v, end0 - 0.05))
    } else {

      if (dir === -1 && end0Raw === null) return

      let v = Math.round((end0 - dir * step) / step) * step
      if (s.zcSnap) {
        const zc = findZeroCrossing(buf, v)
        if (zc !== null) v = zc
      }
      nextEnd = Math.max(start0 + 0.05, Math.min(v, dur))
    }
    const nextEndStored = nextEnd >= dur - 0.005 ? null : nextEnd
    if (nextStart === clip.takeTrimStart && nextEndStored === clip.takeTrimEnd) return
    pushHistory(`trim:${clip.id}`)
    set((st) => ({
      project: {
        ...st.project,
        clips: st.project.clips.map((c) =>
          c.id === clip.id ? { ...c, takeTrimStart: nextStart, takeTrimEnd: nextEndStored } : c
        ),
      },
      dirty: true,
    }))
  },

  toggleRetryFlag: (id) => {
    const s = get()
    const clipId = id ?? s.selectedClipId
    const clip = clipId ? s.project.clips.find((c) => c.id === clipId) : undefined
    if (!clip) return
    if (clip.status === "empty") {
      get().pushToast("info", "Record a take first — nothing to flag yet.")
      return
    }
    const nextStatus = clip.status === "retry" ? "recorded" : "retry"
    pushHistory(`status:${clip.id}`)
    set((st) => ({
      project: {
        ...st.project,
        clips: st.project.clips.map((c) => (c.id === clip.id ? { ...c, status: nextStatus } : c)),
      },
      dirty: true,
    }))
    get().pushToast(
      "info",
      nextStatus === "retry" ? `${clip.label} — flagged for retry.` : `${clip.label} — take approved.`
    )
  },

  setVoiceGain: (v) => {
    const gain = clampMixGain(v)
    set({ voiceGain: gain })
    saveSettings({ voiceGain: gain })
    restartAudioIfPlaying()
  },

  setMusicGain: (v) => {
    const gain = clampMixGain(v)
    set({ musicGain: gain })
    saveSettings({ musicGain: gain })
    restartAudioIfPlaying()
  },

  resetMixGains: () => {
    set({ voiceGain: DEFAULT_VOICE_GAIN, musicGain: DEFAULT_MUSIC_GAIN })
    saveSettings({ voiceGain: DEFAULT_VOICE_GAIN, musicGain: DEFAULT_MUSIC_GAIN })
    restartAudioIfPlaying()
  },

  setZoom: (z) => set({ zoom: z }),

  setSnap: (sn) => set({ snap: sn }),

  toggleLoop: () => set((s) => ({ loopEnabled: !s.loopEnabled })),

  setPlaying: (p) => set({ playing: p }),

  setMonitorMode: (m) => set({ monitorMode: m }),

  setHelpOpen: (open) => set({ helpOpen: open }),

  setStatsOpen: (open) => set({ statsOpen: open }),

  setTrimDialogOpen: (open) => set({ trimDialogOpen: open }),

  setZcSnap: (on) => {
    set({ zcSnap: on })
    saveSettings({ zcSnap: on })
  },

  setTakeTrim: (id, start, end) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    const buf = s.takeBuffers[id]
    if (!clip || !buf) return
    const dur = buf.duration
    const s0 = Math.max(0, Math.min(start, dur))
    const e0 = Math.max(s0 + 0.05, Math.min(end, dur))
    const nextEnd = e0 >= dur - 0.005 ? null : e0
    if (s0 === clip.takeTrimStart && nextEnd === clip.takeTrimEnd) return
    pushHistory(`trim:${id}`)
    set((st) => ({
      project: {
        ...st.project,
        clips: st.project.clips.map((c) =>
          c.id === id ? { ...c, takeTrimStart: s0, takeTrimEnd: nextEnd } : c
        ),
      },
      dirty: true,
    }))
  },

  jumpToNextTakeNeeded: () => {
    const s = get()
    const sorted = [...s.project.clips].sort((a, b) => a.startTime - b.startTime)
    if (sorted.length === 0) {
      get().pushToast("info", "No clips yet — create or detect clips first.")
      return
    }
    const idx = sorted.findIndex((c) => c.id === s.selectedClipId)
    let from = idx >= 0 ? idx + 1 : 0
    for (let pass = 0; pass < 2; pass++) {
      for (let i = from; i < sorted.length; i++) {
        const clip = sorted[i]
        if (clip.status === "recorded") continue
        get().selectClip(clip.id)
        seekTo(clip.startTime)
        get().pushToast(
          "info",
          `${clip.label} — ${clip.status === "retry" ? "flagged for retry" : "no take yet"}.`
        )
        return
      }
      from = 0
    }
    get().pushToast("info", "All clips have approved takes.")
  },

  undo: () => {
    const s = get()
    if (s.past.length === 0) return
    lastHistoryKey = null
    const prev = s.past[s.past.length - 1]
    set({
      project: { ...s.project, name: prev.name, characters: prev.characters, clips: prev.clips },
      past: s.past.slice(0, -1),
      future: [snapshotOf(s.project), ...s.future].slice(0, HISTORY_LIMIT),
      selectedClipId: prev.clips.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      selectedClipIds: s.selectedClipIds.filter((id) => prev.clips.some((c) => c.id === id)),
      dirty: true,
    })
    reconcileTakePersistence(get())
  },

  redo: () => {
    const s = get()
    if (s.future.length === 0) return
    lastHistoryKey = null
    const next = s.future[0]
    set({
      project: { ...s.project, name: next.name, characters: next.characters, clips: next.clips },
      past: [...s.past, snapshotOf(s.project)].slice(-HISTORY_LIMIT),
      future: s.future.slice(1),
      selectedClipId: next.clips.some((c) => c.id === s.selectedClipId) ? s.selectedClipId : null,
      selectedClipIds: s.selectedClipIds.filter((id) => next.clips.some((c) => c.id === id)),
      dirty: true,
    })
    reconcileTakePersistence(get())
  },

  openDetect: () => {
    const s = get()
    if (!s.vocalsBuffer) {
      get().pushToast("info", "Import a video first — detection needs the vocals track.")
      return
    }
    if (!s.detectedSegments) {
      try {
        const segments = detectSpeechSegments(s.vocalsBuffer)
        set({ detectedSegments: segments, detectOpen: true })
        if (segments.length === 0) {
          get().pushToast("info", "No speech segments detected in the vocals track.")
        }
      } catch {
        get().pushToast("error", "Speech detection failed on this audio.")
      }
    } else {
      set({ detectOpen: true })
    }
  },

  setDetectOpen: (open) => set({ detectOpen: open }),

  setTranscribeOpen: (open) => {
    set({ transcribeOpen: open })
    if (open) void get().fetchTranscribeCaps()
  },

  fetchTranscribeCaps: async () => {
    try {
      const { fetchTranscribeCapabilities } = await import("@/utils/hostTranscribe")
      const caps = await fetchTranscribeCapabilities()
      set({ transcribeCaps: caps })
    } catch {
      set({ transcribeCaps: null })
    }
  },

  startTranscription: async (options) => {
    const s = get()
    if (s.transcribeBusy) return
    if (!s.vocalsBuffer) {
      get().pushToast("info", "Import a video first — subtitles need the vocals track.")
      return
    }
    const ctrl = new AbortController()
    transcribeAbort = ctrl
    set({
      transcribeBusy: true,
      transcribeProgress: 0,
      transcribeStage: "Uploading vocals",
      transcribeResult: null,
      transcribeError: null,
    })
    try {
      const wav = encodeWav(s.vocalsBuffer)
      const { runHostTranscription } = await import("@/utils/hostTranscribe")
      const result = await runHostTranscription(
        wav,
        options,
        (p, stage) => {
          if (get().transcribeBusy) set({ transcribeProgress: p, transcribeStage: stage })
        },
        ctrl.signal
      )
      set({
        transcribeBusy: false,
        transcribeProgress: 1,
        transcribeStage: "Done",
        transcribeResult: result,
      })
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      if (ctrl.signal.aborted || /cancelled/i.test(message)) {
        set({ transcribeBusy: false, transcribeProgress: null, transcribeStage: null })
      } else {
        set({ transcribeBusy: false, transcribeError: message.slice(0, 300) })
        get().pushToast("error", message.slice(0, 300))
      }
    } finally {
      if (transcribeAbort === ctrl) transcribeAbort = null
    }
  },

  cancelTranscription: () => {
    transcribeAbort?.abort()
    transcribeAbort = null
  },

  clearTranscribeResult: () =>
    set({ transcribeResult: null, transcribeError: null, transcribeProgress: null, transcribeStage: null }),

  applyTranscription: ({ mode, speakerCharacter, speakerNames }) => {
    const s = get()
    const result = s.transcribeResult
    if (!result || result.segments.length === 0) return
    pushHistory(null)
    if (mode === "fill") {
      let filled = 0
      let skipped = 0
      const clips = s.project.clips.map((clip) => {
        if (clip.script.trim()) {
          return clip
        }
        let best: { overlap: number; text: string } | null = null
        for (const seg of result.segments) {
          const overlap = Math.min(clip.endTime, seg.end) - Math.max(clip.startTime, seg.start)
          if (overlap > 0.05 && (!best || overlap > best.overlap)) {
            best = { overlap, text: seg.text }
          }
        }
        if (best) {
          filled++
          return { ...clip, script: best.text.slice(0, 2000) }
        }
        skipped++
        return clip
      })
      set({
        project: { ...s.project, clips },
        transcribeOpen: false,
        dirty: true,
      })
      get().pushToast(
        "info",
        filled > 0
          ? `Subtitles filled into ${filled} clip${filled === 1 ? "" : "s"}${skipped > 0 ? ` — ${skipped} without overlap or already scripted` : ""}.`
          : "No clip overlaps the subtitles — nothing filled."
      )
      return
    }
    // mode === "create": new/existing characters + clips carrying the recognized text
    const speakers = Array.from(new Set(result.segments.map((g) => g.speaker))).sort()
    let characters = [...s.project.characters]
    const speakerToChar = new Map<string, string>()
    for (const [i, sp] of speakers.entries()) {
      const mapped = speakerCharacter[sp]
      if (mapped && mapped !== "__new__" && characters.some((c) => c.id === mapped)) {
        speakerToChar.set(sp, mapped)
        continue
      }
      const name = (speakerNames[sp] ?? "").trim() || `Speaker ${i + 1}`
      const color = CHARACTER_COLORS[(characters.length + i) % CHARACTER_COLORS.length]
      const id = uid()
      characters.push({ id, name, color })
      speakerToChar.set(sp, id)
    }
    let clips = [...s.project.clips]
    let n = clips.length
    let created = 0
    let skipped = 0
    let firstCreated: string | null = null
    for (const seg of [...result.segments].sort((a, b) => a.start - b.start)) {
      const lane = firstFreeTrack(clips, null, seg.start, seg.end)
      if (lane === null) {
        skipped++
        continue
      }
      const range = clampClipRange(clips, null, seg.start, seg.end, lane)
      if (!range) {
        skipped++
        continue
      }
      n += 1
      const clip: Clip = {
        id: uid(),
        label: `Clip ${String(n).padStart(2, "0")}`,
        characterId: speakerToChar.get(seg.speaker) ?? null,
        track: lane,
        startTime: range.start,
        endTime: range.end,
        takePath: null,
        takeOffset: 0,
        takeSpeed: 1,
        takeNormalized: false,
        status: "empty",
        script: seg.text.slice(0, 2000),
        note: "",
        takeTrimStart: 0,
        takeTrimEnd: null,
      }
      clips = [...clips, clip]
      created++
      if (!firstCreated) firstCreated = clip.id
    }
    set({
      project: { ...s.project, characters, clips },
      selectedClipId: firstCreated ?? s.selectedClipId,
      selectedClipIds: firstCreated ? [firstCreated] : s.selectedClipIds,
      transcribeOpen: false,
      dirty: true,
    })
    get().pushToast(
      "info",
      created > 0
          ? `Created ${created} subtitled clip${created === 1 ? "" : "s"} for ${speakers.length} voice${speakers.length === 1 ? "" : "s"} (overlaps went to free tracks)${skipped > 0 ? ` — ${skipped} skipped (all ${MAX_TRACKS} tracks busy)` : ""}.`
        : "No new clips — every subtitle overlaps an existing clip."
    )
  },

  createDetectedClips: (segments, assignTo) => {
    const s = get()
    if (segments.length === 0) {
      set({ detectOpen: false })
      return
    }
    pushHistory(null)
    let clips = [...s.project.clips]
    let n = clips.length
    let skipped = 0
    let firstCreated: string | null = null
    for (const seg of [...segments].sort((a, b) => a.start - b.start)) {
      const lane = firstFreeTrack(clips, null, seg.start, seg.end)
      if (lane === null) {
        skipped++
        continue
      }
      const range = clampClipRange(clips, null, seg.start, seg.end, lane)
      if (!range) {
        skipped++
        continue
      }
      n += 1
      const clip: Clip = {
        id: uid(),
        label: `Clip ${String(n).padStart(2, "0")}`,

        characterId: assignTo,
        track: lane,
        startTime: range.start,
        endTime: range.end,
        takePath: null,
        takeOffset: 0,
        takeSpeed: 1,
        takeNormalized: false,
        status: "empty",
        script: "",
        note: "",
        takeTrimStart: 0,
        takeTrimEnd: null,
      }
      clips = [...clips, clip]
      if (!firstCreated) firstCreated = clip.id
    }
    const created = clips.length - s.project.clips.length
    set({
      project: { ...s.project, clips },
      selectedClipId: firstCreated ?? s.selectedClipId,
      selectedClipIds: firstCreated ? [firstCreated] : s.selectedClipIds,
      detectOpen: false,
      dirty: true,
    })
    if (created > 0) {
      get().pushToast(
        "info",
        skipped > 0
          ? `Created ${created} clip${created === 1 ? "" : "s"} (overlaps went to free tracks) — ${skipped} skipped (all ${MAX_TRACKS} tracks busy).`
          : `Created ${created} clip${created === 1 ? "" : "s"}.`
      )
    } else {
      get().pushToast("info", "No new clips — every detected segment overlaps an existing clip.")
    }
  },

  setExportModalOpen: (open) => set({ exportModalOpen: open }),

  pushToast: (kind, message) => {
    const id = uid()
    set((s) => ({ toasts: [...s.toasts, { id, kind, message }].slice(-3) }))

    setTimeout(() => get().dismissToast(id), kind === "error" ? 9000 : 5000)
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),

  setScriptDialogOpen: (open) => set({ scriptDialogOpen: open }),

  setClipScript: (id, text) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    if (!clip) return
    const next = text.trim()
    if (next === clip.script) return
    pushHistory(null)
    set({
      project: {
        ...s.project,
        clips: s.project.clips.map((c) => (c.id === id ? { ...c, script: next } : c)),
      },
      dirty: true,
    })
  },

  requestImport: (file) => {
    const s = get()
    if (s.importing) return
    if (s.exporting) {
      get().pushToast("info", "Export in progress — import again once it finishes.")
      return
    }
    set({ pendingImportFile: file })
  },

  cancelImport: () => set({ pendingImportFile: null }),

  confirmImport: (selection) => {
    const file = get().pendingImportFile
    if (!file) return
    set({
      pendingImportFile: null,
      separationEngine: selection.engine,
      separationQuality: selection.quality,
      separationDevice: selection.device,
    })
    saveSettings({
      separationEngine: selection.engine,
      separationQuality: selection.quality,
      separationDevice: selection.device,
    })
    void get().importVideoFile(file, selection)
  },

  importVideoFile: async (file, selection) => {

    const prev = get()
    if (prev.importing) return
    if (prev.exporting) {
      get().pushToast("info", "Export in progress — import again once it finishes.")
      return
    }
    set({ importing: true, importProgress: null, importStage: "Decoding audio" })
    try {

      const { videoUrl, audioBuffer } = await importVideoMedia(file)
      const { vocals, accompaniment } = await runHostSeparation(file, selection, (p, stage) => {
        useStore.setState({ importProgress: p, importStage: stage })
      })
      set({ importStage: "Saving session", importProgress: 0.99 })
      const current = get()
      if (current.videoUrl) URL.revokeObjectURL(current.videoUrl)
      current.project.clips.forEach((c) => {
        if (c.takePath) URL.revokeObjectURL(c.takePath)
      })

      resetHostSyncState()
      set({
        videoUrl,
        videoFile: file,
        videoDuration: audioBuffer.duration,
        originalBuffer: audioBuffer,
        vocalsBuffer: vocals,
        accompBuffer: accompaniment,
        takeBuffers: {},
        project: {
          ...initialProject(),
          videoPath: file.name,
          vocalsPath: "separated/vocals.wav",
          accompPath: "separated/no_vocals.wav",
        },
        selectedClipId: null,
        selectedClipIds: [],
        characterFilter: "all",
        zoom: 1,
        monitorMode: "dub",
        playing: false,
        prerollActive: false,
        prerollClipId: null,
        countdown: null,
        solo: null,
        savedSession: null,
        detectedSegments: null,
        dirty: true,
        activeProjectId: null,
        hostSaving: false,
        hostSavedAt: null,
      })

      resetHistory()

      stopAudio()
      stopTake()

      void persistSessionMedia(file, audioBuffer, vocals, accompaniment)

      get().saveProject()
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      const trimmed = raw.length > 500 ? `${raw.slice(0, 497)}…` : raw

      const isSeparationError =
        /failed|error|Demucs|ensemble|audio-separator|CUDA|GPU|vocals|stems|host|separat/i.test(trimmed)
      if (trimmed && isSeparationError) {
        get().pushToast("error", trimmed)
      } else if (trimmed && trimmed.length > 15) {
        const looksLikeDecode = trimmed.length < 80 && /decode|Media|audio|video/i.test(trimmed)
        if (looksLikeDecode) {
          get().pushToast("error", "Could not decode audio from this file. Use MP4 (H.264/AAC).")
        } else {
          get().pushToast("error", trimmed)
        }
      } else {
        get().pushToast("error", "Could not decode audio from this file. Use MP4 (H.264/AAC).")
      }
    } finally {
      set({ importing: false, importProgress: null, importStage: null })
    }
  },

  saveProject: () => {
    const s = get()
    const lastSaved = new Date().toISOString()
    const serialized: ProjectState = {
      ...s.project,

      clips: s.project.clips.map((c) => ({ ...c, takePath: null })),
      lastSaved,
    }
    saveProjectFile(serialized)
    void idbPutProject(serialized).catch(() => {})

    if (s.videoUrl) void get().saveProjectToHost().catch(() => {})
    set({ project: { ...s.project, lastSaved }, dirty: false, takesSinceSave: 0 })
  },

  openProjectFile: async (file) => {
    try {
      const parsed = await loadProjectFile(file)

      resetHostSyncState()
      set({
        project: {
          ...parsed,

          clips: parsed.clips.map((c) => ({
            ...c,
            script: c.script ?? "",
            note: c.note ?? "",
            track: c.track ?? 0,
            takeTrimStart: c.takeTrimStart ?? 0,
            takeTrimEnd: c.takeTrimEnd ?? null,
            takePath: null,
            status: "empty" as const,
          })),
        },
        videoUrl: null,
        videoDuration: 0,
        vocalsBuffer: null,
        accompBuffer: null,
        takeBuffers: {},
        selectedClipId: null,
        selectedClipIds: [],
        characterFilter: "all",
        zoom: 1,
        playing: false,
        dirty: false,
        activeProjectId: null,
        hostSavedAt: null,
      })
      resetHistory()
      get().pushToast("info", "Project loaded. Import the video to continue; takes must be re-recorded.")
    } catch {
      get().pushToast("error", "Not a valid EzDub project file.")
    }
  },

  checkSavedSession: async () => {
    if (typeof indexedDB === "undefined") return
    const s = get()
    if (s.videoUrl || s.importing || s.restoring) return
    try {
      const [proj, video] = await Promise.all([idbGetProject<ProjectState>(), idbGetMedia("video")])
      if (!proj || !video || !Array.isArray(proj.clips) || proj.clips.length === 0) return
      const takeKeys = await idbGetTakeKeys()

      const clipIds = new Set(proj.clips.map((c) => c.id))
      const takeCount = takeKeys.filter((k) => clipIds.has(k)).length
      set({
        savedSession: {
          name: proj.name || "Untitled Project",
          videoName: proj.videoPath || "",
          clipCount: proj.clips.length,
          takeCount,
          lastSaved: proj.lastSaved || "",
          recordedCount: proj.clips.filter((c) => c.status === "recorded").length,
          retryCount: proj.clips.filter((c) => c.status === "retry").length,
        },
      })
    } catch {

    }
  },

  restoreSession: async () => {
    const s0 = get()
    if (s0.restoring || s0.importing || s0.exporting) return
    set({ restoring: true, savedSession: null })
    try {
      const [projRaw, videoBlob, originalBlob, vocalsBlob, accompBlob] = await Promise.all([
        idbGetProject<ProjectState>(),
        idbGetMedia("video"),
        idbGetMedia("original"),
        idbGetMedia("vocals"),
        idbGetMedia("accomp"),
      ])
      if (!projRaw || !videoBlob || !vocalsBlob || !accompBlob) throw new Error("incomplete session")
      const [vocals, accomp, takes] = await Promise.all([
        decodeBlob(vocalsBlob),
        decodeBlob(accompBlob),
        idbGetAllTakes(),
      ])
      const originalBuffer = originalBlob
        ? await decodeBlob(originalBlob).catch(() => null)
        : null
      const takeBuffers: Record<string, AudioBuffer> = {}
      const takeUrls: Record<string, string> = {}
      for (const t of takes) {
        try {
          takeBuffers[t.id] = await decodeBlob(t.blob)
          takeUrls[t.id] = URL.createObjectURL(t.blob)
        } catch {

        }
      }
      if (s0.videoUrl) URL.revokeObjectURL(s0.videoUrl)
      s0.project.clips.forEach((c) => {
        if (c.takePath) URL.revokeObjectURL(c.takePath)
      })

      stopTake()
      const restoredCount = Object.keys(takeBuffers).length

      set({
        project: {
          ...projRaw,
          clips: projRaw.clips.map((c) =>
            takeBuffers[c.id]
              ? {
                  ...c,
                  script: c.script ?? "",
                  note: c.note ?? "",
                  track: c.track ?? 0,
                  takeTrimStart: c.takeTrimStart ?? 0,
                  takeTrimEnd: c.takeTrimEnd ?? null,
                  takePath: takeUrls[c.id],
                  status: c.status === "retry" ? ("retry" as const) : ("recorded" as const),
                }
              : {
                  ...c,
                  script: c.script ?? "",
                  note: c.note ?? "",
                  track: c.track ?? 0,
                  takeTrimStart: c.takeTrimStart ?? 0,
                  takeTrimEnd: c.takeTrimEnd ?? null,
                  takePath: null,
                  status: "empty" as const,
                }
          ),
        },
        videoUrl: URL.createObjectURL(videoBlob),
        videoFile: null,
        videoDuration: vocals.duration,
        originalBuffer,
        vocalsBuffer: vocals,
        accompBuffer: accomp,
        takeBuffers,
        selectedClipId: null,
        selectedClipIds: [],
        characterFilter: "all",
        zoom: 1,
        monitorMode: "dub",
        playing: false,
        prerollActive: false,
        prerollClipId: null,
        countdown: null,
        solo: null,
        dirty: false,
        takesSinceSave: 0,
      })

      resetHistory()

      const storedId = readStoredActiveProjectId()
      if (storedId) {
        hostMediaUploaded = { video: true, original: true, vocals: true, accomp: true }
        for (const id of Object.keys(takeBuffers)) hostSyncedTakeIds.add(id)
        set({ activeProjectId: storedId, hostSavedAt: projRaw.lastSaved ?? null })
      }
      get().pushToast(
        "info",
        restoredCount > 0
          ? `Session restored — ${restoredCount} take${restoredCount === 1 ? "" : "s"} ready.`
          : "Session restored."
      )
    } catch {
      get().pushToast("error", "Could not restore the last session.")
    } finally {
      set({ restoring: false })
    }
  },

  discardSavedSession: async () => {
    try {
      await idbClearAll()
    } catch {

    }
    clearSavedProjectFile()
    set({ savedSession: null })
  },

  startRecording: async () => {

    const s = get()
    if (s.recording || !s.selectedClipId || s.importing || !s.videoUrl) return
    const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
    if (!clip) return

    // Ask for the microphone HERE, on the click — not after the pre-roll,
    // so the browser prompt appears instantly and capture starts on time.
    try {
      await takeRecorder.ensureAccess()
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ""
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        get().pushToast("error", "Microphone access denied. Check system permissions.")
      } else {
        get().pushToast("error", "No microphone found. Connect an input device.")
      }
      return
    }

    if (s.solo) get().stopSolo()

    get().startPreroll()
  },

  startPreroll: () => {
    const s = get()
    if (s.prerollActive || s.recording || !s.selectedClipId || !s.videoUrl) return
    const clip = s.project.clips.find((c) => c.id === s.selectedClipId)
    if (!clip) return

    const anchor = Math.max(0, clip.startTime - s.prerollSeconds)
    const rawPreroll = clip.startTime - anchor
    set({
      prerollActive: true,
      prerollClipId: s.selectedClipId,
      // Ensure at least 1 is shown even for clips at 0 — otherwise user sees no timer at all.
      countdown: Math.max(1, Math.ceil(rawPreroll - 0.0001)),
    })

    seekTo(anchor)
    set({ playing: true })
  },

  setCountdown: (n) => set({ countdown: n }),

  setPrerollSeconds: (seconds) => {
    if (!(PREROLL_OPTIONS as readonly number[]).includes(seconds)) return
    set({ prerollSeconds: seconds })
    saveSettings({ prerollSeconds: seconds })
  },

  initSettings: () => {
    const stored = loadSettings()
    if (
      typeof stored.prerollSeconds === "number" &&
      (PREROLL_OPTIONS as readonly number[]).includes(stored.prerollSeconds) &&
      stored.prerollSeconds !== get().prerollSeconds
    ) {
      set({ prerollSeconds: stored.prerollSeconds })
    }
    if (typeof stored.zcSnap === "boolean" && stored.zcSnap !== get().zcSnap) {
      set({ zcSnap: stored.zcSnap })
    }

    const storedQuality = stored.separationQuality
    const mappedQuality: SeparationQuality | null =
      storedQuality === "fast" ||
      storedQuality === "balanced" ||
      storedQuality === "high" ||
      storedQuality === "maximum"
        ? storedQuality
        : storedQuality === "thorough"
          ? "high"
          : null
    if (mappedQuality && mappedQuality !== get().separationQuality) {
      set({ separationQuality: mappedQuality })
    }

    if (mappedQuality) {
      set({ separationEngine: engineForQuality(mappedQuality) })
    }
    if (stored.separationDevice === "cpu" || stored.separationDevice === "gpu") {
      set({ separationDevice: stored.separationDevice })
    }
    if (typeof stored.voiceGain === "number") {
      set({ voiceGain: clampMixGain(stored.voiceGain) })
    }
    if (typeof stored.musicGain === "number") {
      set({ musicGain: clampMixGain(stored.musicGain) })
    }
  },

  cancelPreroll: () => {
    if (!get().prerollActive) return
    set({
      prerollActive: false,
      prerollClipId: null,
      countdown: null,
      playing: false,
    })
    stopAudio()
    takeRecorder.release()
  },

  beginTakeCapture: async () => {

    const s = get()
    if (s.recording) return
    const clipId = s.prerollClipId ?? s.selectedClipId
    const clip = clipId ? s.project.clips.find((c) => c.id === clipId) : null
    // Parallel monitoring: keep video playing while recording.
    // Preserve current monitorMode (Original vs Dub) — do not force switch.
    if (clip && !s.playing) {
      seekTo(clip.startTime)
      set({ playing: true })
    }
    set({ prerollActive: false, countdown: 0 })
    try {
      await takeRecorder.start((level) => set({ inputLevel: level }))
      set({ recording: true, recordingClipId: clipId })
      // Restart backing audio without the previous take — during recording
      // Dub hears only accomp, Original hears original mix.
      if (get().playing) {
        // scheduleAudio will now see recording=true and suppress the old take
        const cur = media.videoEl?.currentTime ?? clip?.startTime ?? 0
        stopAudio()
        scheduleAudio(cur)
      }
    } catch (err) {
      const name = err instanceof DOMException ? err.name : ""
      if (name === "NotAllowedError" || name === "PermissionDeniedError") {
        get().pushToast("error", "Microphone access denied. Check system permissions.")
      } else {
        get().pushToast("error", "No microphone found. Connect an input device.")
      }

      set({
        recording: false,
        recordingClipId: null,
        prerollClipId: null,
        countdown: null,
        playing: false,
      })
      stopAudio()
    }
  },

  soloTake: (clipId) => {
    const s = get()

    if (s.solo?.clipId === clipId) {
      get().stopSolo()
      return
    }

    if (s.recording || s.prerollActive) return
    const buffer = s.takeBuffers[clipId]
    if (!buffer) return
    stopAudio()
    const fromMs = 0
    try {
      playTake(buffer, 0)
      set({ solo: { clipId, fromMs } })
    } catch {
      get().pushToast("error", "Could not play this take.")
    }
  },

  stopSolo: () => {
    if (!get().solo) return
    stopTake()
    set({ solo: null })
  },

  splitClip: (id, atTime) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    if (!clip) return
    if (atTime <= clip.startTime + 0.05 || atTime >= clip.endTime - 0.05) {
      get().pushToast("info", "Move the playhead inside the clip to split it (S).")
      return
    }
    pushHistory(null)

    const first: Clip = { ...clip, endTime: atTime }
    const second: Clip = {
      ...clip,
      id: uid(),
      label: nextClipLabel(s.project.clips, clip.label),
      startTime: atTime,
      takePath: null,
      takeOffset: 0,
      takeSpeed: 1,
      takeNormalized: false,
      status: "empty",
      takeTrimStart: 0,
      takeTrimEnd: null,
    }

    const reordered = s.project.clips.flatMap((c) => (c.id === id ? [first, second] : [c]))
    set({
      project: { ...s.project, clips: reordered },
      selectedClipId: first.id,
      selectedClipIds: [first.id],
      dirty: true,
    })
  },

  mergeClipWithNext: (id) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    if (!clip) return

    const lane = clip.track ?? 0
    const next = [...s.project.clips]
      .filter((c) => c.id !== id && (c.track ?? 0) === lane && c.startTime >= clip.endTime - 0.001)
      .sort((a, b) => a.startTime - b.startTime)[0]
    if (!next) {
      get().pushToast("info", "No clip after this one on the same track to merge with.")
      return
    }
    if ((clip.characterId ?? null) !== (next.characterId ?? null)) {
      get().pushToast("info", "Clips assigned to different characters cannot be merged.")
      return
    }

    pushHistory(null)
    const shiftMs = Math.round((next.startTime - clip.startTime) * 1000)

    const useFirstTake = clip.status !== "empty" || !!s.takeBuffers[clip.id]
    const merged: Clip = useFirstTake
      ? { ...clip, endTime: next.endTime }
      : {
          ...clip,
          endTime: next.endTime,
          takePath: next.takePath,
          takeOffset: next.takeOffset + shiftMs,
          takeSpeed: next.takeSpeed,
          takeNormalized: next.takeNormalized,
          status: next.status,
        }

    if (!merged.note && next.note) merged.note = next.note

    if (!merged.script && next.script) merged.script = next.script
    const mergedClips = s.project.clips.flatMap((c) => (c.id === id ? [merged] : c.id === next.id ? [] : [c]))
    set({
      project: { ...s.project, clips: mergedClips },
      selectedClipId: merged.id,
      selectedClipIds: [merged.id],
      dirty: true,
    })
    get().pushToast("info", `Merged ${clip.label} + ${next.label}.`)
  },

  clearTake: (id) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    if (!clip) return
    if (clip.status === "empty" && !s.takeBuffers[id]) {
      get().pushToast("info", "Clip is already empty.")
      return
    }
    if (clip.takePath) {
      try {
        URL.revokeObjectURL(clip.takePath)
      } catch {}
    }
    pushHistory(null)
    void idbDeleteTake(id).catch(() => {})
    set((st) => {
      const nextBuffers = { ...st.takeBuffers }
      delete nextBuffers[id]
      return {
        project: {
          ...st.project,
          clips: st.project.clips.map((c) =>
            c.id === id
              ? {
                  ...c,
                  status: "empty" as const,
                  takePath: null,
                  takeOffset: 0,
                  takeSpeed: 1,
                  takeNormalized: false,
                  takeTrimStart: 0,
                  takeTrimEnd: null,
                }
              : c
          ),
        },
        takeBuffers: nextBuffers,
        dirty: true,
      }
    })
    get().pushToast("info", `Cleared take on ${clip.label}.`)
  },

  resetTakeTrim: (id) => {
    const s = get()
    const clip = s.project.clips.find((c) => c.id === id)
    if (!clip) return
    if (!s.takeBuffers[id]) return
    if (clip.takeTrimStart === 0 && clip.takeTrimEnd === null) return
    pushHistory(`trim:${id}`)
    set((st) => ({
      project: {
        ...st.project,
        clips: st.project.clips.map((c) =>
          c.id === id ? { ...c, takeTrimStart: 0, takeTrimEnd: null } : c
        ),
      },
      dirty: true,
    }))
  },

  stopRecording: () => {

    if (get().prerollActive) {
      get().cancelPreroll()
      return
    }
    const s = get()
    if (!s.recording) return
    set({ recording: false, inputLevel: 0 })
    const clipId = s.recordingClipId
    void (async () => {
      try {
        const blob = await takeRecorder.stop()
        const clip = get().project.clips.find((c) => c.id === clipId)
        if (!clip) return
        const buffer = await decodeBlob(blob)
        applyPreamp(buffer, 6)
        const wav = encodeWav(buffer)
        void idbPutTake(clip.id, wav).catch(() => {})

        markTakeDirty(clip.id)
        const url = URL.createObjectURL(wav)

        set((st) => ({
          takeBuffers: { ...st.takeBuffers, [clip.id]: buffer },
          project: {
            ...st.project,
            clips: st.project.clips.map((c) =>
              c.id === clip.id
                ? {
                    ...c,
                    takePath: url,
                    status: "recorded" as const,

                    takeTrimStart: 0,
                    takeTrimEnd: null,
                  }
                : c
            ),
          },
          takesSinceSave: st.takesSinceSave + 1,
          dirty: true,
        }))

        if (get().takesSinceSave >= 5) get().saveProject()
      } catch {
        get().pushToast("error", "Recording failed: could not process the captured audio.")
      } finally {
        set({ recordingClipId: null })
      }
    })()
  },

  exportScript: (kind) => {
    const s = get()
    if (s.project.clips.length === 0) {
      get().pushToast("info", "No clips to export yet — create or detect clips first.")
      return
    }
    const base = sanitizeProjectName(s.project.name)
    if (kind === "srt") {
      downloadText(`${base}_script.srt`, buildSrt(s.project.clips, s.project.characters), "text/plain")
    } else {
      downloadText(`${base}_clips.csv`, buildCsv(s.project.clips, s.project.characters), "text/csv")
    }
    get().pushToast(
      "info",
      `${kind === "srt" ? "Script" : "Clip report"} exported — ${s.project.clips.length} clip${s.project.clips.length === 1 ? "" : "s"} (${kind.toUpperCase()}).`
    )
  },

  openProjectsBrowser: () => {
    set({ projectsBrowserOpen: true, projectsError: null })
    void get().refreshProjectsList()
  },

  closeProjectsBrowser: () => {
    set({ projectsBrowserOpen: false, deletingProjectId: null })
  },

  refreshProjectsList: async () => {
    set({ projectsLoading: true, projectsError: null })
    try {
      const projects = await listHostProjects()
      set({ projectsList: projects, projectsLoading: false })
      return projects
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      set({ projectsLoading: false, projectsError: message })
      return []
    }
  },

  saveProjectToHost: async () => {
    const s = get()

    if (!s.videoUrl || !s.accompBuffer || !s.vocalsBuffer) return false

    hostSavePending += 1
    set({ hostSaving: true })

    const run = hostSaveChain.then(async () => {
      const st = useStore.getState()
      if (!st.videoUrl || !st.accompBuffer || !st.vocalsBuffer) return false

      const id = st.activeProjectId ?? readStoredActiveProjectId() ?? `prj-${uid()}`
      if (activeProjectCreatedAt === null) activeProjectCreatedAt = Date.now()
      const serialized: ProjectState = {
        ...st.project,
        clips: st.project.clips.map((c) => ({ ...c, takePath: null })),
        lastSaved: new Date().toISOString(),
      }
      const meta: HostMeta = {
        appVersion: HOST_APP_VERSION,
        createdAt: activeProjectCreatedAt,
        duration: st.videoDuration,
        videoFileName: st.project.videoPath || "video.mp4",
        separation: {
          engine: st.separationEngine ?? engineForQuality(st.separationQuality),
          quality: st.separationQuality,
          device: st.separationDevice ?? "cpu",
        },
      }

      let video: Blob | null = null
      if (!hostMediaUploaded.video) {
        video = st.videoFile ?? (await fetch(st.videoUrl).then((r) => r.blob()).catch(() => null))
      }
      const original = !hostMediaUploaded.original && st.originalBuffer ? encodeWav(st.originalBuffer) : null
      const vocals = !hostMediaUploaded.vocals ? encodeWav(st.vocalsBuffer) : null
      const accomp = !hostMediaUploaded.accomp ? encodeWav(st.accompBuffer) : null

      const takes: { name: string; blob: Blob }[] = []
      for (const c of st.project.clips) {
        if (c.status === "empty") continue
        const buffer = st.takeBuffers[c.id]
        if (!buffer || hostSyncedTakeIds.has(c.id)) continue
        takes.push({ name: `${c.id}.wav`, blob: encodeWav(buffer) })
      }

      await saveHostProject({ id, project: serialized, meta, video, original, vocals, accomp, takes })

      hostMediaUploaded = { video: true, original: true, vocals: true, accomp: true }
      for (const t of takes) hostSyncedTakeIds.add(t.name.replace(/\.wav$/, ""))
      hostSaveErrorNotified = false
      storeActiveProjectId(id)
      const savedAt = serialized.lastSaved

      const projects = get().projectsList
      set((cur) => ({
        activeProjectId: cur.activeProjectId === id ? cur.activeProjectId : id,
        hostSavedAt: savedAt,

        projectsList:
          projects && cur.projectsBrowserOpen
            ? [
                ...projects.filter((p) => p.id !== id),
                {
                  id,
                  name: serialized.name,
                  updatedAt: savedAt,
                  createdAt: new Date(activeProjectCreatedAt ?? Date.now()).toISOString(),
                  clipCount: serialized.clips.length,
                  recordedCount: serialized.clips.filter((c) => c.status === "recorded").length,
                  retryCount: serialized.clips.filter((c) => c.status === "retry").length,
                  takeCount: serialized.clips.filter(
                    (c) => c.status !== "empty" && st.takeBuffers[c.id]
                  ).length,
                  duration: st.videoDuration,
                  videoName: meta.videoFileName,
                  sizeBytes: 0,
                  hasVideo: true,
                  separation: meta.separation,
                },
              ].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : -1))
            : cur.projectsList,
      }))
      return true
    })
    hostSaveChain = run.then(
      () => undefined,
      () => undefined
    )
    try {
      return await run
    } catch (err) {

      const message = err instanceof Error ? err.message : String(err)
      if (!hostSaveErrorNotified) {
        hostSaveErrorNotified = true
        get().pushToast("error", `Project sync to this machine failed: ${message.slice(0, 140)}`)
      }
      return false
    } finally {
      hostSavePending = Math.max(0, hostSavePending - 1)
      if (hostSavePending === 0) set({ hostSaving: false })
    }
  },

  loadProjectFromHost: async (id) => {
    const s0 = get()
    if (s0.importing || s0.exporting || s0.restoring || s0.loadingProjectId) return
    set({ loadingProjectId: id, projectsBrowserOpen: false })
    try {

      if (s0.dirty && s0.videoUrl) await get().saveProjectToHost()

      const { project: projRaw, meta } = await getHostProject(id)
      if (!projRaw || !Array.isArray(projRaw.clips) || !Array.isArray(projRaw.characters)) {
        throw new Error("invalid project document")
      }
      const [videoBlob, vocalsBlob, accompBlob, originalBlob] = await Promise.all([
        fetchHostMediaBlob(id, "video.mp4"),
        fetchHostMediaBlob(id, "vocals.wav"),
        fetchHostMediaBlob(id, "accomp.wav"),
        fetchHostMediaBlob(id, "original.wav").catch(() => null),
      ])
      const [vocals, accomp, originalBuffer] = await Promise.all([
        decodeBlob(vocalsBlob),
        decodeBlob(accompBlob),
        originalBlob ? decodeBlob(originalBlob).catch(() => null) : Promise.resolve(null),
      ])

      const takeResults = await Promise.all(
        projRaw.clips
          .filter((c) => c.status === "recorded" || c.status === "retry")
          .map(async (c) => {
            try {
              return { id: c.id, blob: await fetchHostMediaBlob(id, `takes/${c.id}.wav`) }
            } catch {
              return { id: c.id, blob: null }
            }
          })
      )
      const takeBuffers: Record<string, AudioBuffer> = {}
      const takeUrls: Record<string, string> = {}
      for (const t of takeResults) {
        if (!t.blob) continue
        try {
          takeBuffers[t.id] = await decodeBlob(t.blob)
          takeUrls[t.id] = URL.createObjectURL(t.blob)
        } catch {

        }
      }

      if (s0.videoUrl) URL.revokeObjectURL(s0.videoUrl)
      s0.project.clips.forEach((c) => {
        if (c.takePath) URL.revokeObjectURL(c.takePath)
      })
      stopAudio()
      stopTake()

      const videoFileName = meta?.videoFileName || "video.mp4"
      const videoFile = new File([videoBlob], videoFileName, { type: "video/mp4" })
      const videoUrl = URL.createObjectURL(videoBlob)
      const duration = meta && meta.duration > 0 ? meta.duration : vocals.duration

      set({
        project: {
          ...projRaw,
          clips: projRaw.clips.map((c) =>
            takeBuffers[c.id]
              ? {
                  ...c,
                  script: c.script ?? "",
                  note: c.note ?? "",
                  track: c.track ?? 0,
                  takeTrimStart: c.takeTrimStart ?? 0,
                  takeTrimEnd: c.takeTrimEnd ?? null,
                  takePath: takeUrls[c.id],
                  status: c.status === "retry" ? ("retry" as const) : ("recorded" as const),
                }
              : {
                  ...c,
                  script: c.script ?? "",
                  note: c.note ?? "",
                  track: c.track ?? 0,
                  takeTrimStart: c.takeTrimStart ?? 0,
                  takeTrimEnd: c.takeTrimEnd ?? null,
                  takePath: null,
                  status: "empty" as const,
                }
          ),
        },
        videoUrl,
        videoFile,
        videoDuration: duration,
        originalBuffer,
        vocalsBuffer: vocals,
        accompBuffer: accomp,
        takeBuffers,
        selectedClipId: null,
        selectedClipIds: [],
        characterFilter: "all",
        zoom: 1,
        monitorMode: "dub",
        playing: false,
        prerollActive: false,
        prerollClipId: null,
        countdown: null,
        solo: null,
        savedSession: null,
        detectedSegments: null,
        dirty: false,
        takesSinceSave: 0,
        activeProjectId: id,
        hostSaving: false,
        hostSavedAt: projRaw.lastSaved ?? null,
      })
      resetHistory()

      hostMediaUploaded = { video: true, original: !!originalBlob, vocals: true, accomp: true }
      hostSyncedTakeIds.clear()
      for (const tid of Object.keys(takeBuffers)) hostSyncedTakeIds.add(tid)
      activeProjectCreatedAt = meta?.createdAt ?? Date.now()
      hostSaveErrorNotified = false
      storeActiveProjectId(id)

      void (async () => {
        try {
          await persistSessionMedia(videoFile, originalBuffer ?? vocals, vocals, accomp)
          await idbPutProject({ ...projRaw, lastSaved: projRaw.lastSaved ?? new Date().toISOString() })
          for (const [tid, buffer] of Object.entries(takeBuffers)) {
            void idbPutTake(tid, encodeWav(buffer)).catch(() => {})
          }
        } catch {

        }
      })()
      const restoredCount = Object.keys(takeBuffers).length
      get().pushToast(
        "info",
        restoredCount > 0
          ? `“${projRaw.name || "Project"}” opened — ${restoredCount} take${restoredCount === 1 ? "" : "s"} restored.`
          : `“${projRaw.name || "Project"}” opened.`
      )
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      get().pushToast("error", `Could not open the project: ${message.slice(0, 160)}`)
    } finally {
      set({ loadingProjectId: null })
    }
  },

  deleteHostProjectById: async (id) => {
    set({ deletingProjectId: id })
    try {
      await deleteHostProjectApi(id)
      set((s) => ({
        projectsList: s.projectsList ? s.projectsList.filter((p) => p.id !== id) : null,
        deletingProjectId: null,
      }))

      if (get().activeProjectId === id) {
        resetHostSyncState()
        set({ activeProjectId: null, hostSavedAt: null })
      }
      get().pushToast("info", "Project deleted from this machine.")
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      set({ deletingProjectId: null })
      get().pushToast("error", `Delete failed: ${message.slice(0, 140)}`)
    }
  },

  resumeActiveSeparation: async () => {
    if (get().importing || get().restoring) return

    let jobId: string | null = null
    let active = getActiveSeparationJob()
    let selection: SeparationSelection | null = active?.selection ?? null
    try {
      if (active) {
        const st = await fetchJobStatus(active.jobId)
        if (st && (st.status === "queued" || st.status === "running" || st.status === "done")) {

          if (st.status === "done" && get().videoUrl) {

            return
          }
          jobId = active.jobId
          selection = active.selection
        }
      }
      if (!jobId) {
        const list = await fetchActiveJobs()
        let candidate = list.find((j) => j.status === "queued" || j.status === "running")

        if (!candidate && !get().videoUrl) {
          candidate = list.find((j) => j.status === "done")
        }
        if (candidate) {
          jobId = candidate.id

          try {
            const raw = localStorage.getItem("ezdub.pendingSelection")
            if (raw) selection = JSON.parse(raw) as SeparationSelection
          } catch {}

          if (!selection && candidate) {
            selection = {
              engine: candidate.engine,
              quality: candidate.quality,
              device: candidate.device,
            }
          }
        }
      }
      if (!jobId) return

      const initial = await fetchJobStatus(jobId)
      if (!initial) return
      if (initial.status === "error") {
        get().pushToast("error", initial.error || "Separation failed on the host.")
        try {
          localStorage.removeItem("ezdub.activeSeparationJob")
          localStorage.removeItem("ezdub.pendingSelection")
        } catch {}
        return
      }
      if (initial.status === "done") {

      }
      set({ importing: true, importProgress: initial.progress, importStage: initial.stage || "Resuming…" })

      const { vocals, accompaniment } = await pollExistingJob(jobId, (p, stage) => {
        useStore.setState({ importProgress: p, importStage: stage })
      })

      let pendingBlob: Blob | undefined
      try {
        pendingBlob = await idbGetMedia("pendingImportFile")
      } catch {}
      let file: File | null = null
      if (pendingBlob) {
        const name = active?.fileName || (selection ? `${selection.quality}_import` : "video.mp4")
        file = new File([pendingBlob], name, { type: (pendingBlob as Blob).type || "video/mp4" })
      } else if (get().videoFile) {
        file = get().videoFile
      } else {

        try {
          const res = await fetch(`/api/separate/jobs/input?id=${encodeURIComponent(jobId)}`, { cache: "no-store" })
          if (res.ok) {
            const blob = await res.blob()
            const name = active?.fileName || blob.type.includes("video") ? "video.mp4" : "input.m4v"

            const disp = res.headers.get("content-disposition") || ""
            const m = /filename="?([^"]+)"?/.exec(disp)
            const realName = m ? m[1] : active?.fileName || "input.m4v"
            file = new File([blob], realName, { type: blob.type || "video/mp4" })
            // cache it for future reloads
            try {
              await idbPutMedia("pendingImportFile", blob)
            } catch {}
          }
        } catch {}
      }
      if (!file) {
        get().pushToast("error", "Separation finished but the original file was lost after reload — please re-import the video. The separated stems are still on the host under .ezdub-jobs.")
        set({ importing: false, importProgress: null, importStage: null })
        return
      }
      // Re-decode the original media for the editor
      set({ importStage: "Saving session", importProgress: 0.99 })
      const { videoUrl, audioBuffer } = await importVideoMedia(file)
      const current = get()
      if (current.videoUrl) URL.revokeObjectURL(current.videoUrl)
      current.project.clips.forEach((c) => {
        if (c.takePath) URL.revokeObjectURL(c.takePath)
      })
      resetHostSyncState()
      set({
        videoUrl,
        videoFile: file,
        videoDuration: audioBuffer.duration,
        originalBuffer: audioBuffer,
        vocalsBuffer: vocals,
        accompBuffer: accompaniment,
        takeBuffers: {},
        project: {
          ...initialProject(),
          videoPath: file.name,
          vocalsPath: "separated/vocals.wav",
          accompPath: "separated/no_vocals.wav",
        },
        selectedClipId: null,
        selectedClipIds: [],
        characterFilter: "all",
        zoom: 1,
        monitorMode: "dub",
        playing: false,
        prerollActive: false,
        prerollClipId: null,
        countdown: null,
        solo: null,
        savedSession: null,
        detectedSegments: null,
        dirty: true,
        activeProjectId: null,
        hostSaving: false,
        hostSavedAt: null,
      })
      resetHistory()
      stopAudio()
      stopTake()
      void persistSessionMedia(file, audioBuffer, vocals, accompaniment)
      get().saveProject()
      set({ importing: false, importProgress: null, importStage: null })
      // clean up the pending file now that the session is restored
      try {
        // keep the blob until next import overwrites it — clearing is optional
        localStorage.removeItem("ezdub.pendingSelection")
      } catch {}
    } catch (err) {
      const raw = err instanceof Error ? err.message : String(err)
      if (raw && /failed|error|Demucs|ensemble|CUDA|GPU|vocals|stems|host|separat/i.test(raw)) {
        get().pushToast("error", raw.length > 500 ? `${raw.slice(0, 497)}…` : raw)
      }
      set({ importing: false, importProgress: null, importStage: null })
      try {
        localStorage.removeItem("ezdub.activeSeparationJob")
      } catch {}
    } finally {
      // if we reached here without success, the finally in the outer import will clean importing;
      // ensure overlay clears on fatal errors — on success we already set importing false via the finally of the resumed poll path above is handled by the outer catch
      const s = get()
      if (s.importing && jobId) {
        // if poll threw, ensure we don't leave stale overlay
        // (pollExistingJob clears active job on error; we also clear here)
      }
    }
  },

  runExport: async (filename, opts) => {
    const s = get()
    if (s.exporting) return
    if (!s.accompBuffer) {
      get().pushToast("error", "Export failed: no audio in this project.")
      return
    }
    const format = opts?.format ?? "wav"
    const keepOriginalVocals = opts?.keepOriginalVocals ?? false
    set({ exporting: true, exportModalOpen: false })
    try {
      if (format === "mp4") {
        // Host-side MP4 mux (the original BUILD PROMPT recipe): the browser
        // renders the new-voice track, the host's FFmpeg amix-es it with the
        // separated karaoke stem and copies the video stream.
        const synced = await get().saveProjectToHost()
        if (!synced || !get().activeProjectId) {
          throw new Error("project could not be saved to the host")
        }
        const newVoice = await newVoiceWav({
          clips: s.project.clips,
          takeBuffers: s.takeBuffers,
          duration: s.videoDuration,
          keepOriginalVocals,
          originalBuffer: s.originalBuffer,
          vocalsBuffer: s.vocalsBuffer,
          voiceGain: s.voiceGain,
        })
        const blob = await exportHostMp4({
          projectId: get().activeProjectId,
          filename,
          newVoice,
          voiceWeight: s.voiceGain,
          musicWeight: s.musicGain,
        })
        downloadBlob(blob, filename)
      } else {
        // In-browser WAV mixdown — always available, no host needed.
        await compileExport({
          accompaniment: s.accompBuffer,
          clips: s.project.clips,
          takeBuffers: s.takeBuffers,
          duration: s.videoDuration,
          voiceGain: s.voiceGain,
          musicGain: s.musicGain,
          filename,
          keepOriginalVocals,
          originalBuffer: s.originalBuffer,
          vocalsBuffer: s.vocalsBuffer,
        })
      }
      set({
        exporting: false,
        exportNotice: `Export complete — “${filename}” saved to your downloads folder.`,
      })
      setTimeout(() => {
        if (get().exportNotice) set({ exportNotice: null })
      }, 8000)
    } catch (err) {
      set({ exporting: false })
      if (format === "mp4") {
        const reason = err instanceof Error ? err.message : String(err)
        // Keep the deliverable flowing: fall back to the WAV mixdown.
        try {
          await compileExport({
            accompaniment: s.accompBuffer,
            clips: s.project.clips,
            takeBuffers: s.takeBuffers,
            duration: s.videoDuration,
            voiceGain: s.voiceGain,
            musicGain: s.musicGain,
            filename: filename.replace(/\.mp4$/i, "") + ".wav",
            keepOriginalVocals,
            originalBuffer: s.originalBuffer,
            vocalsBuffer: s.vocalsBuffer,
          })
          get().pushToast(
            "error",
            `MP4 export failed (${reason.slice(0, 120)}) — exported the WAV mixdown instead.`
          )
        } catch {
          get().pushToast("error", "Export failed: audio mix could not be rendered.")
        }
      } else {
        get().pushToast("error", "Export failed: audio mix could not be rendered.")
      }
    }
  },
}))

/** Convenience selector: the currently selected clip (stable ref while unchanged). */
export function selectSelectedClip(s: EzdubState): Clip | undefined {
  return s.project.clips.find((c) => c.id === s.selectedClipId)
}

/*
 * Dev-only QA hook (never present in production builds): lets automated tests inject a
 * recorded take so the export pipeline can be verified end-to-end without a microphone.
 * Also exposes a `fakeMic` toggle so the pre-roll flow can be exercised in headless
 * browsers that have no real microphone — beginTakeCapture skips the real getUserMedia
 * call and instead simulates a recording by setting recording=true and accepting an
 * injected buffer when stopRecording runs.
 */
declare global {
  interface Window {
    __ezdubTest?: {
      useStore: typeof useStore
      injectTake: (clipId: string, buffer: AudioBuffer) => void
      fakeMic: boolean
      /** When true, the next beginTakeCapture / stopRecording cycle uses a synthesized
          440Hz buffer instead of the real MediaRecorder. Lets QA verify the pre-roll
          flow + auto-stop end-to-end in headless browsers. */
      setFakeMic: (on: boolean) => void
    }
  }
}
if (process.env.NODE_ENV === "development" && typeof window !== "undefined") {
  window.__ezdubTest = {
    useStore,
    injectTake: (clipId, buffer) => {
      markTakeDirty(clipId)
      void idbPutTake(clipId, encodeWav(buffer)).catch(() => {})
      useStore.setState((s) => ({
        takeBuffers: { ...s.takeBuffers, [clipId]: buffer },
        project: {
          ...s.project,
          clips: s.project.clips.map((c) =>
            c.id === clipId ? { ...c, status: "recorded" as const } : c
          ),
        },
        takesSinceSave: s.takesSinceSave + 1,
        dirty: true,
      }))
    },
    fakeMic: false,
    setFakeMic: (on) => {
      window.__ezdubTest!.fakeMic = on
    },
  }

  /*
   * When fakeMic is on, the recorder module's start/stop methods are replaced so
   * the pre-roll flow can be exercised in headless browsers with no real
   * microphone. start() resolves immediately; stop() returns a synthesized
   * 440Hz buffer matching the recording clip's duration.
   */
  const fakeBufferFor = (durSec: number): AudioBuffer => {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    const ctx = new AC()
    const sr = ctx.sampleRate
    const buf = ctx.createBuffer(1, Math.floor(sr * durSec), sr)
    const data = buf.getChannelData(0)
    for (let i = 0; i < data.length; i++) {
      const t = i / sr
      data[i] = 0.3 * Math.sin(2 * Math.PI * 440 * t) * Math.exp(-t * 0.5)
    }
    void ctx.close().catch(() => {})
    return buf
  }

  const origStart = takeRecorder.start.bind(takeRecorder)
  const origStop = takeRecorder.stop.bind(takeRecorder)
  takeRecorder.start = async (onLevel: (level: number) => void) => {
    if (window.__ezdubTest?.fakeMic) {
      // Pretend the mic opened; level stays at 0 (silent stream) so the meter bar is calm.
      const tick = () => {
        onLevel(0)
        requestAnimationFrame(tick)
      }
      tick()
      return
    }
    return origStart(onLevel)
  }
  takeRecorder.stop = async () => {
    if (window.__ezdubTest?.fakeMic) {
      const s = useStore.getState()
      const clip = s.project.clips.find((c) => c.id === s.recordingClipId)
      const dur = clip ? Math.max(0.1, clip.endTime - clip.startTime) : 1
      const buf = fakeBufferFor(dur)
      return encodeWav(buf)
    }
    return origStop()
  }
}
