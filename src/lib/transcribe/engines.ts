import { execFile } from "node:child_process";
import { venvPythonCandidates } from "../runtimePaths";
import { buildPythonEnv } from "../separation/pythonEnv";
import type { TranscribeCapabilities } from "./types";
import { TRANSCRIBE_LANGUAGES, TRANSCRIBE_MODELS } from "./types";

const CACHE_TTL_MS = 60_000;

let capsCache: { at: number; value: TranscribeCapabilities } | null = null;

function run(
  cmd: string,
  args: string[],
  timeoutMs: number,
  env?: NodeJS.ProcessEnv,
): Promise<{ code: number; stdout: string; stderr: string } | null> {
  return new Promise((resolve) => {
    try {
      execFile(
        cmd,
        args,
        { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024, ...(env ? { env } : {}) },
        (err, stdout, stderr) => {
          if (err) {
            const code = typeof err.code === "number" ? err.code : err.killed ? -2 : -1;
            resolve({ code, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
            return;
          }
          resolve({ code: 0, stdout: String(stdout ?? ""), stderr: String(stderr ?? "") });
        },
      );
    } catch {
      resolve(null);
    }
  });
}

const IMPORT_PROBE = [
  "import importlib.util as u, json",
  "mods = ('faster_whisper', 'sherpa_onnx', 'sklearn', 'soundfile')",
  "print(json.dumps({m: bool(u.find_spec(m)) for m in mods}))",
].join("; ");

const CUDA_PROBE = [
  "import json",
  "info = {'cuda': False, 'name': None}",
  "try:",
  "    import torch",
  "    info['cuda'] = bool(torch.cuda.is_available())",
  "    info['name'] = torch.cuda.get_device_name(0) if info['cuda'] else None",
  "except Exception:",
  "    pass",
  "print(json.dumps(info))",
].join("\n");

function candidates(): string[] {
  const list = [...venvPythonCandidates(), "python3", "python"];
  return list.filter((c, i) => list.indexOf(c) === i);
}

interface PythonHit {
  bin: string;
  missing: string[];
}

async function findPython(): Promise<PythonHit | null> {
  for (const bin of candidates()) {
    const res = await run(bin, ["-c", IMPORT_PROBE], 15_000);
    if (!res || res.code !== 0) continue;
    try {
      const specs = JSON.parse(res.stdout.trim()) as Record<string, boolean>;
      const missing = Object.entries(specs)
        .filter(([, ok]) => !ok)
        .map(([m]) => m);
      if (missing.length === 0) return { bin, missing: [] };
    } catch {
      continue;
    }
  }
  return null;
}

async function detectCuda(bin: string): Promise<{ cuda: boolean; name?: string }> {
  const res = await run(bin, ["-c", CUDA_PROBE], 60_000, buildPythonEnv());
  if (!res || res.code !== 0) return { cuda: false };
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { cuda?: boolean; name?: string | null };
    return {
      cuda: !!parsed.cuda,
      ...(typeof parsed.name === "string" && parsed.name ? { name: parsed.name } : {}),
    };
  } catch {
    return { cuda: false };
  }
}

export function resetTranscribeCache(): void {
  capsCache = null;
}

export async function getTranscribeCapabilities(): Promise<TranscribeCapabilities> {
  const now = Date.now();
  if (capsCache && now - capsCache.at < CACHE_TTL_MS) return capsCache.value;

  const hit = await findPython();
  let value: TranscribeCapabilities;
  if (!hit) {
    value = {
      available: false,
      reason:
        "the transcription packages are not installed on this host — re-enter `nix develop` (it installs faster-whisper + sherpa-onnx automatically) or run: pip install faster-whisper sherpa-onnx",
      python: null,
      gpu: false,
      models: TRANSCRIBE_MODELS,
      languages: TRANSCRIBE_LANGUAGES,
    };
  } else {
    const cuda = await detectCuda(hit.bin);
    value = {
      available: true,
      python: hit.bin,
      gpu: cuda.cuda,
      ...(cuda.name ? { gpuName: cuda.name } : {}),
      models: TRANSCRIBE_MODELS,
      languages: TRANSCRIBE_LANGUAGES,
      notes: cuda.cuda
        ? `GPU transcription on ${cuda.name ?? "CUDA"} — whisper runs in int8 so medium fits 4 GB VRAM.`
        : "No CUDA for Python — transcription runs on the CPU (slower, but works).",
    };
  }
  capsCache = { at: now, value };
  return value;
}

export async function transcribePython(): Promise<string | null> {
  const caps = await getTranscribeCapabilities();
  return caps.available ? caps.python : null;
}
