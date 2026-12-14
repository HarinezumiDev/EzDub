import { NextResponse } from "next/server";
import { createWriteStream } from "node:fs";
import { Readable } from "node:stream";
import { pipeline } from "node:stream/promises";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { Transform } from "node:stream";
import {
  createTranscribeJob,
  deleteTranscribeJob,
  enqueueTranscribe,
  getTranscribeJobStatus,
  isValidTranscribeJobId,
} from "@/lib/transcribe/jobs";
import { getTranscribeCapabilities } from "@/lib/transcribe/engines";
import type {
  TranscribeDevice,
  TranscribeLanguage,
  TranscribeModel,
  TranscribeOptions,
} from "@/lib/transcribe/types";
import { TRANSCRIBE_LANGUAGES, TRANSCRIBE_MODELS } from "@/lib/transcribe/types";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX_INPUT_BYTES = 800 * 1024 * 1024;

function badRequest(message: string): NextResponse {
  return NextResponse.json({ error: message }, { status: 400 });
}

const MODEL_IDS = new Set(TRANSCRIBE_MODELS.map((m) => m.id));
const LANG_IDS = new Set(TRANSCRIBE_LANGUAGES.map((l) => l.id));

export async function POST(req: Request) {
  const caps = await getTranscribeCapabilities();
  if (!caps.available) {
    return badRequest(`Transcription is unavailable on this host (${caps.reason ?? "missing packages"}).`);
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return badRequest("Expected multipart/form-data body.");
  }

  const fileEntry = form.get("file");
  if (!fileEntry || typeof fileEntry === "string") {
    return badRequest("Missing 'file' field (vocals audio blob).");
  }
  const file = fileEntry as File;
  if (file.size <= 0) return badRequest("Uploaded file is empty.");
  if (file.size > MAX_INPUT_BYTES) {
    return NextResponse.json({ error: "Uploaded file exceeds the 800 MB limit." }, { status: 413 });
  }

  const model = String(form.get("model") ?? "medium") as TranscribeModel;
  const language = String(form.get("language") ?? "auto") as TranscribeLanguage;
  const device = String(form.get("device") ?? "gpu") as TranscribeDevice;
  const speakersRaw = Number(form.get("speakers") ?? 0);
  if (!MODEL_IDS.has(model)) return badRequest(`Unknown model '${model}'.`);
  if (!LANG_IDS.has(language)) return badRequest(`Unknown language '${language}'.`);
  if (device !== "cpu" && device !== "gpu") return badRequest(`Unknown device '${device}'.`);
  const speakers = Number.isFinite(speakersRaw) ? Math.max(0, Math.min(6, Math.round(speakersRaw))) : 0;

  const options: TranscribeOptions = { model, language, speakers, device };
  const { id: jobId, inputPath } = createTranscribeJob(options, "vocals.wav", file.size);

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
    deleteTranscribeJob(jobId);
    return NextResponse.json(
      { error: `Failed to store the uploaded file: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    );
  }

  enqueueTranscribe(jobId);
  return NextResponse.json({ jobId });
}

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return badRequest("Missing 'id' query parameter.");
  if (!isValidTranscribeJobId(id)) return badRequest("Invalid job id.");
  const status = getTranscribeJobStatus(id);
  if (!status) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  return NextResponse.json(status, { headers: { "Cache-Control": "no-store" } });
}

export async function DELETE(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return badRequest("Missing 'id' query parameter.");
  if (!isValidTranscribeJobId(id)) return badRequest("Invalid job id.");
  const ok = deleteTranscribeJob(id);
  if (!ok) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  return NextResponse.json({ ok: true });
}
