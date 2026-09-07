import { NextResponse } from "next/server"
import { detectFfmpeg } from "@/lib/ffmpeg"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  const detected = await detectFfmpeg()
  return NextResponse.json({
    ffmpeg: detected.available,
    version: detected.version,
  })
}
