import { NextResponse } from "next/server";
import { getCapabilities } from "@/lib/separation/engines";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET() {
  const capabilities = await getCapabilities();
  return NextResponse.json(capabilities, {
    headers: { "Cache-Control": "no-store" },
  });
}
