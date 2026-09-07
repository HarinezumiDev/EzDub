import { spawnAbortable, JobAbortedError } from "./jobs";
import { detectDemucs } from "./engines";
import { buildPythonEnv } from "./pythonEnv";
import {
  closeSync,
  copyFileSync,
  existsSync,
  openSync,
  readSync,
  readdirSync,
  rmSync,
  statSync,
} from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import type { SeparationDevice, SeparationQuality } from "./types";

export interface DemucsRunOptions {

  inputPath: string;

  jobDir: string;
  quality: SeparationQuality;
  device: SeparationDevice;
  onProgress?: (progress: number, stage: string) => void;
  signal?: AbortSignal;
  registerChild?: (cp: ChildProcess) => void;
}

export interface DemucsRunResult {
  vocalsPath: string;
  accompanimentPath: string;
  model: string;
  usedDevice: SeparationDevice;
  retriedOnCpu: boolean;
}

interface QualitySpec {
  model: string;
  extraArgs: string[];

  speedFactorCpu: number;
}

const QUALITY_SPECS: Record<SeparationQuality, QualitySpec> = {
  fast: { model: "htdemucs", extraArgs: [], speedFactorCpu: 1.2 },
  balanced: { model: "htdemucs", extraArgs: ["--segment", "12"], speedFactorCpu: 1.3 },
  high: { model: "htdemucs", extraArgs: ["--segment", "6", "--shifts", "1"], speedFactorCpu: 2.6 },
  maximum: { model: "htdemucs_ft", extraArgs: ["--shifts", "2"], speedFactorCpu: 9 },
};

function estimateAudioDurationSec(filePath: string): number {
  try {
    const fd = statSync(filePath);
    const buf = Buffer.alloc(128);
    const fp = openSync(filePath, "r");
    try {
      readSync(fp, buf, 0, buf.length, 0);
    } finally {
      closeSync(fp);
    }
    if (buf.length >= 44 && buf.toString("ascii", 0, 4) === "RIFF" && buf.toString("ascii", 8, 12) === "WAVE") {
      const sampleRate = buf.readUInt32LE(16 + 4);
      const channels = buf.readUInt16LE(16 + 2);
      const bits = buf.readUInt16LE(16 + 14);
      if (sampleRate > 0 && channels > 0 && bits > 0) {
        return fd.size / (sampleRate * channels * (bits / 8));
      }
    }

    return fd.size / (192_000 / 8);
  } catch {
    return 180;
  }
}

interface FoundStems {
  vocals: string | null;
  accompaniment: string | null;
}

function findStemFiles(outDir: string): FoundStems {
  const found: FoundStems = { vocals: null, accompaniment: null };
  const stack: string[] = [outDir];
  while (stack.length > 0) {
    const dir = stack.pop() as string;
    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (entry.isFile()) {
        const lower = entry.name.toLowerCase();
        if (lower === "vocals.wav" && !found.vocals) found.vocals = full;
        else if (lower === "no_vocals.wav" && !found.accompaniment) found.accompaniment = full;
      }
    }
  }
  return found;
}

interface AttemptResult {
  code: number | null;
  stderrTail: string;
  aborted: boolean;
}

function parsePercent(line: string): number | null {
  const m = /(\d{1,3}(?:\.\d+)?)\s*%/.exec(line);
  if (!m) return null;
  const pct = parseFloat(m[1]);
  if (!Number.isFinite(pct) || pct < 0 || pct > 100) return null;
  return pct;
}

async function runDemucsProcess(
  bin: string,
  prefixArgs: string[],
  args: string[],
  opts: DemucsRunOptions,
  expectedMs: number,
  device: SeparationDevice,
): Promise<AttemptResult> {
  const cp = spawnAbortable(bin, [...prefixArgs, ...args], {
    signal: opts.signal,
    registerChild: opts.registerChild,

    env: buildPythonEnv({ forceCpu: device === "cpu" }),
  });

  let stderrTail = "";
  let maxReported = 0;
  let lastPercentAt = 0;
  const startedAt = Date.now();

  const report = (p: number, stage: string) => {
    const clamped = Math.min(0.9, Math.max(0, p));
    if (clamped > maxReported) {
      maxReported = clamped;
      opts.onProgress?.(clamped, stage);
    }
  };

  const handleStream = (chunk: Buffer) => {
    const text = chunk.toString("utf8");
    stderrTail = (stderrTail + text).slice(-4000);
    const lines = text.split(/[\r\n]+/);
    for (const rawLine of lines) {
      const line = rawLine.trim();
      if (!line) continue;
      const modelMatch = /Selected model:\s*(.+)/i.exec(line);
      if (modelMatch) {
        report(0.08, `Loading model (${modelMatch[1].trim()})`);
        continue;
      }
      if (/^Separating/i.test(line)) {
        report(0.12, "Separating audio");
        continue;
      }
      if (/Applied shifts/i.test(line)) {
        report(0.8, "Applying shifts");
        continue;
      }
      const pct = parsePercent(line);
      if (pct !== null) {
        lastPercentAt = Date.now();
        report(0.15 + (pct / 100) * 0.7, `Separating audio (${Math.round(pct)}%)`);
      }
    }
  };

  cp.stdout?.on("data", handleStream);
  cp.stderr?.on("data", handleStream);

  const elapsedTimer = setInterval(() => {
    if (lastPercentAt && Date.now() - lastPercentAt < 8000) return;
    const elapsed = Date.now() - startedAt;
    const p = 0.12 + 0.78 * Math.min(1, elapsed / Math.max(1000, expectedMs));
    report(Math.min(p, 0.9), `Separating audio (elapsed ${Math.round(elapsed / 1000)}s)`);
  }, 1500);

  const code: number | null = await new Promise((resolve) => {
    cp.once("error", () => resolve(-1));
    cp.once("exit", (exitCode) => resolve(exitCode));
  });
  clearInterval(elapsedTimer);

  const aborted = opts.signal?.aborted === true;
  return { code, stderrTail, aborted };
}

export async function runDemucs(opts: DemucsRunOptions): Promise<DemucsRunResult> {
  const detection = await detectDemucs();
  if (!detection.available || !detection.command) {
    throw new Error(
      `Demucs is not available on this host${detection.reason ? ` (${detection.reason})` : ""}. Use the built-in engine instead.`,
    );
  }

  const spec = QUALITY_SPECS[opts.quality];
  const outDir = path.join(opts.jobDir, "demucs-out");
  rmSync(outDir, { recursive: true, force: true });

  const durationSec = estimateAudioDurationSec(opts.inputPath);
  const speedFactor = opts.device === "gpu" ? Math.max(0.15, spec.speedFactorCpu / 10) : spec.speedFactorCpu;
  const expectedMs = Math.max(5000, durationSec * speedFactor * 1000);

  const buildArgs = (device: SeparationDevice): string[] => [
    "--two-stems=vocals",
    "-n",
    spec.model,
    "-o",
    outDir,
    "--filename",
    "{track}/{stem}.{ext}",
    "--device",
    device === "gpu" ? "cuda" : "cpu",
    ...spec.extraArgs,
    opts.inputPath,
  ];

  const { bin, prefixArgs } = detection.command;

  const attempt = await runDemucsProcess(bin, prefixArgs, buildArgs(opts.device), opts, expectedMs, opts.device);
  const usedDevice = opts.device;
  const retriedOnCpu = false;

  if (attempt.aborted) {
    throw new JobAbortedError();
  }

  if (attempt.code !== 0) {
    const tail = attempt.stderrTail.split("\n").slice(-12).join("\n").trim();
    throw new Error(
      `Demucs failed with exit code ${attempt.code ?? "unknown"}${tail ? `:\n${tail}` : " (no stderr output)"}`,
    );
  }

  opts.onProgress?.(0.95, "Saving stems");
  const stems = findStemFiles(outDir);
  if (!stems.vocals || !stems.accompaniment) {
    throw new Error(
      `Demucs finished but output stems were not found in ${outDir}${stems.vocals ? "" : " (vocals.wav missing)"}${stems.accompaniment ? "" : " (no_vocals.wav missing)"}`,
    );
  }

  const vocalsPath = path.join(opts.jobDir, "vocals.wav");
  const accompanimentPath = path.join(opts.jobDir, "accompaniment.wav");
  copyFileSync(stems.vocals, vocalsPath);
  copyFileSync(stems.accompaniment, accompanimentPath);

  for (const p of [vocalsPath, accompanimentPath]) {
    if (!existsSync(p) || statSync(p).size < 44) {
      throw new Error(`Demucs produced an empty stem file: ${p}`);
    }
  }

  rmSync(outDir, { recursive: true, force: true });

  return { vocalsPath, accompanimentPath, model: spec.model, usedDevice, retriedOnCpu };
}

export function tryParsePercent(line: string): number | null {
  return parsePercent(line);
}

export function probeWavDuration(filePath: string): number {
  return estimateAudioDurationSec(filePath);
}
