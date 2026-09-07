import { existsSync } from "node:fs";

const DRIVER_LIB_DIRS = [
  "/run/opengl-driver/lib",
  "/usr/lib/wsl/lib",
  "/usr/local/cuda/lib64",
];

const DRIVER_LIB_CACHE_TTL_MS = 30_000;

let driverLibDirCache: { at: number; dirs: string[] } | null = null;

function existingDriverLibDirs(): string[] {
  if (driverLibDirCache && Date.now() - driverLibDirCache.at < DRIVER_LIB_CACHE_TTL_MS) {
    return driverLibDirCache.dirs;
  }
  const dirs = DRIVER_LIB_DIRS.filter((d) => {
    try {
      return existsSync(d);
    } catch {
      return false;
    }
  });
  driverLibDirCache = { at: Date.now(), dirs };
  return dirs;
}

export interface PythonEnvOptions {

  forceCpu?: boolean;
}

export function buildPythonEnv(opts: PythonEnvOptions = {}): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, PYTHONUNBUFFERED: "1" };
  const driverDirs = existingDriverLibDirs();
  if (driverDirs.length > 0) {
    const current = env.LD_LIBRARY_PATH ?? "";
    const missing = driverDirs.filter((d) => !current.split(":").includes(d));
    if (missing.length > 0) env.LD_LIBRARY_PATH = [...missing, current].filter(Boolean).join(":");
  }
  if (opts.forceCpu) env.CUDA_VISIBLE_DEVICES = "";
  return env;
}

export function hasNonStandardDriverLibDir(): boolean {
  return existingDriverLibDirs().length > 0;
}
