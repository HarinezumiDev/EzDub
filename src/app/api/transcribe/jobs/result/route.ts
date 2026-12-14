import { NextResponse } from "next/server";
import { readFileSync } from "node:fs";
import {
  getTranscribeJobStatus,
  isValidTranscribeJobId,
  transcribeResultPath,
} from "@/lib/transcribe/jobs";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const id = new URL(req.url).searchParams.get("id");
  if (!id) return NextResponse.json({ error: "Missing 'id' query parameter." }, { status: 400 });
  if (!isValidTranscribeJobId(id)) {
    return NextResponse.json({ error: "Invalid job id." }, { status: 400 });
  }
  const status = getTranscribeJobStatus(id);
  if (!status) return NextResponse.json({ error: "Job not found." }, { status: 404 });
  if (status.status !== "done") {
    return NextResponse.json({ error: `Job is ${status.status} — result is not ready.` }, { status: 409 });
  }
  const p = transcribeResultPath(id);
  if (!p) return NextResponse.json({ error: "Result file is missing." }, { status: 404 });
  try {
    const raw = readFileSync(p, "utf8");
    return new NextResponse(raw, {
      headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
    });
  } catch {
    return NextResponse.json({ error: "Could not read the result file." }, { status: 500 });
  }
}
