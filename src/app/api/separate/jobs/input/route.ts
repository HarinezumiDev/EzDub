import { NextResponse } from "next/server";
import { createReadStream, existsSync, statSync, readFileSync } from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { getJobStatus, isValidJobId } from "@/lib/separation/jobs";
import { jobDir } from "@/lib/separation/jobs";
import path from "node:path";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) {
    return NextResponse.json({ error: "Missing 'id' query parameter." }, { status: 400 });
  }
  if (!isValidJobId(id)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }
  const status = getJobStatus(id);
  if (!status) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  let inputName = "input.bin";
  try {
    const raw = readFileSync(path.join(jobDir(id), "job.json"), "utf8");
    const meta = JSON.parse(raw) as { inputName?: string };
    if (meta.inputName) {
      const cand = path.basename(meta.inputName);
      if (cand && !cand.includes("..") && /^[a-z0-9._-]{1,64}$/i.test(cand)) inputName = cand;
    }
  } catch {}
  const filePath = path.join(jobDir(id), inputName);

  let resolved = filePath;
  if (!existsSync(resolved)) {

    const candidates = ["input.m4v", "input.mp4", "input.bin", "input.wav", "input.webm", "input.m4a"];
    for (const c of candidates) {
      const p = path.join(jobDir(id), c);
      if (existsSync(p)) {
        resolved = p;
        inputName = c;
        break;
      }
    }
  }
  if (!existsSync(resolved)) {
    return NextResponse.json({ error: "Original input file not found for this job." }, { status: 404 });
  }
  const size = statSync(resolved).size;
  const ext = path.extname(resolved).toLowerCase();
  const mime =
    ext === ".mp4" || ext === ".m4v"
      ? "video/mp4"
      : ext === ".wav"
        ? "audio/wav"
        : ext === ".webm"
          ? "video/webm"
          : "application/octet-stream";
  const nodeStream = createReadStream(resolved);
  const webStream = Readable.toWeb(nodeStream) as unknown as NodeWebReadableStream<Uint8Array>;
  return new Response(webStream as unknown as ReadableStream<Uint8Array>, {
    status: 200,
    headers: {
      "Content-Type": mime,
      "Content-Disposition": `attachment; filename="${inputName}"`,
      "Cache-Control": "no-store",
      "Content-Length": String(size),
    },
  });
}
