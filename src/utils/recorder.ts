function pickMimeType(): string | undefined {
  if (typeof MediaRecorder === "undefined") return undefined
  const candidates = [
    "audio/webm;codecs=opus",
    "audio/webm",
    "audio/mp4",
    "audio/ogg;codecs=opus",
  ]
  return candidates.find((m) => MediaRecorder.isTypeSupported(m))
}

export class TakeRecorder {
  private stream: MediaStream | null = null
  private recorder: MediaRecorder | null = null
  private ctx: AudioContext | null = null
  private analyser: AnalyserNode | null = null
  private mediaSource: MediaStreamAudioSourceNode | null = null
  private raf = 0
  private chunks: Blob[] = []
  private active = false
  private ownsCtx = false

  get isRecording(): boolean {
    return this.active
  }

  async start(onLevel: (level: number) => void): Promise<void> {
    // Disable browser audio processing — for dubbing the mic must capture raw voice
    // while the backing track plays through speakers. AEC/NS/AGC would try to cancel
    // the speaker leakage and cause ducking + “under water” artefacts.
    this.stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        echoCancellation: false,
        autoGainControl: false,
        noiseSuppression: false,
        channelCount: 1,
        sampleRate: 48000,
      } as MediaTrackConstraints,
    })
    const mimeType = pickMimeType()
    // Use higher bitrate for Opus so voice is not “under water”.
    const recorderOpts: MediaRecorderOptions = {}
    if (mimeType) recorderOpts.mimeType = mimeType
    // @ts-ignore — audioBitsPerSecond is supported in Chromium/Firefox but not in lib.dom types for all browsers
    try {
      if (MediaRecorder.isTypeSupported(mimeType ?? "audio/webm")) recorderOpts.audioBitsPerSecond = 128000
    } catch {}
    this.recorder = new MediaRecorder(this.stream, recorderOpts)
    this.chunks = []
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data)
    }

    // Re-use shared context for level meter when possible — avoids a second AudioContext
    // competing for hardware and keeps sampleRate in sync with playback.
    try {
      const { getAudioContext } = await import("./audio")
      this.ctx = getAudioContext()
      this.ownsCtx = false
      if (this.ctx.state === "suspended") await this.ctx.resume().catch(() => {})
    } catch {
      this.ctx = new AudioContext({ sampleRate: 48000 } as AudioContextOptions)
      this.ownsCtx = true
    }
    const src = this.ctx.createMediaStreamSource(this.stream)
    this.mediaSource = src
    this.analyser = this.ctx.createAnalyser()
    this.analyser.fftSize = 1024
    // Do NOT connect analyser to destination — we only want metering, not speaker feedback.
    src.connect(this.analyser)
    const data = new Float32Array(this.analyser.fftSize)
    const tick = () => {
      if (!this.analyser) return
      this.analyser.getFloatTimeDomainData(data)
      let sum = 0
      for (let i = 0; i < data.length; i++) sum += data[i] * data[i]
      const rms = Math.sqrt(sum / data.length)
      onLevel(Math.min(1, rms * 3))
      this.raf = requestAnimationFrame(tick)
    }
    tick()

    this.recorder.start(100)
    this.active = true
  }

  async stop(): Promise<Blob> {
    const recorder = this.recorder
    if (!recorder) {
      this.cleanup()
      return new Blob([], { type: "audio/webm" })
    }
    return new Promise<Blob>((resolve) => {
      recorder.onstop = () => {
        const blob = new Blob(this.chunks, { type: recorder.mimeType || "audio/webm" })
        this.cleanup()
        resolve(blob)
      }
      recorder.stop()
    })
  }

  private cleanup() {
    cancelAnimationFrame(this.raf)
    this.stream?.getTracks().forEach((t) => t.stop())
    try {
      this.mediaSource?.disconnect()
    } catch {}
    try {
      this.analyser?.disconnect()
    } catch {}
    // Only close the AudioContext if we created it — never close the shared playback context.
    if (this.ownsCtx) void this.ctx?.close().catch(() => {})
    this.stream = null
    this.ctx = null
    this.mediaSource = null
    this.analyser = null
    this.recorder = null
    this.active = false
    this.ownsCtx = false
  }
}

export const takeRecorder = new TakeRecorder()
