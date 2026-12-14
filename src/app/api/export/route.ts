import { NextResponse } from "next/server"
import { promises as fs } from "fs"
import { createReadStream } from "node:fs"
import { spawn } from "node:child_process"
import path from "node:path"
import os from "node:os"
import { Readable } from "node:stream"
import { detectFfmpeg } from "@/lib/ffmpeg"
import { resolveMediaPath, writeStream } from "@/lib/projects"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"
export const maxDuration = 600

async function fileExists(p: string): Promise<boolean> {
  try {
    await fs.stat(p)
    return true
  } catch {
    return false
  }
}

function runFfmpeg(args: string[]): Promise<{ code: number; stderr: string }> {
  return new Promise((resolve) => {
    const proc = spawn("ffmpeg", args, { windowsHide: true })
    let stderr = ""
    proc.stderr.on("data", (d) => {
      stderr += String(d)
      if (stderr.length > 64_000) stderr = stderr.slice(-32_000)
    })

    const killer = setTimeout(() => proc.kill("SIGKILL"), 10 * 60_000)
    proc.on("error", () => {
      clearTimeout(killer)
      resolve({ code: -1, stderr: "ffmpeg could not be spawned" })
    })
    proc.on("close", (code) => {
      clearTimeout(killer)
      resolve({ code: code ?? -1, stderr })
    })
  })
}

function runFfprobe(args: string[]): Promise<{ code: number; stdout: string }> {
  return new Promise((resolve) => {
    const proc = spawn("ffprobe", args, { windowsHide: true })
    let stdout = ""
    proc.stdout.on("data", (d) => {
      stdout += String(d)
      if (stdout.length > 16_000) stdout = stdout.slice(-8000)
    })
    const killer = setTimeout(() => proc.kill("SIGKILL"), 60_000)
    proc.on("error", () => {
      clearTimeout(killer)
      resolve({ code: -1, stdout: "" })
    })
    proc.on("close", (code) => {
      clearTimeout(killer)
      resolve({ code: code ?? -1, stdout })
    })
  })
}

export async function POST(req: Request) {
  const detected = await detectFfmpeg()
  if (!detected.available) {
    return NextResponse.json(
      { error: "FFmpeg is not installed on the host — install it to enable MP4 export." },
      { status: 503 },
    )
  }

  let tmpDir: string | null = null
  try {
    const form = await req.formData()
    const newVoiceRaw = form.get("newVoice")
    if (!(newVoiceRaw instanceof File) || newVoiceRaw.size === 0) {
      return NextResponse.json({ error: "Missing new voice track" }, { status: 400 })
    }
    const projectId = String(form.get("projectId") ?? "")
    const outName = String(form.get("filename") ?? "ezdub_dubbed.mp4").replace(/[^\w.\- ]+/g, "_") || "ezdub_dubbed.mp4"
    const numField = (key: string, fallback: number): number => {
      const raw = form.get(key)
      const v = raw === null ? NaN : Number(String(raw))
      return Number.isFinite(v) ? Math.min(8, Math.max(0, v)) : fallback
    }
    // amix weights: [accompaniment(music), new voice]
    const musicWeight = numField("musicWeight", 1)
    const voiceWeight = numField("voiceWeight", 1)
    if (musicWeight <= 0 && voiceWeight <= 0) {
      return NextResponse.json(
        { error: "Both mix levels are at 0% — nothing to mix. Raise Voice or Music in the Export dialog." },
        { status: 400 },
      )
    }

    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "ezdub-export-"))

    const newVoicePath = path.join(tmpDir, "new_voice.wav")
    await writeStream(newVoicePath, newVoiceRaw)

    const accompRaw = form.get("accomp")
    let accompPath: string | null = null
    if (accompRaw instanceof File && accompRaw.size > 0) {
      accompPath = path.join(tmpDir, "accomp.wav")
      await writeStream(accompPath, accompRaw)
    } else if (projectId) {
      const p = resolveMediaPath(projectId, ["accomp.wav"])
      if (await fileExists(p)) accompPath = p
    }
    if (!accompPath) {
      return NextResponse.json(
        { error: "No accompaniment stem available — save the project to the host first." },
        { status: 400 },
      )
    }

    const videoRaw = form.get("video")
    let videoPath: string | null = null
    if (videoRaw instanceof File && videoRaw.size > 0) {
      videoPath = path.join(tmpDir, "video.mp4")
      await writeStream(videoPath, videoRaw)
    } else if (projectId) {
      const p = resolveMediaPath(projectId, ["video.mp4"])
      if (await fileExists(p)) videoPath = p
    }
    if (!videoPath) {
      return NextResponse.json(
        { error: "No video file available — save the project to the host first." },
        { status: 400 },
      )
    }

    const outPath = path.join(tmpDir, "output.mp4")

    const args = [
      "-y",
      "-i", videoPath,
      "-i", accompPath,
      "-i", newVoicePath,
      "-filter_complex", `[1:a][2:a]amix=inputs=2:weights=${musicWeight} ${voiceWeight}:normalize=0[aout]`,
      // First video stream only: uploads may carry attached pictures (png cover art)
      // which -map 0:v would copy into the output as a bogus video stream.
      "-map", "0:v:0",
      "-map", "[aout]",
      "-c:v", "copy",
      "-c:a", "aac",
      "-b:a", "192k",
      "-shortest",
      "-movflags", "+faststart",
      outPath,
    ]
    const result = await runFfmpeg(args)
    if (result.code !== 0 || !(await fileExists(outPath))) {
      const tail = result.stderr.slice(-1500)
      return NextResponse.json(
        { error: `FFmpeg export failed (exit ${result.code}). ${tail}` },
        { status: 500 },
      )
    }

    // Verify the deliverable: must contain a video and an audio stream,
    // otherwise we'd hand the user a silent (or picture-less) file.
    const probe = await runFfprobe([
      "-v", "error",
      "-show_entries", "stream=codec_type",
      "-of", "csv=p=0",
      outPath,
    ])
    // A missing ffprobe binary must not break exports — verify only when it runs.
    if (probe.code === 0) {
      const types = probe.stdout.split(/[\r\n]+/).map((s) => s.trim()).filter(Boolean)
      if (!types.includes("video") || !types.includes("audio")) {
        await fs.rm(outPath, { force: true }).catch(() => {})
        return NextResponse.json(
          { error: `Export verification failed — output has streams [${types.join(", ") || "none"}]. Please retry the export.` },
          { status: 500 },
        )
      }
    }

    const stat = await fs.stat(outPath)
    const nodeStream = createReadStream(outPath)

    const dirForCleanup = tmpDir
    nodeStream.on("close", () => {
      void fs.rm(dirForCleanup, { recursive: true, force: true }).catch(() => {})
    })
    tmpDir = null
    const body = Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>
    return new Response(body, {
      status: 200,
      headers: {
        "Content-Type": "video/mp4",
        "Content-Length": String(stat.size),
        "Content-Disposition": `attachment; filename="${path.basename(outName)}"`,
      },
    })
  } catch (err) {
    if (tmpDir) await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {})
    return NextResponse.json(
      { error: `Export failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    )
  }
}
