let sharedCtx: AudioContext | null = null

export function getAudioContext(): AudioContext {
  if (!sharedCtx) {
    const AC =
      window.AudioContext ??
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext
    sharedCtx = new AC()
  }
  return sharedCtx
}

export async function decodeAudioFile(data: ArrayBuffer): Promise<AudioBuffer> {
  return getAudioContext().decodeAudioData(data)
}

export async function decodeBlob(blob: Blob): Promise<AudioBuffer> {
  return getAudioContext().decodeAudioData(await blob.arrayBuffer())
}

export function computePeak(buffer: AudioBuffer): number {
  let peak = 0
  for (let c = 0; c < buffer.numberOfChannels; c++) {
    const d = buffer.getChannelData(c)
    for (let i = 0; i < d.length; i++) {
      const a = Math.abs(d[i])
      if (a > peak) peak = a
    }
  }
  return peak
}

export function findZeroCrossing(
  buffer: AudioBuffer,
  targetSec: number,
  maxWindowSec = 0.03
): number | null {
  const data = buffer.getChannelData(0)
  const sr = buffer.sampleRate
  const len = data.length
  if (len === 0 || sr <= 0) return null
  const center = Math.max(0, Math.min(Math.round(targetSec * sr), len - 1))
  if (data[center] === 0) return center / sr
  const sign = Math.sign(data[center])
  const maxOff = Math.max(1, Math.round(maxWindowSec * sr))
  for (let off = 1; off <= maxOff; off++) {
    const iBefore = center - off
    const iAfter = center + off
    if (iBefore >= 0 && Math.sign(data[iBefore]) !== sign) {
      let best = iBefore
      for (let j = iBefore; j < center; j++) {
        if (Math.abs(data[j]) < Math.abs(data[best])) best = j
      }
      return best / sr
    }
    if (iAfter < len && Math.sign(data[iAfter]) !== sign) {
      let best = center
      for (let j = center + 1; j <= iAfter; j++) {
        if (Math.abs(data[j]) < Math.abs(data[best])) best = j
      }
      return best / sr
    }
  }
  return null
}

export function computePeakRange(buffer: AudioBuffer, startSec: number, endSec: number): number {
  const data = buffer.getChannelData(0)
  const sr = buffer.sampleRate
  const a = Math.max(0, Math.floor(startSec * sr))
  const b = Math.min(data.length, Math.max(a + 1, Math.ceil(endSec * sr)))
  let peak = 0
  for (let i = a; i < b; i++) {
    const v = Math.abs(data[i])
    if (v > peak) peak = v
  }
  return peak
}

export function computeRmsRange(buffer: AudioBuffer, startSec: number, endSec: number): number {
  const data = buffer.getChannelData(0)
  const sr = buffer.sampleRate
  const a = Math.max(0, Math.floor(startSec * sr))
  const b = Math.min(data.length, Math.max(a + 1, Math.ceil(endSec * sr)))
  let sum = 0
  for (let i = a; i < b; i++) {
    sum += data[i] * data[i]
  }
  return Math.sqrt(sum / (b - a))
}

export function normalizationGain(buffer: AudioBuffer): number {
  const peak = computePeak(buffer)
  if (peak <= 0) return 1
  const target = Math.pow(10, -1 / 20)
  return Math.min(target / peak, 12)
}

export function applyPreamp(buffer: AudioBuffer, maxGain = 6): void {
  const peak = computePeak(buffer)
  if (peak <= 0 || peak >= 0.45) return
  const targetPeak = 0.5
  const gain = Math.min(targetPeak / peak, maxGain)
  if (gain <= 1.01) return
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = buffer.getChannelData(ch)
    for (let i = 0; i < data.length; i++) {
      let v = data[i] * gain
      if (v > 1) v = 1
      else if (v < -1) v = -1
      data[i] = v
    }
  }
}

export function vocalMatchedGain(
  take: AudioBuffer,
  vocals: AudioBuffer | null,
  clip?: { startTime: number; endTime: number; takeTrimStart: number; takeTrimEnd: number | null } | null
): number {
  if (!take) return 1
  const trimStart = Math.max(0, Math.min(clip?.takeTrimStart ?? 0, take.duration))
  const trimEnd = clip?.takeTrimEnd == null ? take.duration : Math.min(clip.takeTrimEnd, take.duration)
  const takeRms = computeRmsRange(take, trimStart, trimEnd)
  if (takeRms < 1e-4) return normalizationGain(take)
  if (!vocals || !clip) return normalizationGain(take)
  // RMS of original vocal for this clip's timeline — the “auto” reference
  const refStart = Math.max(0, clip.startTime)
  const refEnd = Math.min(vocals.duration, clip.endTime)
  if (refEnd <= refStart + 0.02) return normalizationGain(take)
  const refRms = computeRmsRange(vocals, refStart, refEnd)
  if (refRms < 1e-4) return normalizationGain(take)
  let gain = refRms / takeRms
  // Keep peaks under -1dB
  const peak = computePeakRange(take, trimStart, trimEnd)
  const targetPeak = Math.pow(10, -1 / 20)
  if (peak > 0) {
    const peakAfter = peak * gain
    if (peakAfter > targetPeak) gain = targetPeak / peak
  }
  // Allow up to 12× for very quiet mics, at least 0.5×
  gain = Math.min(Math.max(gain, 0.5), 12)
  return gain
}

export interface MixTake {
  buffer: AudioBuffer
  startAt: number
  speed: number
  gain: number
  bufferOffset?: number
  duration?: number
}

export async function renderDubMix(
  accompaniment: AudioBuffer | null,
  takes: MixTake[],
  duration: number,
  musicGain = 1
): Promise<AudioBuffer> {
  const sr = accompaniment?.sampleRate ?? 48000
  const frames = Math.max(1, Math.ceil((duration + 0.25) * sr))
  const ctx = new OfflineAudioContext(2, frames, sr)

  if (accompaniment) {
    const accompSrc = ctx.createBufferSource()
    accompSrc.buffer = accompaniment
    const accompGain = ctx.createGain()
    accompGain.gain.value = musicGain
    accompSrc.connect(accompGain)
    accompGain.connect(ctx.destination)
    accompSrc.start(0)
  }

  for (const take of takes) {
    if (!take.buffer) continue
    if (take.startAt >= duration) continue
    const rate = take.speed
    let startAt = Math.max(0, take.startAt)
    let offset = take.bufferOffset ?? 0
    if (take.startAt < 0) offset += -take.startAt * rate
    if (offset >= take.buffer.duration) continue
    const src = ctx.createBufferSource()
    src.buffer = take.buffer
    src.playbackRate.value = rate
    const g = ctx.createGain()
    g.gain.value = take.gain
    src.connect(g)
    g.connect(ctx.destination)
    src.start(startAt, offset, take.duration)
  }

  return ctx.startRendering()
}

export function encodeWav(buffer: AudioBuffer): Blob {
  const numCh = buffer.numberOfChannels
  const len = buffer.length
  const sr = buffer.sampleRate
  const bytesPerSample = 2
  const dataSize = len * numCh * bytesPerSample
  const ab = new ArrayBuffer(44 + dataSize)
  const view = new DataView(ab)

  const writeStr = (offset: number, str: string) => {
    for (let i = 0; i < str.length; i++) view.setUint8(offset + i, str.charCodeAt(i))
  }

  writeStr(0, "RIFF")
  view.setUint32(4, 36 + dataSize, true)
  writeStr(8, "WAVE")
  writeStr(12, "fmt ")
  view.setUint32(16, 16, true)
  view.setUint16(20, 1, true)
  view.setUint16(22, numCh, true)
  view.setUint32(24, sr, true)
  view.setUint32(28, sr * numCh * bytesPerSample, true)
  view.setUint16(32, numCh * bytesPerSample, true)
  view.setUint16(34, 16, true)
  writeStr(36, "data")
  view.setUint32(40, dataSize, true)

  const channels: Float32Array[] = []
  for (let c = 0; c < numCh; c++) channels.push(buffer.getChannelData(c))

  let offset = 44
  for (let i = 0; i < len; i++) {
    for (let c = 0; c < numCh; c++) {
      let s = channels[c][i]
      s = Math.max(-1, Math.min(1, s))
      view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true)
      offset += 2
    }
  }
  return new Blob([ab], { type: "audio/wav" })
}
