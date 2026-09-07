import { NextResponse } from "next/server"
import { listProjects, saveProject } from "@/lib/projects"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET() {
  try {
    const projects = await listProjects()
    return NextResponse.json({ projects })
  } catch (err) {
    return NextResponse.json(
      { error: `Could not list projects: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    )
  }
}

export async function POST(req: Request) {
  try {
    const form = await req.formData()
    const id = String(form.get("id") ?? "")
    const projectRaw = form.get("project")
    if (!id || typeof projectRaw !== "string") {
      return NextResponse.json({ error: "Missing id or project document" }, { status: 400 })
    }
    let project: unknown
    let meta: unknown = null
    try {
      project = JSON.parse(projectRaw)
      const metaRaw = form.get("meta")
      if (typeof metaRaw === "string") meta = JSON.parse(metaRaw)
    } catch {
      return NextResponse.json({ error: "Invalid project JSON" }, { status: 400 })
    }
    const fileOrNull = (key: string): File | null => {
      const v = form.get(key)
      return v instanceof File && v.size > 0 ? v : null
    }
    const takes = form
      .getAll("takes")
      .filter((v): v is File => v instanceof File && v.size > 0 && !!v.name)
    const summary = await saveProject({
      id,
      project,
      meta,
      video: fileOrNull("video"),
      original: fileOrNull("original"),
      vocals: fileOrNull("vocals"),
      accomp: fileOrNull("accomp"),
      takes,
    })
    return NextResponse.json({ project: summary })
  } catch (err) {
    return NextResponse.json(
      { error: `Project save failed: ${err instanceof Error ? err.message : String(err)}` },
      { status: 500 },
    )
  }
}
