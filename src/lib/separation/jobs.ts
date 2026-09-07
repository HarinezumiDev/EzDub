import { spawn, type ChildProcess } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { SeparationDevice, SeparationEngine, SeparationQuality } from "./types";
import { engineForQuality } from "./types";
import { projectFile } from "../runtimePaths";

export type JobStatus = "queued" | "running" | "done" | "error";

export interface JobStatusJson {
  id: string;
  status: JobStatus;
  progress: number;
  stage: string;
  engine: SeparationEngine;
  device: SeparationDevice;
  quality: SeparationQuality;
  error?: string;
  stems?: string[];
}

export interface JobMeta extends JobStatusJson {
  createdAt: number;
  updatedAt: number;

  inputName: string;

  inputSize: number;

  owner?: string;
}

interface InternalJob {
  meta: JobMeta;
  dir: string;
  inputPath: string;
  abort: AbortController;
  child?: ChildProcess;

  enqueued: boolean;
}

export interface RunnerContext {
  jobId: string;
  dir: string;
  inputPath: string;
  engine: SeparationEngine;
  device: SeparationDevice;
  quality: SeparationQuality;
  signal: AbortSignal;

  registerChild: (cp: ChildProcess) => void;
  setProgress: (progress: number, stage?: string) => void;
  setStage: (stage: string) => void;
}

export type { SeparationEngine };

export class JobAbortedError extends Error {
  constructor(message = "Job cancelled") {
    super(message);
    this.name = "JobAbortedError";
  }
}

function processStartTimeTicks(): number | null {
  try {
    const stat = readFileSync("/proc/self/stat", "utf8");
    const rest = stat.split(") ")[1] ?? "";
    const fields = rest.split(" ");
    const startedAt = Number(fields[19]);
    return Number.isFinite(startedAt) ? startedAt : null;
  } catch {
    return null;
  }
}
const OWNER_KEY = `${process.pid}:${processStartTimeTicks() ?? "?"}`;
const JOBS_DIR_NAME = ".ezdub-jobs";
const JOB_META_FILE = "job.json";
const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const DISK_WRITE_MIN_INTERVAL_MS = 400;
const DISK_WRITE_MIN_PROGRESS_DELTA = 0.01;
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidJobId(id: string): boolean {
  return JOB_ID_RE.test(id);
}

const registry = new Map<string, InternalJob>();

let runnerTail: Promise<void> = Promise.resolve();

let activeJobId: string | null = null;

let restored = false;
const lastDiskWriteByJob = new Map<string, { at: number; progress: number }>();

function projectRoot(): string {

  return projectFile("");
}

export function jobsRoot(): string {
  return projectFile(JOBS_DIR_NAME);
}

export function jobDir(jobId: string): string {
  if (!isValidJobId(jobId)) throw new Error("Invalid job id");
  return path.join(jobsRoot(), jobId);
}

function ensureJobDir(dir: string): string {
  mkdirSync(dir, { recursive: true });
  return dir;
}

function metaFilePath(dir: string): string {
  return path.join(dir, JOB_META_FILE);
}

function persistJob(job: InternalJob, force = false): void {
  try {
    const now = Date.now();
    const last = lastDiskWriteByJob.get(job.meta.id);
    const finalState = job.meta.status === "done" || job.meta.status === "error";
    const progressDelta = last ? Math.abs(job.meta.progress - last.progress) : 1;
    const timeElapsed = last ? now - last.at : Infinity;
    if (!force && !finalState && progressDelta < DISK_WRITE_MIN_PROGRESS_DELTA && timeElapsed < DISK_WRITE_MIN_INTERVAL_MS) {
      return;
    }
    lastDiskWriteByJob.set(job.meta.id, { at: now, progress: job.meta.progress });
    writeFileSync(metaFilePath(job.dir), JSON.stringify(job.meta, null, 2), "utf8");
  } catch {

  }
}

function readJobMetaFromDisk(dir: string, id: string): JobMeta | null {
  try {
    const raw = readFileSync(metaFilePath(dir), "utf8");
    const meta = JSON.parse(raw) as JobMeta;
    if (meta.id !== id) return null;
    return meta;
  } catch {
    return null;
  }
}

function buildRestoredJob(meta: JobMeta, dir: string): InternalJob {
  return {
    meta,
    dir,
    inputPath: path.join(dir, meta.inputName),
    abort: new AbortController(),
    enqueued: false,
  };
}

function ensureRestored(): void {
  if (restored) return;
  restored = true;
  const root = jobsRoot();
  let entries: string[] = [];
  try {
    entries = readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return;
  }
  for (const id of entries) {
    if (registry.has(id)) continue;
    const dir = path.join(root, id);
    const meta = readJobMetaFromDisk(dir, id);
    if (meta) {
      registry.set(id, buildRestoredJob(meta, dir));
    } else {

      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {

      }
    }
  }
}

const STALE_RUNNING_REPORT_MS = 60 * 60 * 1000;

function getJobInternal(id: string): InternalJob | null {
  if (!isValidJobId(id)) return null;
  ensureRestored();
  sweepExpired();
  let job = registry.get(id);
  if (!job) {
    let dir: string;
    try {
      dir = jobDir(id);
    } catch {
      return null;
    }
    const meta = readJobMetaFromDisk(dir, id);
    if (!meta) return null;
    job = buildRestoredJob(meta, dir);
    registry.set(id, job);
  }
  const nonFinal = job.meta.status === "queued" || job.meta.status === "running";
  if (!job.enqueued && nonFinal) {
    const owner = job.meta.owner;
    if (owner && owner !== OWNER_KEY) {

      job.meta = {
        ...job.meta,
        status: "error",
        error: "Job was interrupted by a server restart — please run separation again.",
        stage: "interrupted",
        updatedAt: Date.now(),
      };
    } else {
      const diskMeta = readJobMetaFromDisk(job.dir, id);
      if (diskMeta && diskMeta.updatedAt > job.meta.updatedAt) {
        job.meta = diskMeta;
      }
      if (
        job.meta.status === "running" &&
        Date.now() - job.meta.updatedAt > STALE_RUNNING_REPORT_MS
      ) {
        job.meta = {
          ...job.meta,
          status: "error",
          error: "Job was interrupted (no progress updates for a long time — the server was probably reloaded). Please run separation again.",
          stage: "interrupted",
          updatedAt: Date.now(),
        };
      }
    }
  }
  return job;
}

function sweepExpired(): void {
  const now = Date.now();
  for (const job of [...registry.values()]) {
    if (now - job.meta.updatedAt > JOB_TTL_MS) {
      removeJobInternal(job, false);
    }
  }
}

function removeJobInternal(job: InternalJob, killChild: boolean): void {
  if (killChild) {
    job.abort.abort();
    killChildProcess(job);
  }
  registry.delete(job.meta.id);
  lastDiskWriteByJob.delete(job.meta.id);
  try {
    rmSync(job.dir, { recursive: true, force: true });
  } catch {

  }
}

function killChildProcess(job: InternalJob): void {
  const child = job.child;
  if (!child || child.killed) return;
  try {

    child.kill("SIGTERM");
    setTimeout(() => {
      try {
        if (!child.killed && child.exitCode === null) child.kill("SIGKILL");
      } catch {

      }
    }, 2000).unref();
  } catch {

  }
}

export interface CreateJobOptions {
  engine: SeparationEngine;
  quality: SeparationQuality;
  device: SeparationDevice;

  inputName: string;
  inputSize: number;
}

export function createJob(opts: CreateJobOptions): { id: string; dir: string; inputPath: string } {
  ensureRestored();
  sweepExpired();
  const id = randomUUID();
  const dir = ensureJobDir(jobDir(id));
  const inputPath = path.join(dir, opts.inputName);
  const now = Date.now();
  const meta: JobMeta = {
    id,
    status: "queued",
    progress: 0,
    stage: "Queued",
    engine: opts.engine,
    device: opts.device,
    quality: opts.quality,
    inputName: opts.inputName,
    inputSize: opts.inputSize,
    owner: OWNER_KEY,
    createdAt: now,
    updatedAt: now,
  };
  const job: InternalJob = { meta, dir, inputPath, abort: new AbortController(), enqueued: false };
  registry.set(id, job);
  persistJob(job, true);
  return { id, dir, inputPath };
}

export function listJobStatuses(): JobStatusJson[] {
  ensureRestored();
  sweepExpired();
  const out: JobStatusJson[] = [];
  for (const id of Array.from(registry.keys())) {
    if (!isValidJobId(id)) continue;
    const st = getJobStatus(id);
    if (st) out.push(st);
  }
  try {
    const root = jobsRoot();
    const entries = readdirSync(root, { withFileTypes: true }).filter((e) => e.isDirectory()).map((e) => e.name);
    for (const id of entries) {
      if (!isValidJobId(id)) continue;
      if (registry.has(id)) continue;
      const st = getJobStatus(id);
      if (st) out.push(st);
    }
  } catch {}

  out.sort((a, b) => {
    const ma = registry.get(a.id)?.meta.updatedAt ?? 0;
    const mb = registry.get(b.id)?.meta.updatedAt ?? 0;
    return mb - ma;
  });
  return out;
}

export function getJobStatus(id: string): JobStatusJson | null {
  const job = getJobInternal(id);
  if (!job) return null;
  const { meta } = job;
  const out: JobStatusJson = {
    id: meta.id,
    status: meta.status,
    progress: Math.round(meta.progress * 1000) / 1000,
    stage: meta.stage,
    engine: meta.engine,
    device: meta.device,
    quality: meta.quality,
  };
  if (meta.error !== undefined) out.error = meta.error;
  if (meta.stems !== undefined) out.stems = meta.stems;
  return out;
}

export function updateJob(id: string, patch: Partial<JobMeta>): void {
  const job = registry.get(id);
  if (!job) return;
  Object.assign(job.meta, patch);
  job.meta.updatedAt = Date.now();
  job.meta.progress = Math.min(1, Math.max(0, job.meta.progress));
  persistJob(job, job.meta.status === "done" || job.meta.status === "error");
}

export function deleteJob(id: string): boolean {
  const job = getJobInternal(id);
  if (!job) return false;
  removeJobInternal(job, true);
  return true;
}

export function jobStemPaths(id: string): { vocals: string; accompaniment: string } | null {
  const job = getJobInternal(id);
  if (!job) return null;
  return {
    vocals: path.join(job.dir, "vocals.wav"),
    accompaniment: path.join(job.dir, "accompaniment.wav"),
  };
}

function markRunning(job: InternalJob): void {
  activeJobId = job.meta.id;
  job.meta.owner = OWNER_KEY;
  updateJob(job.meta.id, { status: "running", stage: "Starting", progress: 0.01, owner: OWNER_KEY });
  persistJob(job, true);
}

function markDone(job: InternalJob, stems: string[]): void {
  updateJob(job.meta.id, { status: "done", progress: 1, stage: "Done", stems });
  persistJob(job, true);
}

function markError(job: InternalJob, err: unknown): void {
  const message =
    err instanceof JobAbortedError
      ? "Job cancelled"
      : err instanceof Error
        ? err.message
        : String(err);
  updateJob(job.meta.id, { status: "error", error: message, stage: "Failed" });
  persistJob(job, true);
}

export function enqueueJob(id: string, task: (ctx: RunnerContext) => Promise<string[]>): void {
  const job = registry.get(id);
  if (!job || job.enqueued) return;
  job.enqueued = true;

  const ctx: RunnerContext = {
    jobId: id,
    dir: job.dir,
    inputPath: job.inputPath,
    engine: job.meta.engine,
    device: job.meta.device,
    quality: job.meta.quality,
    signal: job.abort.signal,
    registerChild: (cp: ChildProcess) => {
      job.child = cp;
    },
    setProgress: (progress, stage) => {
      updateJob(id, typeof stage === "string" ? { progress, stage } : { progress });
    },
    setStage: (stage) => {
      updateJob(id, { stage });
    },
  };

  const next: Promise<void> = runnerTail.then(async () => {
    if (!registry.has(id)) return;
    if (job.abort.signal.aborted) {
      markError(job, new JobAbortedError());
      return;
    }
    markRunning(job);
    try {
      const stems = await task(ctx);
      markDone(job, stems);
    } catch (err) {
      markError(job, err);
    } finally {
      if (activeJobId === id) activeJobId = null;
    }
  });

  runnerTail = next.catch(() => undefined);
}

export function currentRunningJobId(): string | null {
  return activeJobId;
}

async function runSeparationTask(ctx: RunnerContext): Promise<string[]> {
  const engine = engineForQuality(ctx.quality);
  if (engine === "demucs") {
    const { runDemucs } = await import("./demucs");
    await runDemucs({
      inputPath: ctx.inputPath,
      jobDir: ctx.dir,
      quality: ctx.quality,
      device: ctx.device,
      onProgress: (p, stage) => ctx.setProgress(p, stage),
      signal: ctx.signal,
      registerChild: ctx.registerChild,
    });
    return ["vocals", "accompaniment"];
  }
  if (engine === "ensemble") {
    const { runEnsemble } = await import("./ensemble");
    await runEnsemble({
      inputPath: ctx.inputPath,
      jobDir: ctx.dir,
      device: ctx.device,
      onProgress: (p, stage) => ctx.setProgress(p, stage),
      signal: ctx.signal,
      registerChild: ctx.registerChild,
    });
    return ["vocals", "accompaniment"];
  }
  const { runBuiltinSeparation } = await import("./builtin");
  await runBuiltinSeparation({
    inputPath: ctx.inputPath,
    jobDir: ctx.dir,
    quality: ctx.quality,
    onProgress: (p, stage) => ctx.setProgress(p, stage),
    signal: ctx.signal,
    registerChild: ctx.registerChild,
  });
  return ["vocals", "accompaniment"];
}

export function enqueueSeparation(id: string): void {
  enqueueJob(id, runSeparationTask);
}

export function spawnAbortable(
  command: string,
  args: string[],
  opts: { signal?: AbortSignal; registerChild?: (cp: ChildProcess) => void; env?: NodeJS.ProcessEnv } = {},
): ChildProcess {
  const cp = spawn(command, args, {
    stdio: ["ignore", "pipe", "pipe"],
    env: { ...process.env, PYTHONUNBUFFERED: "1", ...(opts.env ?? {}) },
  });
  opts.registerChild?.(cp);
  if (opts.signal) {
    const onAbort = () => {
      try {
        cp.kill("SIGKILL");
      } catch {

      }
    };
    if (opts.signal.aborted) onAbort();
    else opts.signal.addEventListener("abort", onAbort, { once: true });
    cp.once("exit", () => opts.signal?.removeEventListener("abort", onAbort));
  }
  return cp;
}
