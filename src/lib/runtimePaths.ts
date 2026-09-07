export function runtimeProjectRoot(): string {
  return process.env.EZDUB_PROJECT_ROOT ?? process.cwd();
}

function concatJoin(base: string, ...segments: string[]): string {
  let out = base.replace(/\/+$/, "");
  for (const seg of segments) {
    out += "/" + seg.replace(/^\/+/, "");
  }
  return out;
}

export function projectFile(rel: string): string {
  return concatJoin(runtimeProjectRoot(), rel);
}

export function venvBin(name: string): string {
  const explicit = process.env.EZDUB_VENV;
  if (explicit) return concatJoin(explicit, "bin", name);
  return concatJoin(runtimeProjectRoot(), ".venv/bin", name);
}

export function venvPythonCandidates(): string[] {
  const explicit = process.env.EZDUB_VENV;
  if (explicit) {
    return [concatJoin(explicit, "bin/python3"), concatJoin(explicit, "bin/python")];
  }
  const root = runtimeProjectRoot();
  return [concatJoin(root, ".venv/bin/python3"), concatJoin(root, ".venv/bin/python")];
}
