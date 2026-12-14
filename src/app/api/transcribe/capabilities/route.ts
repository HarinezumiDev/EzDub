import { NextResponse } from "next/server";
import { getTranscribeCapabilities } from "@/lib/transcribe/engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const caps = await getTranscribeCapabilities();
  return NextResponse.json(caps, { headers: { "Cache-Control": "no-store" } });
}
