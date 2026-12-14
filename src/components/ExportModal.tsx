'use client'

import { useEffect, useState } from "react"
import { useStore } from "@/store/useStore"
import { sanitizeProjectName } from "@/utils/scriptExport"
import { getExportCapabilities, type ExportCapabilities } from "@/utils/projectStore"
import { DEFAULT_MUSIC_GAIN, DEFAULT_VOICE_GAIN, MAX_MIX_GAIN } from "@/utils/ipc"

export function ExportModal() {
  const exportModalOpen = useStore((s) => s.exportModalOpen)
  const setExportModalOpen = useStore((s) => s.setExportModalOpen)
  const exporting = useStore((s) => s.exporting)
  const projectName = useStore((s) => s.project.name)
  const clips = useStore((s) => s.project.clips)
  const hasOriginal = useStore((s) => !!s.originalBuffer)
  const runExport = useStore((s) => s.runExport)
  const exportScript = useStore((s) => s.exportScript)
  const voiceGain = useStore((s) => s.voiceGain)
  const musicGain = useStore((s) => s.musicGain)
  const setVoiceGain = useStore((s) => s.setVoiceGain)
  const setMusicGain = useStore((s) => s.setMusicGain)
  const resetMixGains = useStore((s) => s.resetMixGains)

  const [filename, setFilename] = useState<string | null>(null)

  const [keepOriginalVocals, setKeepOriginalVocals] = useState(false)

  const [caps, setCaps] = useState<ExportCapabilities | null>(null)
  const [format, setFormat] = useState<"mp4" | "wav">("mp4")

  useEffect(() => {
    if (!exportModalOpen) return
    let alive = true
    getExportCapabilities()
      .then((c) => {
        if (!alive) return
        setCaps(c)
        setFormat(c.ffmpeg ? "mp4" : "wav")
      })
      .catch(() => {
        if (alive) setCaps({ ffmpeg: false, version: null })
      })
    return () => {
      alive = false
    }
  }, [exportModalOpen])

  if (!exportModalOpen) return null

  const defaultFilename =
    format === "mp4"
      ? `${sanitizeProjectName(projectName)}_dubbed.mp4`
      : `${sanitizeProjectName(projectName)}_dubbed.wav`

  const displayedFilename =
    filename === null
      ? null
      : format === "mp4"
        ? filename.replace(/\.wav$/i, ".mp4")
        : filename.replace(/\.mp4$/i, ".wav")
  const totalClips = clips.length
  const recordedClips = clips.filter((clip) => clip.status !== "empty").length
  const missingClips = totalClips - recordedClips
  const outputFormatLine = !caps
    ? null
    : format === "mp4"
      ? "Output: MP4 (H.264 copy + AAC 192k) — mixed by this machine’s FFmpeg"
      : "Output: WAV (16-bit PCM) — mixed in the browser"

  return (
    <div
      className="fade-in fixed inset-0 z-50 bg-[rgba(0,0,0,0.55)]"
      onClick={() => setExportModalOpen(false)}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Export video"
        className="modal-in fixed left-1/2 top-1/2 w-[400px] max-w-[calc(100vw-32px)] -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-surface)] p-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-[16px] text-[17px] font-semibold text-[var(--text-primary)]">
          Export Video
        </h2>

        <div className="flex flex-col gap-2">
          <p className="text-[13px] text-[var(--text-primary)]">
            Recorded takes: {recordedClips} / {totalClips} clips
          </p>
          {missingClips > 0 && (
            <p className="text-[13px] text-[var(--text-secondary)]">
              Missing takes: {missingClips} clips (will use {keepOriginalVocals ? "original vocals" : "silence"})
            </p>
          )}
          {!caps ? (
            <p className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
              <span className="spinner" style={{ width: 12, height: 12 }} />
              Checking export capabilities…
            </p>
          ) : (
            <p className="text-[13px] text-[var(--text-secondary)]">{outputFormatLine}</p>
          )}

          {caps && caps.ffmpeg && (
            <div className="mt-2 flex flex-col gap-1.5" role="radiogroup" aria-label="Output format">
              {(
                [
                  {
                    value: "mp4" as const,
                    title: "MP4 video",
                    desc: "Video stream copied untouched; karaoke + your takes mixed to AAC — ready to publish",
                  },
                  {
                    value: "wav" as const,
                    title: "WAV audio",
                    desc: "16-bit mixdown of the dub only — for checks and external NLEs",
                  },
                ]
              ).map((opt) => {
                const selected = format === opt.value
                return (
                  <button
                    key={opt.value}
                    type="button"
                    role="radio"
                    aria-checked={selected}
                    onClick={() => setFormat(opt.value)}
                    className="flex items-start gap-2.5 rounded-md px-2.5 py-2 text-left"
                    style={{
                      background: "var(--bg-elevated)",
                      border: `1px solid ${selected ? "var(--accent)" : "var(--border)"}`,
                    }}
                  >
                    <span
                      className="mt-[3px] flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-full"
                      style={{ border: `1.5px solid ${selected ? "var(--accent)" : "var(--text-disabled)"}` }}
                      aria-hidden
                    >
                      {selected && (
                        <span className="h-[5px] w-[5px] rounded-full" style={{ background: "var(--accent)" }} />
                      )}
                    </span>
                    <span className="flex flex-col">
                      <span className="text-[13px] text-[var(--text-primary)]">
                        {opt.title}
                        {opt.value === "mp4" && (
                          <span className="ml-2 text-[10px] text-[var(--text-secondary)]">recommended</span>
                        )}
                      </span>
                      <span className="text-[11px] leading-[1.35] text-[var(--text-secondary)]">{opt.desc}</span>
                    </span>
                  </button>
                )
              })}
            </div>
          )}
          {caps && !caps.ffmpeg && (
            <p className="text-[11px] text-[var(--text-disabled)]">
              FFmpeg was not found on this machine — install it for MP4 video export. The WAV mixdown
              always works.
            </p>
          )}

          <div className="mt-1 flex flex-col gap-2 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 py-2">
            <div className="flex items-center gap-2">
              <span className="text-[12px] text-[var(--text-secondary)]">Mix levels</span>
              <span className="flex-1" />
              {(voiceGain !== DEFAULT_VOICE_GAIN || musicGain !== DEFAULT_MUSIC_GAIN) && (
                <button
                  type="button"
                  className="text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                  title="Reset both levels to 100%"
                  onClick={resetMixGains}
                >
                  Reset
                </button>
              )}
            </div>
            {(
              [
                {
                  label: "Recorded voice",
                  value: voiceGain,
                  set: setVoiceGain,
                  hint: "Your takes in the mix",
                },
                {
                  label: "Music & background",
                  value: musicGain,
                  set: setMusicGain,
                  hint: "Separated accompaniment in the mix",
                },
              ]
            ).map((row) => (
              <label key={row.label} className="flex items-center gap-2 select-none" title={row.hint}>
                <span className="w-[130px] shrink-0 text-[12px] text-[var(--text-primary)]">{row.label}</span>
                <input
                  type="range"
                  min={0}
                  max={MAX_MIX_GAIN}
                  step={0.05}
                  value={row.value}
                  onChange={(e) => row.set(Number(e.target.value))}
                  className="flex-1 accent-[var(--accent)]"
                  aria-label={`${row.label} level`}
                />
                <span className="w-[48px] shrink-0 text-right text-[12px] tabular-nums text-[var(--text-secondary)]">
                  {Math.round(row.value * 100)}%
                </span>
              </label>
            ))}
            <p className="text-[11px] text-[var(--text-disabled)]">
              Applies to monitoring too — what you hear is what gets exported.
            </p>
          </div>

          {missingClips > 0 && hasOriginal && (
            <label className="mt-1 flex cursor-pointer items-center gap-2 select-none">
              <input
                type="checkbox"
                checked={keepOriginalVocals}
                onChange={(e) => setKeepOriginalVocals(e.target.checked)}
                className="h-[14px] w-[14px] shrink-0 rounded-[3px] border accent-[var(--accent)]"
                aria-label="Keep original vocals on un-recorded clips"
              />
              <span className="text-[12px] leading-[1.35] text-[var(--text-secondary)]">
                Keep original vocals on the {missingClips} un-recorded clip
                {missingClips === 1 ? "" : "s"}
                <span className="text-[var(--text-disabled)]"> — partial-dub preview</span>
              </span>
            </label>
          )}
        </div>

        <div className="mt-[16px]">
          <label className="mb-1 block text-[12px] text-[var(--text-secondary)]">
            Output filename <span className="text-[var(--text-disabled)]">(saved to Downloads)</span>
          </label>
          <div className="flex gap-2">
            <input
              type="text"
              spellCheck={false}
              className="h-8 flex-1 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[13px] focus:outline-none focus:border-[var(--accent)]"
              value={displayedFilename ?? defaultFilename}
              onChange={(e) => setFilename(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Escape") e.currentTarget.blur()
              }}
              placeholder={defaultFilename}
            />
            {displayedFilename !== null && (
              <button
                type="button"
                className="h-8 px-3 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                onClick={() => setFilename(null)}
                title="Reset to default"
              >
                Reset
              </button>
            )}
          </div>
        </div>

        {}
        <div className="mt-[16px] pt-[12px] border-t border-[var(--border)]">
          <p className="mb-2 text-[12px] text-[var(--text-secondary)]">
            Also export (text, instant):
          </p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={totalClips === 0 || exporting}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              title="Subtitles file with character, label and delivery note per clip"
              onClick={() => exportScript("srt")}
            >
              ⬇ SRT script
            </button>
            <button
              type="button"
              disabled={totalClips === 0 || exporting}
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-3 text-[12px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)] disabled:opacity-60"
              title="Spreadsheet report: times, character, status, take params, note"
              onClick={() => exportScript("csv")}
            >
              ⬇ CSV report
            </button>
          </div>
        </div>

        <div className="mt-[20px] flex justify-end gap-2">
          <button
            type="button"
            className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => setExportModalOpen(false)}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={exporting || !caps}
            title={!caps ? "Checking capabilities…" : exporting ? "Exporting…" : `Export as ${format.toUpperCase()}`}
            className="h-8 rounded-md bg-[var(--accent)] px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-dim)] disabled:opacity-60 disabled:cursor-not-allowed flex items-center gap-2"
            onClick={() =>
              void runExport(displayedFilename ?? defaultFilename, { keepOriginalVocals, format })
            }
          >
            {exporting ? (
              <>
                <span className="spinner" style={{ width: 12, height: 12, borderWidth: 2 }} />
                Exporting…
              </>
            ) : !caps ? (
              "Checking…"
            ) : format === "mp4" ? (
              "Export MP4"
            ) : (
              "Export WAV"
            )}
          </button>
        </div>
      </div>
    </div>
  )
}

export default ExportModal
