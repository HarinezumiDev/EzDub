import { NextResponse } from "next/server"
import { deleteProject, readProject } from "@/lib/projects"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    const data = await readProject(id)
    if (!data) return NextResponse.json({ error: "Project not found" }, { status: 404 })
    return NextResponse.json(data)
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    )
  }
}

export async function DELETE(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const { id } = await ctx.params
  try {
    const ok = await deleteProject(id)
    if (!ok) return NextResponse.json({ error: "Project not found" }, { status: 404 })
    return NextResponse.json({ deleted: id })
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : String(err) },
      { status: 400 },
    )
  }
}
