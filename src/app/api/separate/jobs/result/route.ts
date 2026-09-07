import { NextResponse } from "next/server";
import { createReadStream, existsSync, statSync } from "node:fs";
import { Readable } from "node:stream";
import type { ReadableStream as NodeWebReadableStream } from "node:stream/web";
import { getJobStatus, jobStemPaths, isValidJobId } from "@/lib/separation/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const VALID_STEMS = ["vocals", "accompaniment"] as const;
type Stem = (typeof VALID_STEMS)[number];

export async function GET(req: Request) {
  const params = new URL(req.url).searchParams;
  const id = params.get("id");
  const stem = params.get("stem");

  if (!id) {
    return NextResponse.json({ error: "Missing 'id' query parameter." }, { status: 400 });
  }
  if (!isValidJobId(id)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }
  if (!stem || !VALID_STEMS.includes(stem as Stem)) {
    return NextResponse.json(
      { error: "Missing or invalid 'stem' query parameter (expected 'vocals' or 'accompaniment')." },
      { status: 400 },
    );
  }

  const status = getJobStatus(id);
  if (!status) {
    return NextResponse.json({ error: "Job not found." }, { status: 404 });
  }
  if (status.status !== "done") {
    return NextResponse.json(
      { error: `Job is not finished yet (status: ${status.status}).` },
      { status: 409 },
    );
  }

  const paths = jobStemPaths(id);
  const filePath = stem === "vocals" ? paths?.vocals : paths?.accompaniment;
  if (!filePath || !existsSync(filePath)) {
    return NextResponse.json({ error: `Stem '${stem}' is not available for this job.` }, { status: 404 });
  }

  const size = statSync(filePath).size;
  const nodeStream = createReadStream(filePath);
  const webStream = Readable.toWeb(nodeStream) as unknown as NodeWebReadableStream<Uint8Array>;

  return new Response(webStream as unknown as ReadableStream<Uint8Array>, {
    status: 200,
    headers: {
      "Content-Type": "audio/wav",
      "Content-Disposition": `attachment; filename="${stem === "vocals" ? "vocals" : "accompaniment"}.wav"`,
      "Cache-Control": "no-store",
      "Content-Length": String(size),
    },
  });
}
