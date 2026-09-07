import { spawnAbortable, JobAbortedError } from "./jobs";
import { detectEnsemble } from "./engines";
import { buildPythonEnv } from "./pythonEnv";
import { projectFile } from "../runtimePaths";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import type { SeparationDevice } from "./types";

export interface EnsembleRunOptions {

  inputPath: string;

  jobDir: string;
  device: SeparationDevice;
  onProgress?: (progress: number, stage: string) => void;
  signal?: AbortSignal;
  registerChild?: (cp: ChildProcess) => void;
}

export interface EnsembleRunResult {
  vocalsPath: string;
  accompanimentPath: string;
  models: string[];
  usedDevice: SeparationDevice;
  retriedOnCpu: boolean;
}

const SCRIPT_PATH = projectFile("scripts/ezdub-ensemble.py");
const MODEL_DIR = projectFile(".ezdub-models");

const SPEED_CPU = 3.5;
const SPEED_GPU = 0.45;

interface Event {
  event: "progress" | "done" | "error";
  progress?: number;
  stage?: string;
  message?: string;
  vocals?: string;
  accompaniment?: string;
}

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

interface AttemptOutcome {
  code: number | null;
  events: Event[];
  stderrTail: string;
  aborted: boolean;
}

async function runEnsembleProcess(opts: EnsembleRunOptions, device: SeparationDevice): Promise<AttemptOutcome> {
  const detection = await detectEnsemble();
  if (!detection.available || !detection.python) {
    throw new Error(
      `The Maximum tier needs a working audio-separator install on this host${
        detection.reason ? ` (${detection.reason})` : ""
      }. Fix: re-enter \`nix develop\` (the updated flake.nix auto-installs missing packages), or run "pip install 'audio-separator[cpu]'" in the project .venv (see README).`,
    );
  }
  if (!existsSync(SCRIPT_PATH)) {
    throw new Error(`Ensemble script not found: ${SCRIPT_PATH}`);
  }

  const args = [
    SCRIPT_PATH,
    "--input",
    opts.inputPath,
    "--outdir",
    opts.jobDir,
    "--model-dir",
    MODEL_DIR,
    "--device",
    device,
  ];

  const env = buildPythonEnv({ forceCpu: device === "cpu" });

  const cp = spawnAbortable(detection.python, args, {
    signal: opts.signal,
    registerChild: opts.registerChild,

    env,
  });

  const events: Event[] = [];
  let stdoutBuffer = "";
  let stderrTail = "";
  let maxProgress = 0;
  const startedAt = Date.now();
  let lastEventAt = Date.now();

  const report = () => {
    const lastProgress = [...events].reverse().find((e) => e.event === "progress");
    if (lastProgress && typeof lastProgress.progress === "number") {
      const p = Math.min(0.99, Math.max(0, lastProgress.progress));
      if (p > maxProgress) {
        maxProgress = p;
        opts.onProgress?.(p, lastProgress.stage ?? "Separating");
      }
    }
  };

  cp.stdout?.on("data", (chunk: Buffer) => {
    stdoutBuffer += chunk.toString("utf8");
    let idx: number;
    while ((idx = stdoutBuffer.indexOf("\n")) >= 0) {
      const line = stdoutBuffer.slice(0, idx).trim();
      stdoutBuffer = stdoutBuffer.slice(idx + 1);
      if (!line) continue;
      try {
        events.push(JSON.parse(line) as Event);
        lastEventAt = Date.now();
      } catch {

      }
    }
    report();
  });

  cp.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
  });

  const expectedMs = Math.max(
    20_000,
    estimateAudioDurationSec(opts.inputPath) * (device === "gpu" ? SPEED_GPU : SPEED_CPU) * 1000,
  );
  const elapsedTimer = setInterval(() => {
    if (Date.now() - lastEventAt < 10_000) return;
    const elapsed = Date.now() - startedAt;
    const heuristic = 0.05 + 0.85 * Math.min(1, elapsed / Math.max(20_000, expectedMs));

    const nudge = maxProgress + 0.004;
    const target = Math.max(heuristic, nudge);
    if (target > maxProgress) {
      maxProgress = Math.min(target, 0.88);
      opts.onProgress?.(maxProgress, `Working (elapsed ${Math.round(elapsed / 1000)}s)`);
    }
  }, 2000);

  const code: number | null = await new Promise((resolve) => {
    cp.once("error", () => resolve(-1));
    cp.once("exit", (exitCode) => resolve(exitCode));
  });
  clearInterval(elapsedTimer);

  report();
  return { code, events, stderrTail, aborted: opts.signal?.aborted === true };
}

export async function runEnsemble(opts: EnsembleRunOptions): Promise<EnsembleRunResult> {
  const attempt = await runEnsembleProcess(opts, opts.device);
  const usedDevice = opts.device;
  const retriedOnCpu = false;

  if (attempt.aborted) {
    throw new JobAbortedError();
  }

  const errorEvent = attempt.events.find((e) => e.event === "error");
  if (attempt.code !== 0 || errorEvent) {
    const message =
      errorEvent?.message ??
      (attempt.stderrTail.split("\n").slice(-12).join("\n").trim() || `exit code ${attempt.code ?? "unknown"}`);
    throw new Error(`Dual-neural separation failed: ${message}`);
  }

  const vocalsPath = path.join(opts.jobDir, "vocals.wav");
  const accompanimentPath = path.join(opts.jobDir, "accompaniment.wav");
  for (const p of [vocalsPath, accompanimentPath]) {
    if (!existsSync(p) || statSync(p).size < 44) {
      throw new Error(`The ensemble script finished but a stem file is missing or empty: ${path.basename(p)}`);
    }
  }

  opts.onProgress?.(1, "Done");
  return {
    vocalsPath,
    accompanimentPath,
    models: ["Kim Mel-Band Roformer", "BS-Roformer ViperX-1297"],
    usedDevice,
    retriedOnCpu,
  };
}
