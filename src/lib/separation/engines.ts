import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import type { CudaDetail, LevelInfo, SeparationQuality } from "./types";
import { engineForQuality, QUALITY_LABELS } from "./types";
import { buildPythonEnv } from "./pythonEnv";
import { venvBin, venvPythonCandidates } from "../runtimePaths";

export type { CudaDetail, CudaReason } from "./types";

export interface CapabilitiesResult {
  python: boolean;
  pythonSource: "venv" | "path" | null;
  demucs: boolean;
  ensemble: boolean;
  gpu: boolean;
  gpuName?: string;
  cuda: boolean;
  cudaDetail: CudaDetail;
  levels: LevelInfo[];
  recommended: SeparationQuality;
  notes?: string;
}

export interface DemucsCommand {

  bin: string;

  prefixArgs: string[];
}

export interface DemucsDetection {
  available: boolean;
  command: DemucsCommand | null;
  reason?: string;
}

export interface EnsembleDetection {
  available: boolean;

  python: string | null;
  reason?: string;
}

interface PythonCandidate {
  bin: string;
  source: "venv" | "path";
}

interface PythonProbe {
  candidate: PythonCandidate;
  torch: boolean;
  demucs: boolean;
  audioSeparator: boolean;

  probed: boolean;
}

const CACHE_TTL_MS = 60_000;
const ALL_QUALITIES: SeparationQuality[] = ["fast", "balanced", "high", "maximum"];

let gpuCache: { at: number; value: { gpu: boolean; gpuName?: string; driverVersion?: string } } | null = null;
let cudaCache: { at: number; value: CudaProbe } | null = null;
let pythonCache: { at: number; value: PythonProbe[] } | null = null;
let demucsCache: { at: number; value: DemucsDetection } | null = null;
let ensembleCache: { at: number; value: EnsembleDetection } | null = null;
let capabilitiesCache: { at: number; value: CapabilitiesResult } | null = null;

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

const PROBE_CODE =
  "import importlib.util as u, json; print(json.dumps({m: bool(u.find_spec(m)) for m in ('torch','demucs','audio_separator')}))";

const ENSEMBLE_IMPORT_PROBE_CODE = [
  "import json",
  "try:",
  "    from audio_separator.separator import Separator",
  "    print(json.dumps({'ok': True, 'error': None}))",
  "except Exception as e:",
  "    print(json.dumps({'ok': False, 'error': type(e).__name__ + ': ' + str(e)}))",
].join("\n");

function pythonCandidates(): PythonCandidate[] {
  const list: PythonCandidate[] = [

    ...venvPythonCandidates().map((bin) => ({ bin, source: "venv" as const })),
    { bin: "python3", source: "path" },
    { bin: "python", source: "path" },
  ];
  return list.filter((c, i) => list.findIndex((o) => o.bin === c.bin) === i);
}

async function probePythons(): Promise<PythonProbe[]> {
  const now = Date.now();
  if (pythonCache && now - pythonCache.at < CACHE_TTL_MS) return pythonCache.value;

  const value: PythonProbe[] = [];
  for (const candidate of pythonCandidates()) {
    const res = await run(candidate.bin, ["-c", PROBE_CODE], 10_000);
    if (!res || res.code !== 0) {

      value.push({ candidate, torch: false, demucs: false, audioSeparator: false, probed: false });
      continue;
    }
    try {
      const specs = JSON.parse(res.stdout.trim()) as Record<string, boolean>;
      value.push({
        candidate,
        torch: !!specs.torch,
        demucs: !!specs.demucs,
        audioSeparator: !!specs.audio_separator,
        probed: true,
      });
    } catch {
      value.push({ candidate, torch: false, demucs: false, audioSeparator: false, probed: false });
    }

    if (specsEverything(value[value.length - 1])) break;
  }
  pythonCache = { at: now, value };
  return value;
}

function specsEverything(p: PythonProbe): boolean {
  return p.probed && p.torch && p.demucs && p.audioSeparator;
}

async function ensemblePython(): Promise<PythonProbe | null> {
  const probes = await probePythons();
  return probes.find((p) => p.probed && p.audioSeparator) ?? null;
}

interface EnsembleImportResult {
  ok: boolean;
  error?: string;
}

async function deepImportEnsemble(bin: string): Promise<EnsembleImportResult | null> {
  const res = await run(bin, ["-c", ENSEMBLE_IMPORT_PROBE_CODE], 30_000, buildPythonEnv());
  if (!res || res.code !== 0) return null;
  try {
    const parsed = JSON.parse(res.stdout.trim()) as { ok?: boolean; error?: string | null };
    return {
      ok: !!parsed.ok,
      ...(typeof parsed.error === "string" && parsed.error ? { error: parsed.error } : {}),
    };
  } catch {
    return null;
  }
}

async function detectNvidiaSmi(): Promise<{ gpu: boolean; gpuName?: string; driverVersion?: string }> {
  const now = Date.now();
  if (gpuCache && now - gpuCache.at < CACHE_TTL_MS) return gpuCache.value;
  let value: { gpu: boolean; gpuName?: string; driverVersion?: string } = { gpu: false };
  const res = await run("nvidia-smi", ["--query-gpu=name,driver_version", "--format=csv,noheader"], 3000);
  if (res) {
    const first = res.stdout.split("\n")[0]?.trim() ?? "";
    if (res.code === 0 && first) {
      const [name, driver] = first.split(",").map((s) => s?.trim());
      value = { gpu: true, ...(name ? { gpuName: name } : {}), ...(driver ? { driverVersion: driver } : {}) };
    }
  }
  gpuCache = { at: now, value };
  return value;
}

const CUDA_PROBE_CODE = `
import json
info = {"torch": None, "cuda_build": None, "available": False, "device": None, "init_error": None, "driver_lib": None}
try:
    import torch
    info["torch"] = torch.__version__
    info["cuda_build"] = torch.version.cuda
    try:
        info["available"] = bool(torch.cuda.is_available())
        if info["available"]:
            info["device"] = torch.cuda.get_device_name(0)
    except Exception as e:
        info["init_error"] = str(e)
    if info["cuda_build"] and not info["available"] and info["init_error"] is None:
        try:
            import ctypes
            ctypes.CDLL("libcuda.so.1")
            info["driver_lib"] = "loadable"
        except OSError:
            info["driver_lib"] = "missing"
        try:
            torch.cuda.init()
        except Exception as e:
            info["init_error"] = str(e)
except Exception as e:
    info["init_error"] = "import failed: " + str(e)
print(json.dumps(info))
`;

interface CudaProbe {
  available: boolean;
  torchVersion?: string;

  cudaBuild?: string | null;
  deviceName?: string;
  initError?: string;

  driverLib?: string;
}

function classifyCuda(
  probe: CudaProbe,
  nvidia: { gpu: boolean; gpuName?: string; driverVersion?: string },
): CudaDetail {
  if (probe.available) {
    return {
      reason: "ok",
      short: "CUDA usable",
      fix: "",
      ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
      torchCudaBuild: probe.cudaBuild ?? null,
      ...(nvidia.driverVersion ? { driverVersion: nvidia.driverVersion } : {}),
    };
  }
  if (!nvidia.gpu) {
    return {
      reason: "no-gpu",
      short: "no NVIDIA GPU",
      fix: "",
      ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
      torchCudaBuild: probe.cudaBuild ?? null,
    };
  }
  if (probe.torchVersion === undefined) {
    return { reason: "no-torch", short: "PyTorch not importable", fix: "" };
  }
  if (probe.cudaBuild == null) {
    return {
      reason: "cpu-build",
      short: "CPU-only PyTorch build",
      fix: "Reinstall PyTorch with CUDA — see README → GPU acceleration (the updated flake.nix does it automatically on `nix develop`).",
      ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
      torchCudaBuild: null,
      ...(nvidia.driverVersion ? { driverVersion: nvidia.driverVersion } : {}),
    };
  }
  const err = (probe.initError ?? "").toLowerCase();
  if (
    probe.driverLib === "missing" ||
    err.includes("no nvidia driver") ||
    err.includes("libcuda") ||
    err.includes("cannot open shared object") ||
    err.includes("cuda_driver") ||
    err.includes("found no cuda")
  ) {
    return {
      reason: "driver-lib",
      short: "NVIDIA driver not visible to Python",
      fix: "Start the app from `nix develop` (it exports /run/opengl-driver/lib for the driver libraries), or add that path to LD_LIBRARY_PATH yourself.",
      ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
      torchCudaBuild: probe.cudaBuild ?? null,
      ...(nvidia.driverVersion ? { driverVersion: nvidia.driverVersion } : {}),
    };
  }
  if (
    err.includes("insufficient") ||
    err.includes("too old") ||
    err.includes("forward compatibility") ||
    err.includes("version is too low")
  ) {
    return {
      reason: "driver-old",
      short: "NVIDIA driver too old for this PyTorch CUDA build",
      fix: "Update the NVIDIA driver (≥ 550 recommended), or install the cu121 PyTorch build — see README → GPU acceleration.",
      ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
      torchCudaBuild: probe.cudaBuild ?? null,
      ...(nvidia.driverVersion ? { driverVersion: nvidia.driverVersion } : {}),
    };
  }
  return {
    reason: "unknown",
    short: "CUDA not usable",
    fix: "See README → GPU acceleration for the driver / PyTorch install matrix.",
    ...(probe.torchVersion ? { torchVersion: probe.torchVersion } : {}),
    torchCudaBuild: probe.cudaBuild ?? null,
    ...(nvidia.driverVersion ? { driverVersion: nvidia.driverVersion } : {}),
  };
}

async function detectCuda(): Promise<CudaProbe> {
  const now = Date.now();
  if (cudaCache && now - cudaCache.at < CACHE_TTL_MS) return cudaCache.value;
  const value: CudaProbe = { available: false };
  const probes = await probePythons();
  const withTorch = probes.find((p) => p.probed && p.torch);
  if (withTorch) {
    const res = await run(
      withTorch.candidate.bin,
      ["-c", CUDA_PROBE_CODE],
      60_000,
      buildPythonEnv(),
    );
    if (res && res.code === 0) {
      try {
        const parsed = JSON.parse(res.stdout.trim()) as {
          torch?: string | null;
          cuda_build?: string | null;
          available?: boolean;
          device?: string | null;
          init_error?: string | null;
          driver_lib?: string | null;
        };
        value.available = !!parsed.available;
        if (typeof parsed.torch === "string") value.torchVersion = parsed.torch;
        value.cudaBuild =
          typeof parsed.cuda_build === "string" ? parsed.cuda_build : parsed.cuda_build === null ? null : undefined;
        if (typeof parsed.device === "string") value.deviceName = parsed.device;
        if (typeof parsed.init_error === "string") value.initError = parsed.init_error;
        if (typeof parsed.driver_lib === "string") value.driverLib = parsed.driver_lib;
      } catch {

      }
    }
  }
  cudaCache = { at: now, value };
  return value;
}

async function detectDemucsInternal(): Promise<DemucsDetection> {
  let value: DemucsDetection = { available: false, command: null, reason: "Demucs is not installed on this host" };

  const whichDemucs = await run("which", ["demucs"], 3000);
  if (whichDemucs && whichDemucs.code === 0 && whichDemucs.stdout.trim().length > 0) {
    const version = await run("demucs", ["--version"], 15_000);
    if (version && version.code === 0) {
      value = { available: true, command: { bin: "demucs", prefixArgs: [] } };
    }
  }

  if (!value.available) {
    const venvDemucs = venvBin("demucs");
    if (existsSync(venvDemucs)) {
      const version = await run(venvDemucs, ["--version"], 15_000);
      if (version && version.code === 0) {
        value = { available: true, command: { bin: venvDemucs, prefixArgs: [] } };
      }
    }
  }

  if (!value.available) {
    const probes = await probePythons();
    const viaModule = probes.find((p) => p.probed && p.demucs && p.torch);
    if (viaModule) {
      value = { available: true, command: { bin: viaModule.candidate.bin, prefixArgs: ["-m", "demucs.separate"] } };
    } else {
      const demucsNoTorch = probes.find((p) => p.probed && p.demucs && !p.torch);
      if (demucsNoTorch) {
        value = { available: false, command: null, reason: "python has demucs but torch is missing" };
      }
    }
  }

  return value;
}

export async function detectDemucs(): Promise<DemucsDetection> {
  const now = Date.now();
  if (demucsCache && now - demucsCache.at < CACHE_TTL_MS) return demucsCache.value;
  const value = await detectDemucsInternal();
  demucsCache = { at: now, value };
  return value;
}

async function detectEnsembleInternal(): Promise<EnsembleDetection> {
  const probes = await probePythons();
  let firstImportError: string | null = null;
  let sawUnverifiable = false;
  for (const probe of probes) {
    if (!probe.probed || !probe.audioSeparator) continue;

    const deep = await deepImportEnsemble(probe.candidate.bin);
    if (deep === null) {
      sawUnverifiable = true;
      continue;
    }
    if (deep.ok) {
      return { available: true, python: probe.candidate.bin };
    }
    if (firstImportError === null) firstImportError = deep.error ?? "import failed";
  }
  const hasPackage = probes.some((p) => p.probed && p.audioSeparator);
  let reason: string;
  if (hasPackage && firstImportError) {
    reason = `the audio-separator package is installed but broken — import failed (${firstImportError}; a base install lacks onnxruntime, which it imports)`;
  } else if (hasPackage && sawUnverifiable) {
    reason = "the audio-separator package is installed but its import could not be verified (probe timed out)";
  } else {
    reason = "the audio-separator Python package is not installed on this host";
  }
  return { available: false, python: null, reason };
}

export async function detectEnsemble(): Promise<EnsembleDetection> {
  const now = Date.now();
  if (ensembleCache && now - ensembleCache.at < CACHE_TTL_MS) return ensembleCache.value;
  const value = await detectEnsembleInternal();
  ensembleCache = { at: now, value };
  return value;
}

export async function getCapabilities(): Promise<CapabilitiesResult> {
  const now = Date.now();
  if (capabilitiesCache && now - capabilitiesCache.at < CACHE_TTL_MS) return capabilitiesCache.value;

  const [probes, nvidia, cudaProbe, demucs, ensemble] = await Promise.all([
    probePythons(),
    detectNvidiaSmi(),
    detectCuda(),
    detectDemucs(),
    detectEnsemble(),
  ]);

  const firstUsable = probes.find((p) => p.probed) ?? null;
  const levels: LevelInfo[] = ALL_QUALITIES.map((id) => {
    const engine = engineForQuality(id);
    const base: LevelInfo = { id, engine, label: QUALITY_LABELS[id], available: true };
    if (id === "high" && !demucs.available) {
      return {
        ...base,
        available: false,
        note: `Needs the Demucs neural pipeline on this host (${demucs.reason ?? "not installed"}) — install it with flake.nix or "pip install demucs" (see README).`,
      };
    }
    if (id === "maximum" && !ensemble.available) {
      return {
        ...base,
        available: false,
        note: `Needs a working audio-separator install on this host — ${
          ensemble.reason ?? "not installed"
        }. Fix: re-enter \`nix develop\` (the updated flake.nix auto-installs missing packages), or run "pip install 'audio-separator[cpu]'" in the project .venv (see README).`,
      };
    }
    return base;
  });

  const recommended = levels.reduce<SeparationQuality>(
    (best, lvl) => (lvl.available ? lvl.id : best),
    "fast",
  );

  const cudaDetail = classifyCuda(cudaProbe, nvidia);
  const notes: string[] = [];
  if (cudaProbe.available) {
    notes.push(
      `CUDA is available${nvidia.gpuName ? ` (${nvidia.gpuName})` : ""} — the neural tiers run on the GPU.`,
    );
  } else if (nvidia.gpu) {
    const detail =
      cudaDetail.reason === "cpu-build"
        ? `GPU detected (${nvidia.gpuName ?? "NVIDIA"}), but the installed PyTorch is a CPU-only build — neural tiers run on the CPU. Fix: ${cudaDetail.fix}`
        : `GPU detected (${nvidia.gpuName ?? "NVIDIA"}), ${cudaDetail.short.toLowerCase()} — neural tiers run on the CPU. Fix: ${cudaDetail.fix}`;
    notes.push(detail);
  } else {
    notes.push("No NVIDIA GPU detected — neural tiers run on the CPU.");
  }
  notes.push("All separation runs on the host — nothing is processed in your browser.");

  const value: CapabilitiesResult = {
    python: !!firstUsable,
    pythonSource: firstUsable?.candidate.source ?? null,
    demucs: demucs.available,
    ensemble: ensemble.available,
    gpu: nvidia.gpu || cudaProbe.available,
    ...(nvidia.gpuName ? { gpuName: nvidia.gpuName } : cudaProbe.deviceName ? { gpuName: cudaProbe.deviceName } : {}),
    cuda: cudaProbe.available,
    cudaDetail,
    levels,
    recommended,
    notes: notes.join(" "),
  };
  capabilitiesCache = { at: now, value };
  return value;
}

export function resetDetectionCache(): void {
  gpuCache = null;
  cudaCache = null;
  pythonCache = null;
  demucsCache = null;
  ensembleCache = null;
  capabilitiesCache = null;
}
