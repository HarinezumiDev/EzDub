import { useStore } from "@/store/useStore"
import { getAudioContext, normalizationGain, vocalMatchedGain } from "./audio"

export const media: { videoEl: HTMLVideoElement | null } = { videoEl: null }

let sources: AudioBufferSourceNode[] = []

export function stopAudio(): void {
  for (const s of sources) {
    try {
      s.stop()
    } catch {

    }
    try {
      s.disconnect()
    } catch {

    }
  }
  sources = []
}

let soloSource: AudioBufferSourceNode | null = null

export function stopTake(): void {
  if (!soloSource) return
  try {
    soloSource.onended = null
    soloSource.stop()
  } catch {

  }
  try {
    soloSource.disconnect()
  } catch {

  }
  soloSource = null
}

export function playTake(buffer: AudioBuffer, fromSeconds = 0): void {
  stopTake()
  stopAudio()
  const s = useStore.getState()
  const ctx = getAudioContext()
  if (ctx.state === "suspended") void ctx.resume()
  const clip = s.project.clips.find((c) => c.id === s.solo?.clipId)

  if (!clip || clip.status === "empty") return
  const rate = clip.takeSpeed

  const trimStart = Math.max(0, Math.min(clip?.takeTrimStart ?? 0, buffer.duration))
  const trimEndRaw = clip?.takeTrimEnd ?? null
  const trimEnd = trimEndRaw === null ? buffer.duration : Math.min(trimEndRaw, buffer.duration)
  const trimDur = Math.max(0, trimEnd - trimStart)
  if (trimDur <= 0.01) return
  const src = ctx.createBufferSource()
  src.buffer = buffer
  src.playbackRate.value = rate
  const g = ctx.createGain()
  g.gain.value = clip?.takeNormalized
    ? vocalMatchedGain(buffer, s.vocalsBuffer, clip) || normalizationGain(buffer)
    : 1.6
  src.connect(g)
  g.connect(ctx.destination)

  const startOffset = trimStart + Math.max(0, Math.min(fromSeconds, trimDur - 0.01))
  src.start(ctx.currentTime + 0.01, startOffset, trimDur - (startOffset - trimStart))
  src.onended = () => {
    if (soloSource === src) {
      soloSource = null

      if (useStore.getState().solo) useStore.setState({ solo: null })
    }
  }
  soloSource = src
}

export function scheduleAudio(fromTime: number): void {
  stopAudio()
  const s = useStore.getState()
  const ctx = getAudioContext()
  if (ctx.state === "suspended") void ctx.resume()
  const now = ctx.currentTime

  if (s.monitorMode === "original" && s.originalBuffer) {
    if (fromTime < s.originalBuffer.duration) {
      const src = ctx.createBufferSource()
      src.buffer = s.originalBuffer
      src.connect(ctx.destination)
      src.start(now, fromTime)
      sources.push(src)
    }
    return
  }

  if (!s.accompBuffer) return
  if (fromTime < s.accompBuffer.duration) {
    const accomp = ctx.createBufferSource()
    accomp.buffer = s.accompBuffer
    const ag = ctx.createGain()
    ag.gain.value = s.musicGain
    accomp.connect(ag)
    ag.connect(ctx.destination)
    accomp.start(now, fromTime)
    sources.push(accomp)
  }

  // During preroll/recording the user monitors only the backing track (or original),
  // not the previous take — recording is parallel with playback.
  if (s.recording || s.prerollActive) return

  // Multitrack mix: every recorded take plays on the timeline, so overlapping
  // clips on different tracks layer over each other (same as the export mix).
  const playable = s.project.clips.filter(
    (c) => c.status !== "empty" && s.takeBuffers[c.id]
  )
  for (const clip of playable) {
    const take = s.takeBuffers[clip.id]
    if (!take) continue
    const rate = clip.takeSpeed

    const trimStart = Math.max(0, Math.min(clip.takeTrimStart, take.duration))
    const trimEndRaw = clip.takeTrimEnd ?? null
    const trimEnd = trimEndRaw === null ? take.duration : Math.min(trimEndRaw, take.duration)
    const trimDur = Math.max(0, trimEnd - trimStart)
    if (trimDur > 0.01) {

      const takeStart = clip.startTime + clip.takeOffset / 1000
      const takeEnd = takeStart + trimDur / rate
      if (fromTime < takeEnd && takeStart < s.accompBuffer!.duration) {
        const src = ctx.createBufferSource()
        src.buffer = take
        src.playbackRate.value = rate
        const g = ctx.createGain()
        g.gain.value =
          (clip.takeNormalized ? vocalMatchedGain(take, s.vocalsBuffer, clip) : 1.6) * s.voiceGain
        src.connect(g)
        g.connect(ctx.destination)
        if (fromTime <= takeStart) {

          src.start(now + (takeStart - fromTime), trimStart, trimDur)
        } else {

          const elapsedTimeline = fromTime - takeStart
          const bufferOffset = trimStart + elapsedTimeline * rate
          const remainingBuffer = trimEnd - bufferOffset
          if (remainingBuffer > 0.01) {
            src.start(now, bufferOffset, remainingBuffer)
          }
        }
        sources.push(src)
      }
    }
  }
}

export function restartAudioIfPlaying(): void {
  const s = useStore.getState()
  if (s.playing && media.videoEl) scheduleAudio(media.videoEl.currentTime)
}

export function seekTo(t: number): void {
  const v = media.videoEl
  if (!v) return
  const dur = v.duration
  const clamped = dur && Number.isFinite(dur) ? Math.max(0, Math.min(t, dur - 0.01)) : Math.max(0, t)
  v.currentTime = clamped
  restartAudioIfPlaying()
}
