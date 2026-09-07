import { NextResponse } from "next/server"
import { promises as fs } from "fs"
import { createReadStream } from "node:fs"
import { Readable } from "node:stream"
import { resolveMediaPath } from "@/lib/projects"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const CONTENT_TYPES: Record<string, string> = {
  ".mp4": "video/mp4",
  ".wav": "audio/wav",
  ".json": "application/json",
}

function webStream(nodeStream: Readable): ReadableStream<Uint8Array> {
  return Readable.toWeb(nodeStream) as unknown as ReadableStream<Uint8Array>
}

export async function GET(req: Request, ctx: { params: Promise<{ id: string; file: string[] }> }) {
  const { id, file } = await ctx.params
  let filePath: string
  try {
    filePath = resolveMediaPath(id, file)
  } catch {
    return NextResponse.json({ error: "Invalid media path" }, { status: 400 })
  }

  let size: number
  try {
    size = (await fs.stat(filePath)).size
  } catch {
    return NextResponse.json({ error: "Media file not found" }, { status: 404 })
  }

  const ext = filePath.slice(filePath.lastIndexOf(".")).toLowerCase()
  const type = CONTENT_TYPES[ext] ?? "application/octet-stream"

  const rangeHeader = req.headers.get("range")
  if (rangeHeader) {
    const m = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim())
    if (m && (m[1] !== "" || m[2] !== "")) {
      const start = m[1] === "" ? 0 : parseInt(m[1], 10)
      const end = m[2] === "" ? size - 1 : Math.min(parseInt(m[2], 10), size - 1)
      if (start <= end && start < size) {
        const stream = createReadStream(filePath, { start, end })
        return new Response(webStream(stream), {
          status: 206,
          headers: {
            "Content-Type": type,
            "Content-Length": String(end - start + 1),
            "Content-Range": `bytes ${start}-${end}/${size}`,
            "Accept-Ranges": "bytes",
            "Cache-Control": "no-store",
          },
        })
      }
      return new Response(null, {
        status: 416,
        headers: { "Content-Range": `bytes */${size}` },
      })
    }
  }

  const stream = createReadStream(filePath)
  return new Response(webStream(stream), {
    status: 200,
    headers: {
      "Content-Type": type,
      "Content-Length": String(size),
      "Accept-Ranges": "bytes",
      "Cache-Control": "no-store",
    },
  })
}
