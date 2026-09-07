"use client"

import { useStore } from "@/store/useStore"
import { formatTime } from "@/utils/formatTime"

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—"
  const units = ["B", "KB", "MB", "GB"]
  let v = bytes
  let u = 0
  while (v >= 1024 && u < units.length - 1) {
    v /= 1024
    u += 1
  }
  return `${v >= 10 || u === 0 ? Math.round(v) : v.toFixed(1)} ${units[u]}`
}

function relativeTime(iso: string): string {
  const t = Date.parse(iso)
  if (!Number.isFinite(t)) return ""
  const diff = Date.now() - t
  const min = Math.round(diff / 60000)
  if (min < 1) return "just now"
  if (min < 60) return `${min} min ago`
  const hours = Math.round(min / 60)
  if (hours < 24) return `${hours} h ago`
  const days = Math.round(hours / 24)
  if (days < 30) return `${days} d ago`
  return new Date(t).toLocaleDateString()
}

export function ProjectBrowser() {
  const open = useStore((s) => s.projectsBrowserOpen)
  const close = useStore((s) => s.closeProjectsBrowser)
  const refresh = useStore((s) => s.refreshProjectsList)
  const projects = useStore((s) => s.projectsList)
  const loading = useStore((s) => s.projectsLoading)
  const error = useStore((s) => s.projectsError)
  const openProject = useStore((s) => s.loadProjectFromHost)
  const deleteProject = useStore((s) => s.deleteHostProjectById)
  const loadingProjectId = useStore((s) => s.loadingProjectId)
  const deletingProjectId = useStore((s) => s.deletingProjectId)
  const activeProjectId = useStore((s) => s.activeProjectId)
  const dirty = useStore((s) => s.dirty)

  if (!open) return null

  const busy = loadingProjectId !== null || deletingProjectId !== null

  return (
    <div
      className="fade-in fixed inset-0 z-50 bg-[rgba(0,0,0,0.55)]"
      onClick={() => {
        if (!busy) close()
      }}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Saved projects"
        className="modal-in fixed left-1/2 top-1/2 w-[600px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-surface)] p-[24px] max-h-[80vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-baseline justify-between mb-[14px]">
          <h2 className="text-[17px] font-semibold text-[var(--text-primary)]">Projects</h2>
          <button
            type="button"
            onClick={() => void refresh()}
            disabled={loading}
            className="h-7 px-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
            title="Rescan the projects directory"
          >
            ⟳ Refresh
          </button>
        </div>
        <p className="mb-[14px] text-[12px] leading-[1.4] text-[var(--text-secondary)]">
          Saved on this machine in <span className="kbd scale-90">ezdub-projects/</span> — video,
          separated stems and every take come back exactly as they were left.
        </p>

        {dirty && (
          <p
            className="mb-[12px] px-3 py-2 rounded-md text-[12px] text-[var(--text-primary)]"
            style={{ background: "var(--bg-elevated)", border: "1px solid var(--warn)" }}
          >
            Current project has unsaved changes — opening another one saves them first.
          </p>
        )}

        {error && (
          <p className="mb-[12px] px-3 py-2 rounded-md text-[12px]" style={{ background: "var(--bg-elevated)", border: "1px solid var(--destructive)", color: "var(--destructive)" }}>
            Projects directory unavailable: {error}
          </p>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto scroll-thin -mr-2 pr-2">
          {loading && (!projects || projects.length === 0) ? (
            <div className="flex flex-col gap-2 py-6">
              {[0, 1, 2].map((i) => (
                <div key={i} className="h-[58px] rounded-md animate-pulse" style={{ background: "var(--bg-elevated)" }} />
              ))}
            </div>
          ) : !projects || projects.length === 0 ? (
            <div className="py-8 text-center">
              <p className="text-[13px] text-[var(--text-secondary)]">No saved projects yet.</p>
              <p className="mt-1 text-[11px] text-[var(--text-disabled)]">
                Import a video — it is saved here automatically.
              </p>
            </div>
          ) : (
            <ul className="flex flex-col gap-2">
              {projects.map((p) => {
                const isActive = p.id === activeProjectId
                const isLoading = loadingProjectId === p.id
                const isDeleting = deletingProjectId === p.id
                return (
                  <li
                    key={p.id}
                    className="group rounded-md px-3 py-2.5"
                    style={{
                      background: "var(--bg-elevated)",
                      border: `1px solid ${isActive ? "var(--accent)" : "var(--border)"}`,
                    }}
                  >
                    <div className="flex items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2">
                          <p className="truncate text-[14px] text-[var(--text-primary)]" title={p.name}>
                            {p.name}
                          </p>
                          {isActive && (
                            <span
                              className="shrink-0 rounded-full px-2 py-[1px] text-[10px] font-medium"
                              style={{ background: "var(--accent)", color: "white" }}
                            >
                              current
                            </span>
                          )}
                        </div>
                        <p className="mt-[3px] truncate text-[11px] text-[var(--text-secondary)]">
                          {relativeTime(p.updatedAt)}
                          {p.duration ? ` · ${formatTime(p.duration)}` : ""}
                          {` · ${p.clipCount} clip${p.clipCount === 1 ? "" : "s"}`}
                          {p.takeCount > 0 ? ` · ${p.takeCount} take${p.takeCount === 1 ? "" : "s"}` : ""}
                          {p.sizeBytes > 0 ? ` · ${formatBytes(p.sizeBytes)}` : ""}
                          {p.separation ? ` · ${p.separation.engine} · ${p.separation.quality}` : ""}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-2">
                        {isDeleting ? (
                          <>
                            <button
                              type="button"
                              onClick={() => void deleteProject(p.id)}
                              className="h-7 px-2.5 rounded-md text-[12px] font-medium text-white"
                              style={{ background: "var(--destructive)" }}
                            >
                              Delete for real
                            </button>
                            <button
                              type="button"
                              onClick={() => useStore.setState({ deletingProjectId: null })}
                              className="h-7 px-2.5 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                            >
                              Keep
                            </button>
                          </>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                useStore.setState({ deletingProjectId: p.id })
                              }}
                              disabled={busy}
                              className="h-7 px-2 rounded-md border border-[var(--border)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--destructive)] disabled:opacity-50"
                              style={{ background: "transparent" }}
                              title="Delete this project from disk"
                            >
                              ✕
                            </button>
                            <button
                              type="button"
                              onClick={() => void openProject(p.id)}
                              disabled={busy || isLoading}
                              className="h-7 px-3 rounded-md text-[12px] font-medium text-white hover:opacity-90 disabled:opacity-60 flex items-center gap-2"
                              style={{ background: "var(--accent)" }}
                            >
                              {isLoading ? (
                                <>
                                  <span className="spinner" /> Opening…
                                </>
                              ) : (
                                "Open"
                              )}
                            </button>
                          </>
                        )}
                      </div>
                    </div>
                  </li>
                )
              })}
            </ul>
          )}
        </div>

        <div className="mt-[16px] flex justify-end">
          <button
            type="button"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => {
              if (!busy) close()
            }}
            disabled={busy}
          >
            Close
          </button>
        </div>
      </div>
    </div>
  )
}

export default ProjectBrowser
