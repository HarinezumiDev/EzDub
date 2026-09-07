export interface SpeechSegment {
  start: number
  end: number
}

const WINDOW_SEC = 0.025
const HOP_SEC = 0.01
const OPEN_FRACTION = 0.12
const CLOSE_FRACTION = 0.06
const MERGE_GAP_SEC = 0.35
const PAD_SEC = 0.12
const MIN_SEGMENT_SEC = 0.25

function percentile(values: Float32Array, p: number): number {
  const sorted = Float32Array.from(values).sort()
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.round((sorted.length - 1) * p)))
  return sorted[idx]
}

export function detectSpeechSegments(buffer: AudioBuffer): SpeechSegment[] {
  const duration = buffer.duration
  if (duration < MIN_SEGMENT_SEC) return []

  const sr = buffer.sampleRate
  const windowLen = Math.max(1, Math.round(WINDOW_SEC * sr))
  const hop = Math.max(1, Math.round(HOP_SEC * sr))
  const frameCount = Math.max(1, Math.floor((buffer.length - windowLen) / hop) + 1)

  const env = new Float32Array(frameCount)
  const channels: Float32Array[] = []
  for (let c = 0; c < buffer.numberOfChannels; c++) channels.push(buffer.getChannelData(c))
  for (let f = 0; f < frameCount; f++) {
    const from = f * hop
    let peakRms = 0
    for (const ch of channels) {
      let sum = 0
      for (let i = from; i < from + windowLen && i < ch.length; i++) sum += ch[i] * ch[i]
      const rms = Math.sqrt(sum / windowLen)
      if (rms > peakRms) peakRms = rms
    }
    env[f] = peakRms
  }

  const noise = percentile(env, 0.2)
  const speech = percentile(env, 0.85)
  if (speech <= 1e-4) return []
  const range = speech - noise
  const openThresh = Math.max(noise + range * OPEN_FRACTION, 1e-4)
  const closeThresh = Math.max(noise + range * CLOSE_FRACTION, 0.5e-4)

  const closeHoldFrames = Math.round(0.3 / HOP_SEC)
  const raw: SpeechSegment[] = []
  let segStartFrame = -1
  let lastVoicedFrame = -1
  let belowCount = 0
  for (let f = 0; f < frameCount; f++) {
    const v = env[f]
    if (segStartFrame === -1) {
      if (v >= openThresh) {
        segStartFrame = f
        lastVoicedFrame = f
        belowCount = 0
      }
    } else if (v >= closeThresh) {
      lastVoicedFrame = f
      belowCount = 0
    } else if (++belowCount >= closeHoldFrames) {
      raw.push({ start: segStartFrame * HOP_SEC, end: lastVoicedFrame * HOP_SEC })
      segStartFrame = -1
      belowCount = 0
    }
  }
  if (segStartFrame !== -1) raw.push({ start: segStartFrame * HOP_SEC, end: lastVoicedFrame * HOP_SEC })

  const merged: SpeechSegment[] = []
  for (const seg of raw) {
    const prev = merged[merged.length - 1]
    if (prev && seg.start - prev.end < MERGE_GAP_SEC) prev.end = seg.end
    else merged.push({ ...seg })
  }

  const out: SpeechSegment[] = []
  for (const seg of merged) {
    const start = Math.max(0, seg.start - PAD_SEC)
    const end = Math.min(duration, seg.end + PAD_SEC)
    if (end - start >= MIN_SEGMENT_SEC) out.push({ start, end })
  }
  return out
}
