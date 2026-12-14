import { spawnAbortable, JobAbortedError } from "../separation/jobs";
import { buildPythonEnv } from "../separation/pythonEnv";
import { projectFile } from "../runtimePaths";
import { transcribePython } from "./engines";
import type { TranscribeJobStatusJson, TranscribeOptions } from "./types";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import path from "node:path";
import { randomUUID } from "node:crypto";
import type { ChildProcess } from "node:child_process";

export type TranscribeStatus = "queued" | "running" | "done" | "error";

interface JobMeta {
  id: string;
  status: TranscribeStatus;
  progress: number;
  stage: string;
  options: TranscribeOptions;
  inputName: string;
  inputSize: number;
  error?: string;
  language?: string;
  speakers?: number;
  segments?: number;
  createdAt: number;
  updatedAt: number;
}

interface InternalJob {
  meta: JobMeta;
  dir: string;
  inputPath: string;
  abort: AbortController;
  child?: ChildProcess;
  enqueued: boolean;
}

const JOBS_DIR = ".ezdub-transcribe-jobs";
const META_FILE = "job.json";
const RESULT_FILE = "result.json";
const SCRIPT = projectFile("scripts/ezdub-transcribe.py");
const MODEL_DIR = projectFile(".ezdub-models");
const JOB_TTL_MS = 2 * 60 * 60 * 1000;
const JOB_ID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isValidTranscribeJobId(id: string): boolean {
  return JOB_ID_RE.test(id);
}

const registry = new Map<string, InternalJob>();
let runnerTail: Promise<void> = Promise.resolve();
let restored = false;

function jobsRoot(): string {
  return projectFile(JOBS_DIR);
}

function jobDir(id: string): string {
  if (!isValidTranscribeJobId(id)) throw new Error("Invalid job id");
  return path.join(jobsRoot(), id);
}

function persist(job: InternalJob): void {
  try {
    writeFileSync(path.join(job.dir, META_FILE), JSON.stringify(job.meta, null, 2), "utf8");
  } catch {
    /* best effort */
  }
}

function readMeta(dir: string, id: string): JobMeta | null {
  try {
    const meta = JSON.parse(readFileSync(path.join(dir, META_FILE), "utf8")) as JobMeta;
    return meta.id === id ? meta : null;
  } catch {
    return null;
  }
}

function ensureRestored(): void {
  if (restored) return;
  restored = true;
  let entries: string[] = [];
  try {
    entries = readdirSync(jobsRoot(), { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
  } catch {
    return;
  }
  for (const id of entries) {
    if (registry.has(id) || !isValidTranscribeJobId(id)) continue;
    const dir = path.join(jobsRoot(), id);
    const meta = readMeta(dir, id);
    if (meta) {
      if (meta.status === "queued" || meta.status === "running") {
        meta.status = "error";
        meta.error = "Job was interrupted by a server restart — please run transcription again.";
        meta.stage = "interrupted";
        meta.updatedAt = Date.now();
        try {
          writeFileSync(path.join(dir, META_FILE), JSON.stringify(meta, null, 2), "utf8");
        } catch {
          /* ignore */
        }
      }
      registry.set(id, {
        meta,
        dir,
        inputPath: path.join(dir, meta.inputName),
        abort: new AbortController(),
        enqueued: false,
      });
    } else {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* ignore */
      }
    }
  }
}

function toStatus(meta: JobMeta): TranscribeJobStatusJson {
  const out: TranscribeJobStatusJson = {
    id: meta.id,
    status: meta.status,
    progress: Math.round(meta.progress * 1000) / 1000,
    stage: meta.stage,
    options: meta.options,
  };
  if (meta.error !== undefined) out.error = meta.error;
  if (meta.language !== undefined) out.language = meta.language;
  if (meta.speakers !== undefined) out.speakers = meta.speakers;
  if (meta.segments !== undefined) out.segments = meta.segments;
  return out;
}

export function createTranscribeJob(options: TranscribeOptions, inputName: string, inputSize: number) {
  ensureRestored();
  const id = randomUUID();
  const dir = jobDir(id);
  mkdirSync(dir, { recursive: true });
  const now = Date.now();
  const meta: JobMeta = {
    id,
    status: "queued",
    progress: 0,
    stage: "Queued",
    options,
    inputName,
    inputSize,
    createdAt: now,
    updatedAt: now,
  };
  const job: InternalJob = {
    meta,
    dir,
    inputPath: path.join(dir, inputName),
    abort: new AbortController(),
    enqueued: false,
  };
  registry.set(id, job);
  persist(job);
  return { id, dir, inputPath: job.inputPath };
}

export function getTranscribeJobStatus(id: string): TranscribeJobStatusJson | null {
  if (!isValidTranscribeJobId(id)) return null;
  ensureRestored();
  const job = registry.get(id);
  if (!job) {
    try {
      const meta = readMeta(jobDir(id), id);
      return meta ? toStatus(meta) : null;
    } catch {
      return null;
    }
  }
  return toStatus(job.meta);
}

export function deleteTranscribeJob(id: string): boolean {
  if (!isValidTranscribeJobId(id)) return false;
  ensureRestored();
  const job = registry.get(id);
  if (job) {
    job.abort.abort();
    try {
      job.child?.kill("SIGKILL");
    } catch {
      /* ignore */
    }
    registry.delete(id);
  }
  try {
    rmSync(jobDir(id), { recursive: true, force: true });
  } catch {
    return false;
  }
  return true;
}

export function transcribeResultPath(id: string): string | null {
  if (!isValidTranscribeJobId(id)) return null;
  ensureRestored();
  const job = registry.get(id);
  const dir = job ? job.dir : (() => { try { return jobDir(id); } catch { return null; } })();
  if (!dir) return null;
  const p = path.join(dir, RESULT_FILE);
  return existsSync(p) ? p : null;
}

interface PyEvent {
  event: "progress" | "done" | "error";
  progress?: number;
  stage?: string;
  message?: string;
  result?: string;
  language?: string;
  speakers?: number;
  segments?: number;
}

async function runTranscribeTask(id: string): Promise<void> {
  const job = registry.get(id);
  if (!job) return;
  const python = await transcribePython();
  if (!python) throw new Error("Transcription packages are not installed on this host.");
  if (!existsSync(SCRIPT)) throw new Error(`Transcribe script not found: ${SCRIPT}`);

  const o = job.meta.options;
  const args = [
    SCRIPT,
    "--input", job.inputPath,
    "--outdir", job.dir,
    "--model-dir", MODEL_DIR,
    "--device", o.device,
    "--model", o.model,
    "--language", o.language,
    "--speakers", String(o.speakers),
  ];
  const cp = spawnAbortable(python, args, {
    signal: job.abort.signal,
    registerChild: (c) => {
      job.child = c;
    },
    env: buildPythonEnv({ forceCpu: o.device === "cpu" }),
  });

  job.meta.status = "running";
  job.meta.stage = "Starting";
  job.meta.progress = 0.01;
  job.meta.updatedAt = Date.now();
  persist(job);

  const events: PyEvent[] = [];
  let buf = "";
  let stderrTail = "";
  cp.stdout?.on("data", (chunk: Buffer) => {
    buf += chunk.toString("utf8");
    let idx: number;
    while ((idx = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, idx).trim();
      buf = buf.slice(idx + 1);
      if (!line) continue;
      try {
        const ev = JSON.parse(line) as PyEvent;
        events.push(ev);
        if (ev.event === "progress" && typeof ev.progress === "number") {
          job.meta.progress = Math.min(0.99, Math.max(0, ev.progress));
          if (ev.stage) job.meta.stage = ev.stage;
          job.meta.updatedAt = Date.now();
          persist(job);
        }
      } catch {
        /* library noise — ignore */
      }
    }
  });
  cp.stderr?.on("data", (chunk: Buffer) => {
    stderrTail = (stderrTail + chunk.toString("utf8")).slice(-4000);
  });

  const code: number | null = await new Promise((resolve) => {
    cp.once("error", () => resolve(-1));
    cp.once("exit", (c) => resolve(c));
  });

  if (job.abort.signal.aborted) throw new JobAbortedError();
  const errEv = events.find((e) => e.event === "error");
  if (code !== 0 || errEv) {
    throw new Error(errEv?.message ?? (stderrTail.split("\n").slice(-12).join("\n").trim() || `exit code ${code ?? "unknown"}`));
  }
  const doneEv = events.find((e) => e.event === "done");
  const resultPath = path.join(job.dir, RESULT_FILE);
  if (!existsSync(resultPath)) throw new Error("The transcriber finished but result.json is missing.");
  job.meta.status = "done";
  job.meta.progress = 1;
  job.meta.stage = "Done";
  if (doneEv?.language) job.meta.language = doneEv.language;
  if (typeof doneEv?.speakers === "number") job.meta.speakers = doneEv.speakers;
  if (typeof doneEv?.segments === "number") job.meta.segments = doneEv.segments;
  job.meta.updatedAt = Date.now();
  persist(job);
}

export function enqueueTranscribe(id: string): void {
  const job = registry.get(id);
  if (!job || job.enqueued) return;
  job.enqueued = true;
  const sweep = () => {
    const now = Date.now();
    for (const j of [...registry.values()]) {
      if (now - j.meta.updatedAt > JOB_TTL_MS) {
        registry.delete(j.meta.id);
        try {
          rmSync(j.dir, { recursive: true, force: true });
        } catch {
          /* ignore */
        }
      }
    }
  };
  const next = runnerTail.then(async () => {
    sweep();
    if (!registry.has(id)) return;
    if (job.abort.signal.aborted) {
      job.meta.status = "error";
      job.meta.error = "Job cancelled";
      job.meta.stage = "Cancelled";
      job.meta.updatedAt = Date.now();
      persist(job);
      return;
    }
    try {
      await runTranscribeTask(id);
    } catch (err) {
      job.meta.status = "error";
      job.meta.error = err instanceof Error ? err.message : String(err);
      job.meta.stage = "Failed";
      job.meta.updatedAt = Date.now();
      persist(job);
    }
  });
  runnerTail = next.catch(() => undefined);
}
