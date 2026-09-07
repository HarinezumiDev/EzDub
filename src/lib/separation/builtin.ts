import { spawn, execFile, type ChildProcess } from "node:child_process";
import { closeSync, existsSync, openSync, readFileSync, readSync, statSync, writeSync } from "node:fs";
import path from "node:path";
import type { SeparationQuality } from "./types";
import { JobAbortedError } from "./jobs";

export interface BuiltinRunOptions {
  inputPath: string;
  jobDir: string;
  quality: SeparationQuality;
  onProgress?: (progress: number, stage: string) => void;
  signal?: AbortSignal;
  registerChild?: (cp: ChildProcess) => void;
}

export interface BuiltinRunResult {
  vocalsPath: string;
  accompanimentPath: string;
  sampleRate: number;
  durationSec: number;
  params: BuiltinParams;
}

export interface BuiltinParams {
  fft: number;
  hop: number;

  kernelTime: number;

  kernelFreq: number;
  passes: number;

  temporalSmooth: number;

  softGate: number;
  maskFloor: number;

  vocalEmphasis: number;

  centerWeight: number;
  mode: "shared" | "perChannel" | "mid" | "midSide";
}

const CHUNK_SECONDS = 20;
const MAX_SYNC_FRAMES = 192;

export const BUILTIN_PARAMS: Record<SeparationQuality, BuiltinParams> = {
  fast: {
    fft: 1024, hop: 256, kernelTime: 7, kernelFreq: 3, passes: 1,
    temporalSmooth: 0, softGate: 0, maskFloor: 0.02, vocalEmphasis: 0.5, centerWeight: 0, mode: "shared",
  },
  balanced: {
    fft: 2048, hop: 512, kernelTime: 11, kernelFreq: 5, passes: 2,
    temporalSmooth: 0, softGate: 0, maskFloor: 0.02, vocalEmphasis: 0.65, centerWeight: 0, mode: "perChannel",
  },
  high: {
    fft: 4096, hop: 1024, kernelTime: 17, kernelFreq: 7, passes: 2,
    temporalSmooth: 0.35, softGate: 0, maskFloor: 0.015, vocalEmphasis: 0.8, centerWeight: 0.5, mode: "mid",
  },
  maximum: {
    fft: 8192, hop: 2048, kernelTime: 23, kernelFreq: 11, passes: 3,
    temporalSmooth: 0.5, softGate: 0.12, maskFloor: 0.01, vocalEmphasis: 0.9, centerWeight: 1, mode: "midSide",
  },
};

function yieldToEventLoop(): Promise<void> {
  return new Promise<void>((resolve) => setImmediate(resolve));
}

function checkAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw new JobAbortedError();
}

function openWrite(filePath: string): number {
  return openSync(filePath, "w");
}

interface Twiddles {
  cos: Float64Array;
  sin: Float64Array;
}

const twiddleCache = new Map<number, Twiddles>();

function getTwiddles(n: number): Twiddles {
  const cached = twiddleCache.get(n);
  if (cached) return cached;
  const cos = new Float64Array(n / 2);
  const sin = new Float64Array(n / 2);
  for (let k = 0; k < n / 2; k++) {
    cos[k] = Math.cos((2 * Math.PI * k) / n);
    sin[k] = Math.sin((2 * Math.PI * k) / n);
  }
  const tw: Twiddles = { cos, sin };
  twiddleCache.set(n, tw);
  return tw;
}

export function fftInPlace(re: Float64Array, im: Float64Array, n: number, inverse: boolean): void {
  const { cos, sin } = getTwiddles(n);

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) {
      const tr = re[i]; re[i] = re[j]; re[j] = tr;
      const ti = im[i]; im[i] = im[j]; im[j] = ti;
    }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const half = len >> 1;
    const step = n / len;
    for (let base = 0; base < n; base += len) {
      for (let k = 0; k < half; k++) {
        const tw = k * step;

        const wr = cos[tw];
        const wi = inverse ? sin[tw] : -sin[tw];
        const a = base + k;
        const b = a + half;
        const xr = re[b] * wr - im[b] * wi;
        const xi = re[b] * wi + im[b] * wr;
        re[b] = re[a] - xr;
        im[b] = im[a] - xi;
        re[a] += xr;
        im[a] += xi;
      }
    }
  }

  if (inverse) {
    const inv = 1 / n;
    for (let i = 0; i < n; i++) {
      re[i] *= inv;
      im[i] *= inv;
    }
  }
}

function medianFilter1D(
  src: Float32Array,
  dst: Float32Array,
  count: number,
  stride: number,
  offset: number,
  kernel: number,
): void {
  if (count <= 0) return;
  if (kernel <= 1) {
    for (let i = 0; i < count; i++) dst[offset + i * stride] = src[offset + i * stride];
    return;
  }
  let k = kernel % 2 === 0 ? kernel + 1 : kernel;
  if (k > count * 2 - 1) k = count * 2 - 1 > 0 ? count * 2 - 1 : 1;
  if (k <= 1) {
    for (let i = 0; i < count; i++) dst[offset + i * stride] = src[offset + i * stride];
    return;
  }
  const half = k >> 1;
  const sorted = new Float32Array(k);
  let len = 0;
  let lo = 0;
  let hi = -1;

  const insertValue = (v: number) => {
    let j = len;
    while (j > 0 && sorted[j - 1] > v) {
      sorted[j] = sorted[j - 1];
      j--;
    }
    sorted[j] = v;
    len++;
  };

  const removeValue = (v: number) => {
    let j = 0;
    while (j < len && sorted[j] !== v) j++;
    if (j >= len) return;
    for (let t = j; t < len - 1; t++) sorted[t] = sorted[t + 1];
    len--;
  };

  for (let i = 0; i < count; i++) {
    const tLo = i - half > 0 ? i - half : 0;
    const tHi = i + half < count - 1 ? i + half : count - 1;
    while (lo < tLo) {
      removeValue(src[offset + lo * stride]);
      lo++;
    }
    while (hi < tHi) {
      hi++;
      insertValue(src[offset + hi * stride]);
    }
    const n = hi - lo + 1;
    const mid = n >> 1;
    const val = n % 2 === 1 ? sorted[mid] : 0.5 * (sorted[mid - 1] + sorted[mid]);
    dst[offset + i * stride] = val;
  }
}

function vocalBandWeights(bins: number, fft: number, sampleRate: number, depth: number): Float32Array {
  const w = new Float32Array(bins);
  const lowFloor = 1 - 0.5 * depth;
  const highFloor = 1 - 0.18 * depth;
  for (let b = 0; b < bins; b++) {
    const f = (b * sampleRate) / fft;
    let v: number;
    if (f < 70) v = lowFloor;
    else if (f < 120) v = lowFloor + ((1 - lowFloor) * (f - 70)) / 50;
    else if (f < 7000) v = 1;
    else if (f < 11000) v = 1 - ((1 - highFloor) * (f - 7000)) / 4000;
    else v = highFloor;
    w[b] = v;
  }
  return w;
}

interface WavHeader {
  sampleRate: number;
  channels: number;
  bitsPerSample: number;
  format: number;
  dataOffset: number;
  dataLength: number;
}

function parseWavHeader(buf: Buffer): WavHeader {
  if (buf.length < 44) throw new Error("Built-in engine: file is too small to be a WAV file.");
  if (buf.toString("ascii", 0, 4) !== "RIFF" || buf.toString("ascii", 8, 12) !== "WAVE") {
    throw new Error("Built-in engine: not a RIFF/WAVE file.");
  }
  let pos = 12;
  let header: WavHeader | null = null;
  let sawFmt = false;
  while (pos + 8 <= buf.length) {
    const id = buf.toString("ascii", pos, pos + 4);
    let size = buf.readUInt32LE(pos + 4);
    const dataStart = pos + 8;
    if (id === "fmt " && size >= 16) {
      let format = buf.readUInt16LE(dataStart);
      const channels = buf.readUInt16LE(dataStart + 2);
      const sampleRate = buf.readUInt32LE(dataStart + 4);
      const bitsPerSample = buf.readUInt16LE(dataStart + 14);
      if (format === 0xfffe && size >= 40) {

        format = buf.readUInt16LE(dataStart + 24);
      }
      header = { sampleRate, channels, bitsPerSample, format, dataOffset: -1, dataLength: 0 };
      sawFmt = true;
    } else if (id === "data") {
      if (size === 0 || size === 0xffffffff || dataStart + size > buf.length) {
        size = Math.max(0, buf.length - dataStart);
      }
      if (header) {
        header.dataOffset = dataStart;
        header.dataLength = size;
      }
    }
    pos = dataStart + size + (size & 1);
    if (size === 0 && id !== "data") break;
  }
  if (!header || !sawFmt) throw new Error("Built-in engine: WAV header has no fmt chunk.");
  if (header.dataOffset < 0) throw new Error("Built-in engine: WAV file has no data chunk.");
  return header;
}

interface DecodedAudio {
  left: Float32Array;
  right: Float32Array;
  sampleRate: number;
  frames: number;
}

function decodeWavToStereo(buf: Buffer): DecodedAudio {
  const h = parseWavHeader(buf);
  if (h.format !== 1 && h.format !== 3) {
    throw new Error(
      `Built-in engine: unsupported WAV codec (format tag ${h.format}). Upload PCM or IEEE-float WAV.`,
    );
  }
  if (h.channels < 1 || h.channels > 64) {
    throw new Error(`Built-in engine: unsupported channel count (${h.channels}).`);
  }
  const bytesPerSample = h.bitsPerSample / 8;
  if (!Number.isInteger(bytesPerSample) || bytesPerSample < 1) {
    throw new Error(`Built-in engine: unsupported bit depth (${h.bitsPerSample}).`);
  }
  const blockAlign = h.channels * bytesPerSample;
  const frames = Math.floor(h.dataLength / blockAlign);
  if (frames <= 0) throw new Error("Built-in engine: input WAV contains no audio frames.");

  const left = new Float32Array(frames);
  const right = new Float32Array(frames);
  const data = h.dataOffset;

  const readSample = (frame: number, channel: number): number => {
    const pos = data + frame * blockAlign + channel * bytesPerSample;
    if (h.format === 3) {
      if (h.bitsPerSample === 32) return buf.readFloatLE(pos);
      if (h.bitsPerSample === 64) return buf.readDoubleLE(pos);
      throw new Error(`Built-in engine: unsupported float bit depth (${h.bitsPerSample}).`);
    }

    if (h.bitsPerSample === 8) return (buf.readUInt8(pos) - 128) / 128;
    if (h.bitsPerSample === 16) return buf.readInt16LE(pos) / 32768;
    if (h.bitsPerSample === 24) {
      const b0 = buf.readUInt8(pos);
      const b1 = buf.readUInt8(pos + 1);
      const b2 = buf.readUInt8(pos + 2);
      let v = (b2 << 16) | (b1 << 8) | b0;
      if (v & 0x800000) v |= ~0xffffff;
      return v / 8388608;
    }
    if (h.bitsPerSample === 32) return buf.readInt32LE(pos) / 2147483648;
    throw new Error(`Built-in engine: unsupported PCM bit depth (${h.bitsPerSample}).`);
  };

  if (h.channels === 1) {
    for (let i = 0; i < frames; i++) {
      const v = readSample(i, 0);
      left[i] = v;
      right[i] = v;
    }
  } else {

    for (let i = 0; i < frames; i++) {
      left[i] = readSample(i, 0);
      right[i] = readSample(i, 1);
    }
  }
  return { left, right, sampleRate: h.sampleRate, frames };
}

class Pcm16StereoWavWriter {
  private fd: number;
  private dataBytes = 0;
  private scratch: Int16Array;

  constructor(filePath: string, private sampleRate: number) {
    this.fd = openWrite(filePath);
    const header = Buffer.alloc(44);
    header.write("RIFF", 0, "ascii");
    header.writeUInt32LE(0, 4);
    header.write("WAVE", 8, "ascii");
    header.write("fmt ", 12, "ascii");
    header.writeUInt32LE(16, 16);
    header.writeUInt16LE(1, 20);
    header.writeUInt16LE(2, 22);
    header.writeUInt32LE(this.sampleRate, 24);
    header.writeUInt32LE(this.sampleRate * 4, 28);
    header.writeUInt16LE(4, 32);
    header.writeUInt16LE(16, 34);
    header.write("data", 36, "ascii");
    header.writeUInt32LE(0, 40);
    writeSync(this.fd, header);
    this.scratch = new Int16Array(8192 * 2);
  }

  writeChunk(left: Float32Array, right: Float32Array, offset: number, count: number): void {
    let pos = offset;
    let remaining = count;
    while (remaining > 0) {
      const n = Math.min(remaining, this.scratch.length >> 1);
      for (let i = 0; i < n; i++) {
        let l = left[pos + i];
        let r = right[pos + i];
        if (l > 1) l = 1; else if (l < -1) l = -1;
        if (r > 1) r = 1; else if (r < -1) r = -1;
        this.scratch[i * 2] = (l * 32767) | 0;
        this.scratch[i * 2 + 1] = (r * 32767) | 0;
      }
      const buf = Buffer.from(this.scratch.buffer, 0, n * 4);
      writeSync(this.fd, buf);
      this.dataBytes += n * 4;
      pos += n;
      remaining -= n;
    }
  }

  close(): void {
    const sizes = Buffer.alloc(4);
    sizes.writeUInt32LE(36 + this.dataBytes, 0);
    writeSync(this.fd, sizes, 0, 4, 4);
    sizes.writeUInt32LE(this.dataBytes, 0);
    writeSync(this.fd, sizes, 0, 4, 40);
    closeSync(this.fd);
  }
}

let ffmpegPathCache: string | null | undefined;

function findFfmpeg(): Promise<string | null> {
  if (ffmpegPathCache !== undefined) return Promise.resolve(ffmpegPathCache);
  return new Promise((resolve) => {
    try {
      execFile("which", ["ffmpeg"], { timeout: 3000 }, (err, stdout) => {
        ffmpegPathCache = err ? null : stdout.trim() || null;
        resolve(ffmpegPathCache);
      });
    } catch {
      ffmpegPathCache = null;
      resolve(null);
    }
  });
}

function isWavFile(filePath: string): boolean {
  try {
    const fd = openSync(filePath, "r");
    try {
      const buf = Buffer.alloc(12);
      const bytesRead = readSync(fd, buf, 0, buf.length, 0);
      return (
        bytesRead >= 12 &&
        buf.toString("ascii", 0, 4) === "RIFF" &&
        buf.toString("ascii", 8, 12) === "WAVE"
      );
    } finally {
      closeSync(fd);
    }
  } catch {
    return false;
  }
}

async function convertToWav(
  inputPath: string,
  jobDir: string,
  opts: BuiltinRunOptions,
): Promise<string> {
  if (isWavFile(inputPath)) return inputPath;
  const ffmpeg = await findFfmpeg();
  if (!ffmpeg) {
    throw new Error(
      "Built-in engine: the uploaded file is not a WAV and ffmpeg is not installed on the host. Please upload a WAV file (PCM 16/24-bit or IEEE float).",
    );
  }
  const outPath = path.join(jobDir, "input-decoded.wav");
  opts.onProgress?.(0.03, "Converting input to WAV (ffmpeg)");
  const cp = spawn(ffmpeg, [
    "-nostdin", "-hide_banner", "-loglevel", "error", "-y",
    "-i", inputPath, "-ac", "2", "-c:a", "pcm_s16le", outPath,
  ], { stdio: ["ignore", "pipe", "pipe"] });
  opts.registerChild?.(cp);
  if (opts.signal) {
    const onAbort = () => {
      try { cp.kill("SIGKILL"); } catch {  }
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
    cp.once("exit", () => opts.signal?.removeEventListener("abort", onAbort));
  }
  let stderr = "";
  cp.stderr?.on("data", (d: Buffer) => {
    stderr = (stderr + d.toString("utf8")).slice(-2000);
  });
  const code = await new Promise<number | null>((resolve) => {
    cp.once("error", () => resolve(-1));
    cp.once("exit", (c) => resolve(c));
  });
  checkAborted(opts.signal);
  if (code !== 0) {
    throw new Error(
      `Built-in engine: ffmpeg failed to convert the input${stderr ? `:\n${stderr.trim()}` : ""}`,
    );
  }
  if (!existsSync(outPath)) {
    throw new Error("Built-in engine: ffmpeg produced no output.");
  }
  return outPath;
}

interface ChunkPlan {
  coreStart: number;
  coreLen: number;
  index: number;
  totalChunks: number;
}

function planChunks(total: number, coreSamples: number): ChunkPlan[] {
  const chunks: ChunkPlan[] = [];
  const totalChunks = Math.max(1, Math.ceil(total / coreSamples));
  let start = 0;
  while (start < total) {
    const len = Math.min(coreSamples, total - start);
    chunks.push({ coreStart: start, coreLen: len, index: chunks.length, totalChunks });
    start += len;
  }
  if (chunks.length === 0) {
    chunks.push({ coreStart: 0, coreLen: 0, index: 0, totalChunks: 1 });
  }
  return chunks;
}

interface MaskComputationContext {
  F: number;
  B: number;
  params: BuiltinParams;
  weights: Float32Array;
  tick: (fractionWithinPass: number) => void;
}

function computeVocalMask(mag: Float32Array, ctx: MaskComputationContext): Float32Array {
  const { F, B, params, weights, tick } = ctx;
  const kT = params.kernelTime;
  const kF = params.kernelFreq;
  const eps = 1e-10;

  const harmonic = new Float32Array(F * B);
  const percussive = new Float32Array(F * B);
  const mask = new Float32Array(F * B);

  tick(0.05);
  for (let b = 0; b < B; b++) {
    medianFilter1D(mag, harmonic, F, B, b, kT);
  }
  tick(0.25);
  for (let t = 0; t < F; t++) {
    medianFilter1D(mag, percussive, B, 1, t * B, kF);
  }
  tick(0.45);
  for (let i = 0; i < F * B; i++) {
    const b = i % B;
    const wv = weights[b];
    const h = harmonic[i] * wv;
    const num = h * h;
    const den = num + percussive[i] * percussive[i] + eps;
    mask[i] = params.maskFloor + (1 - params.maskFloor) * (num / den);
  }
  tick(0.6);

  if (params.passes >= 2) {
    const vocal = new Float32Array(F * B);
    for (let i = 0; i < F * B; i++) vocal[i] = mag[i] * mask[i];
    tick(0.7);
    const kT2 = Math.max(3, (kT >> 1) | 1);
    const vocalHarm = new Float32Array(F * B);
    for (let b = 0; b < B; b++) {
      medianFilter1D(vocal, vocalHarm, F, B, b, kT2);
    }
    tick(0.85);
    for (let i = 0; i < F * B; i++) {
      const resid = mag[i] - vocal[i];
      const r = resid > 0 ? resid : 0;
      const num = vocalHarm[i] * vocalHarm[i];
      const den = num + r * r + eps;
      const wiener = num / den;
      mask[i] = 0.35 * mask[i] + 0.65 * (params.maskFloor + (1 - params.maskFloor) * wiener);
    }
    tick(0.95);
  }

  if (params.passes >= 3) {
    const vocal = new Float32Array(F * B);
    for (let i = 0; i < F * B; i++) vocal[i] = mag[i] * mask[i];
    const kT3 = Math.max(3, (kT >> 1) | 1);
    const vocalHarm = new Float32Array(F * B);
    for (let b = 0; b < B; b++) {
      medianFilter1D(vocal, vocalHarm, F, B, b, kT3);
    }
    for (let i = 0; i < F * B; i++) {
      const resid = mag[i] - vocal[i];
      const r = resid > 0 ? resid : 0;
      const num = vocalHarm[i] * vocalHarm[i];
      const den = num + r * r + eps;
      mask[i] = 0.25 * mask[i] + 0.75 * (num / den);
    }
  }

  if (params.temporalSmooth > 0) {
    const beta = params.temporalSmooth;
    for (let b = 0; b < B; b++) {
      let prev = mask[b];
      for (let t = 1; t < F; t++) {
        const idx = t * B + b;
        const smoothed = (1 - beta) * mask[idx] + beta * prev;
        mask[idx] = smoothed;
        prev = smoothed;
      }
    }
  }

  if (params.softGate > 0) {
    const g = params.softGate;
    const g2 = g * g;
    for (let i = 0; i < F * B; i++) {
      const m = mask[i];
      mask[i] = (m * m) / (m * m + g2 + eps);
    }
  }

  for (let i = 0; i < F * B; i++) {
    const m = mask[i];
    mask[i] = m < 0 ? 0 : m > 1 ? 1 : m;
  }
  tick(1);
  return mask;
}

function istftMasked(
  specRe: Float32Array,
  specIm: Float32Array,
  mask: Float32Array,
  frames: number,
  fft: number,
  hop: number,
  win: Float64Array,
  scratchRe: Float64Array,
  scratchIm: Float64Array,
  outLen: number,
): Float32Array {
  const N = fft;
  const B = fft / 2 + 1;
  const acc = new Float32Array(outLen);
  const wsum = new Float64Array(outLen);
  for (let t = 0; t < frames; t++) {
    for (let i = 0; i < N; i++) {
      scratchRe[i] = specRe[t * N + i];
      scratchIm[i] = specIm[t * N + i];
    }
    for (let b = 0; b < B; b++) {
      const m = mask[t * B + b];
      if (b === 0 || b === N / 2) {
        scratchRe[b] *= m;
        scratchIm[b] *= m;
      } else {
        scratchRe[b] *= m;
        scratchIm[b] *= m;
        const mirror = N - b;
        scratchRe[mirror] *= m;
        scratchIm[mirror] *= m;
      }
    }
    fftInPlace(scratchRe, scratchIm, N, true);
    const base = t * hop;
    for (let i = 0; i < N; i++) {
      acc[base + i] += scratchRe[i] * win[i];
      wsum[base + i] += win[i] * win[i];
    }
  }
  for (let i = 0; i < outLen; i++) {
    const w = wsum[i];
    acc[i] = w > 1e-4 ? acc[i] / w : 0;
  }
  return acc;
}

export async function runBuiltinSeparation(opts: BuiltinRunOptions): Promise<BuiltinRunResult> {
  const { onProgress } = opts;
  onProgress?.(0.02, "Reading input audio");

  const wavPath = await convertToWav(opts.inputPath, opts.jobDir, opts);
  let raw: Buffer;
  try {
    raw = readFileSync(wavPath);
  } catch (err) {
    throw new Error(`Built-in engine: could not read the input file (${err instanceof Error ? err.message : String(err)})`);
  }
  if (raw.length === 0) throw new Error("Built-in engine: the uploaded file is empty.");

  const audio = decodeWavToStereo(raw);
  const total = audio.frames;
  const sampleRate = audio.sampleRate;
  const durationSec = total / sampleRate;
  if (durationSec > 30 * 60) {
    onProgress?.(0.05, "Warning: input is longer than 30 minutes — processing will take a while");
  }

  const params = BUILTIN_PARAMS[opts.quality];
  const N = params.fft;
  const hop = params.hop;
  const B = N / 2 + 1;
  const win = new Float64Array(N);
  for (let i = 0; i < N; i++) win[i] = 0.5 * (1 - Math.cos((2 * Math.PI * i) / (N - 1)));
  const weights = vocalBandWeights(B, N, sampleRate, params.vocalEmphasis);

  const coreSamples = Math.max(hop, Math.round((CHUNK_SECONDS * sampleRate) / hop) * hop);
  const contextSamples = Math.ceil((N + params.kernelTime * hop + hop) / hop) * hop;
  const chunks = planChunks(total, coreSamples);

  const vocalsPath = path.join(opts.jobDir, "vocals.wav");
  const accompanimentPath = path.join(opts.jobDir, "accompaniment.wav");
  const vocalsWriter = new Pcm16StereoWavWriter(vocalsPath, sampleRate);
  const accompanimentWriter = new Pcm16StereoWavWriter(accompanimentPath, sampleRate);

  const scratchRe = new Float64Array(N);
  const scratchIm = new Float64Array(N);

  const qualityLabel = opts.quality.charAt(0).toUpperCase() + opts.quality.slice(1);

  try {
    onProgress?.(0.06, `Analyzing spectrum (${qualityLabel} profile: FFT ${N})`);

    for (const chunk of chunks) {
      checkAborted(opts.signal);
      const required = 2 * contextSamples + chunk.coreLen;
      const frames = Math.max(1, Math.ceil((required - N) / hop) + 1);
      const segLen = (frames - 1) * hop + N;
      const segStart = chunk.coreStart - contextSamples;

      const segL = new Float32Array(segLen);
      const segR = new Float32Array(segLen);
      for (let i = 0; i < segLen; i++) {
        const g = segStart + i;
        if (g >= 0 && g < total) {
          segL[i] = audio.left[g];
          segR[i] = audio.right[g];
        }
      }

      const chunkBase = 0.06 + 0.9 * (chunk.coreStart / Math.max(1, total));
      const chunkSpan = 0.9 * (chunk.coreLen / Math.max(1, total));
      let phase = 0;
      const reportPhase = () => {
        onProgress?.(
          chunkBase + chunkSpan * phase,
          `Processing ${qualityLabel.toLowerCase()} (chunk ${chunk.index + 1}/${chunk.totalChunks})`,
        );
      };
      reportPhase();

      {
        let yieldCounter = 0;

        const channels: Float32Array[] = [segL, segR];
        const specRe: Float32Array[] = [];
        const specIm: Float32Array[] = [];
        const mag: Float32Array[] = [];
        for (let ch = 0; ch < 2; ch++) {
          const re = new Float32Array(frames * N);
          const im = new Float32Array(frames * N);
          const m = new Float32Array(frames * B);
          for (let t = 0; t < frames; t++) {
            const base = t * hop;
            for (let i = 0; i < N; i++) {
              scratchRe[i] = channels[ch][base + i] * win[i];
              scratchIm[i] = 0;
            }
            fftInPlace(scratchRe, scratchIm, N, false);
            for (let i = 0; i < N; i++) {
              re[t * N + i] = scratchRe[i];
              im[t * N + i] = scratchIm[i];
            }
            for (let b = 0; b < B; b++) {
              const rr = scratchRe[b];
              const ii = scratchIm[b];
              m[t * B + b] = Math.sqrt(rr * rr + ii * ii);
            }
            if (++yieldCounter >= MAX_SYNC_FRAMES) {
              yieldCounter = 0;
              checkAborted(opts.signal);
              phase = (ch * frames + t) / Math.max(1, 2 * frames) * 0.35;
              reportPhase();
              await yieldToEventLoop();
            }
          }
          specRe.push(re);
          specIm.push(im);
          mag.push(m);
        }
        phase = 0.35;
        reportPhase();

        const maskCtx: MaskComputationContext = {
          F: frames,
          B,
          params,
          weights,
          tick: (frac) => {
            phase = 0.35 + 0.4 * Math.max(0, Math.min(1, frac));
            reportPhase();
          },
        };

        let maskL: Float32Array;
        let maskR: Float32Array;
        if (params.mode === "shared") {
          const mixed = new Float32Array(frames * B);
          for (let i = 0; i < frames * B; i++) {
            const a = mag[0][i];
            const b = mag[1][i];
            mixed[i] = a > b ? a : b;
          }
          const mask = computeVocalMask(mixed, maskCtx);
          maskL = mask;
          maskR = mask;
          await yieldToEventLoop();
        } else if (params.mode === "perChannel") {
          maskL = computeVocalMask(mag[0], maskCtx);
          await yieldToEventLoop();
          checkAborted(opts.signal);
          maskR = computeVocalMask(mag[1], maskCtx);
          await yieldToEventLoop();
        } else {

          const mid = new Float32Array(frames * B);
          for (let i = 0; i < frames * B; i++) mid[i] = 0.5 * (mag[0][i] + mag[1][i]);
          const mask = computeVocalMask(mid, maskCtx);
          if (params.centerWeight > 0) {
            const beta = params.centerWeight;
            const eps = 1e-10;
            for (let i = 0; i < frames * B; i++) {
              const a = mag[0][i];
              const b = mag[1][i];
              const center = (2 * Math.min(a, b)) / (a + b + eps);
              mask[i] *= Math.pow(center, beta);
            }
          }
          maskL = mask;
          maskR = mask;
          await yieldToEventLoop();
        }
        checkAborted(opts.signal);

        phase = 0.75;
        reportPhase();
        const vocalL = istftMasked(specRe[0], specIm[0], maskL, frames, N, hop, win, scratchRe, scratchIm, segLen);
        await yieldToEventLoop();
        checkAborted(opts.signal);
        phase = 0.85;
        reportPhase();
        const vocalR = istftMasked(specRe[1], specIm[1], maskR, frames, N, hop, win, scratchRe, scratchIm, segLen);
        await yieldToEventLoop();
        checkAborted(opts.signal);

        if (params.mode === "midSide") {
          const midBlend = 0.55;
          for (let i = 0; i < segLen; i++) {
            const mid = 0.5 * (vocalL[i] + vocalR[i]);
            vocalL[i] = (1 - midBlend) * vocalL[i] + midBlend * mid;
            vocalR[i] = (1 - midBlend) * vocalR[i] + midBlend * mid;
          }
        }

        phase = 0.95;
        reportPhase();
        const coreOffset = contextSamples;
        const coreLen = chunk.coreLen;
        const accL = new Float32Array(coreLen);
        const accR = new Float32Array(coreLen);
        for (let i = 0; i < coreLen; i++) {
          const g = chunk.coreStart + i;
          const inL = g >= 0 && g < total ? audio.left[g] : 0;
          const inR = g >= 0 && g < total ? audio.right[g] : 0;
          accL[i] = inL - vocalL[coreOffset + i];
          accR[i] = inR - vocalR[coreOffset + i];
        }
        vocalsWriter.writeChunk(vocalL, vocalR, coreOffset, coreLen);
        accompanimentWriter.writeChunk(accL, accR, 0, coreLen);
      }

      onProgress?.(chunkBase + chunkSpan, `Processed chunk ${chunk.index + 1}/${chunk.totalChunks}`);
      await yieldToEventLoop();
    }

    onProgress?.(0.97, "Writing stems");
  } finally {
    vocalsWriter.close();
    accompanimentWriter.close();
  }

  for (const p of [vocalsPath, accompanimentPath]) {
    if (!existsSync(p) || statSync(p).size < 44) {
      throw new Error(`Built-in engine: failed to write stem file ${p}`);
    }
  }

  return { vocalsPath, accompanimentPath, sampleRate, durationSec, params };
}
