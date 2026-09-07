import { NextResponse } from "next/server";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { createJob, enqueueSeparation, getJobStatus, deleteJob, listJobStatuses, isValidJobId } from "@/lib/separation/jobs";
import { Transform } from "node:stream";
import { detectDemucs, detectEnsemble } from "@/lib/separation/engines";
import { engineForQuality } from "@/lib/separation/types";
import type { SeparationDevice, SeparationQuality } from "@/lib/separation/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const QUALITIES: SeparationQuality[] = ["fast", "balanced", "high", "maximum"];
const DEVICES: SeparationDevice[] = ["cpu", "gpu"];
const MAX_INPUT_BYTES = 800 * 1024 * 1024;
const VALID_EXT = /^[a-z0-9]{1,8}$/;

function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

export async function POST(req: Request) {
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("Expected multipart/form-data body.");
  }

  const fileEntry = form.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    return badRequest("Missing 'file' field (audio blob).");
  }
  const file = fileEntry as File;
  if (file.size <= 0) {
    return badRequest("Uploaded file is empty.");
  }
  if (file.size > MAX_INPUT_BYTES) {
    return NextResponse.json({ error: "Uploaded file exceeds the 800 MB limit." }, { status: 413 });
  }

  const quality = String(form.get("quality") ?? "balanced") as SeparationQuality;
  const device = String(form.get("device") ?? "cpu") as SeparationDevice;
  if (!QUALITIES.includes(quality)) return badRequest(`Unknown quality '${quality}'.`);
  if (!DEVICES.includes(device)) return badRequest(`Unknown device '${device}'.`);
  const engine = engineForQuality(quality);

  if (engine === "demucs") {
    const detection = await detectDemucs();
    if (!detection.available) {
      return badRequest(
        `The High tier needs Demucs on this host${detection.reason ? ` (${detection.reason})` : ""}. Install it with flake.nix or "pip install demucs" (see README).`,
      );
    }
  }
  if (engine === "ensemble") {
    const detection = await detectEnsemble();
    if (!detection.available) {
      return badRequest(
        `The Maximum tier needs a working audio-separator install on this host${
          detection.reason ? ` (${detection.reason})` : ""
        }. Fix: re-enter \`nix develop\` (the updated flake.nix auto-installs missing packages), or run "pip install 'audio-separator[cpu]'" in the project .venv (see README).`,
      );
    }
  }

  let ext = "bin";
  const extRaw = form.get("ext");
  if (typeof extRaw === "string" && extRaw.trim().length > 0) {
    const cleaned = extRaw.trim().toLowerCase().replace(/^\./, "");
    if (VALID_EXT.test(cleaned)) ext = cleaned;
  }

  const { id: jobId, inputPath } = createJob({
    engine,
    quality,
    device,
    inputName: `input.${ext}`,
    inputSize: file.size,
  });

  try {
    const webStream = file.stream() as unknown as NodeWebReadableStream<Uint8Array>;
    let written = 0;
    const limiter = new Transform({
      transform(chunk: Buffer, _enc, cb) {
        written += chunk.length;
        if (written > MAX_INPUT_BYTES) cb(new Error("Uploaded file exceeds the 800 MB limit"));
        else cb(null, chunk);
      },
    });
    await pipeline(Readable.fromWeb(webStream), limiter, createWriteStream(inputPath));
  } catch (err) {
    deleteJob(jobId);
    return NextResponse.json(
      { error: `Failed to store the uploaded file: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

  enqueueSeparation(jobId);

  return NextResponse.json({ jobId });
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) {
    const list = listJobStatuses();
    return NextResponse.json(list, { headers: { "Cache-Control": "no-store" } });
  }
  if (!isValidJobId(id)) return badRequest("Invalid job id.");
  const status = getJobStatus(id);
  if (!status) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return badRequest("Missing 'id' query parameter.");
  if (!isValidJobId(id)) return badRequest("Invalid job id.");
  const ok = deleteJob(id);
  if (!ok) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  return NextResponse.json({ ok: true });
}
