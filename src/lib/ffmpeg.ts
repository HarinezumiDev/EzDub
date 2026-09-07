import { execFile } from "node:child_process"

const CACHE_TTL_MS = 60_000

let cache: { at: number; value: { available: boolean; version: string | null } } | null = null

function run(cmd: string, args: string[], timeoutMs: number): Promise<string | null> {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { timeout: timeoutMs, windowsHide: true, maxBuffer: 1024 * 1024 }, (err, stdout) => {
        if (err) resolve(null)
        else resolve(String(stdout ?? ""))
      })
    } catch {
      resolve(null)
    }
  })
}

export async function detectFfmpeg(): Promise<{ available: boolean; version: string | null }> {
  if (cache && Date.now() - cache.at < CACHE_TTL_MS) return cache.value
  const whichOut = await run("which", ["ffmpeg"], 3000)
  let value = { available: false, version: null as string | null }
  if (whichOut && whichOut.trim().length > 0) {
    const versionOut = await run("ffmpeg", ["-version"], 3000)
    const version = versionOut ? (versionOut.split("\n")[0] ?? "").trim() : null
    value = { available: true, version: version || "ffmpeg" }
  }
  cache = { at: Date.now(), value }
  return value
}
