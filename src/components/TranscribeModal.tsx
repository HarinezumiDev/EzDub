"use client"

import { useMemo, useState } from "react"
import { useStore } from "@/store/useStore"
import { CHARACTER_COLORS } from "@/store/useStore"
import {
  DEFAULT_TRANSCRIBE_OPTIONS,
  TRANSCRIBE_LANGUAGES,
  TRANSCRIBE_MODELS,
  type TranscribeLanguage,
  type TranscribeModel,
} from "@/lib/transcribe/types"

function fmt(seconds: number): string {
  const s = Math.max(0, seconds)
  const m = Math.floor(s / 60)
  const whole = Math.floor(s % 60)
  const tenths = Math.floor((s * 10) % 10)
  return `${m}:${String(whole).padStart(2, "0")}.${tenths}`
}

export function TranscribeModal() {
  const open = useStore((s) => s.transcribeOpen)
  const setOpen = useStore((s) => s.setTranscribeOpen)
  const caps = useStore((s) => s.transcribeCaps)
  const busy = useStore((s) => s.transcribeBusy)
  const progress = useStore((s) => s.transcribeProgress)
  const stage = useStore((s) => s.transcribeStage)
  const result = useStore((s) => s.transcribeResult)
  const error = useStore((s) => s.transcribeError)
  const characters = useStore((s) => s.project.characters)
  const startTranscription = useStore((s) => s.startTranscription)
  const cancelTranscription = useStore((s) => s.cancelTranscription)
  const clearResult = useStore((s) => s.clearTranscribeResult)
  const applyTranscription = useStore((s) => s.applyTranscription)

  const [model, setModel] = useState<TranscribeModel>(DEFAULT_TRANSCRIBE_OPTIONS.model)
  const [language, setLanguage] = useState<TranscribeLanguage>(DEFAULT_TRANSCRIBE_OPTIONS.language)
  const [speakers, setSpeakers] = useState<number>(0)
  const [mode, setMode] = useState<"create" | "fill">("create")
  const [speakerNames, setSpeakerNames] = useState<Record<string, string>>({})
  const [speakerCharacter, setSpeakerCharacter] = useState<Record<string, string>>({})

  const resultSpeakers = useMemo(
    () => (result ? Array.from(new Set(result.segments.map((g) => g.speaker))).sort() : []),
    [result]
  )

  if (!open) return null

  const close = () => {
    if (busy) return
    setOpen(false)
  }

  const start = () => {
    clearResult()
    setSpeakerNames({})
    setSpeakerCharacter({})
    void startTranscription({
      model,
      language,
      speakers,
      device: caps?.gpu ? "gpu" : "cpu",
    })
  }

  const apply = () => {
    if (!result) return
    applyTranscription({ mode, speakerCharacter, speakerNames })
  }

  return (
    <div
      className="fade-in fixed inset-0 z-50 bg-[rgba(0,0,0,0.55)]"
      onClick={close}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Auto subtitles and speakers"
        className="modal-in fixed left-1/2 top-1/2 w-[520px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-64px)] overflow-y-auto scroll-thin -translate-x-1/2 -translate-y-1/2 rounded-[8px] border border-[var(--border)] bg-[var(--bg-surface)] p-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="mb-[4px] text-[17px] font-semibold text-[var(--text-primary)]">
          Auto Subtitles + Speakers
        </h2>
        <p className="mb-[16px] text-[12px] text-[var(--text-secondary)]">
          Local whisper + voiceprints on this machine — clips get the recognized text, one voice per character.
        </p>

        {!result && !busy && (
          <div className="flex flex-col gap-3">
            {caps === null && (
              <p className="text-[13px] text-[var(--text-secondary)]">Checking the local models…</p>
            )}
            {caps && !caps.available && (
              <p className="rounded-md border border-[var(--destructive)] px-3 py-2 text-[13px] text-[var(--text-primary)]">
                Transcription is unavailable: {caps.reason}
              </p>
            )}
            {caps?.available && (
              <>
                <div>
                  <p className="mb-1 text-[12px] text-[var(--text-secondary)]">Model (downloaded once, stored locally)</p>
                  <div className="flex flex-col gap-1.5">
                    {TRANSCRIBE_MODELS.map((m) => (
                      <label
                        key={m.id}
                        className={`flex items-start gap-2 rounded-md border px-3 py-2 cursor-pointer ${
                          model === m.id ? "border-[var(--accent)]" : "border-[var(--border)]"
                        }`}
                      >
                        <input
                          type="radio"
                          name="tr-model"
                          checked={model === m.id}
                          onChange={() => setModel(m.id)}
                          className="mt-1 accent-[var(--accent)]"
                        />
                        <span>
                          <span className="text-[13px] text-[var(--text-primary)]">
                            {m.label} <span className="text-[var(--text-secondary)]">{m.size}</span>
                          </span>
                          <br />
                          <span className="text-[12px] text-[var(--text-secondary)]">{m.note}</span>
                        </span>
                      </label>
                    ))}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <span className="text-[12px] text-[var(--text-secondary)]">Language:</span>
                  <select
                    className="h-7 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12px] text-[var(--text-primary)]"
                    value={language}
                    aria-label="Subtitle language"
                    onChange={(e) => setLanguage(e.target.value as TranscribeLanguage)}
                  >
                    {TRANSCRIBE_LANGUAGES.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.label}
                      </option>
                    ))}
                  </select>
                  <span className="text-[12px] text-[var(--text-secondary)]">Voices:</span>
                  <select
                    className="h-7 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-2 text-[12px] text-[var(--text-primary)]"
                    value={speakers}
                    aria-label="Number of voices"
                    onChange={(e) => setSpeakers(Number(e.target.value))}
                  >
                    <option value={0}>Auto (up to 6)</option>
                    {[1, 2, 3, 4, 5, 6].map((n) => (
                      <option key={n} value={n}>
                        {n} voice{n === 1 ? "" : "s"}
                      </option>
                    ))}
                  </select>
                </div>
                {caps.notes && (
                  <p className="text-[12px] text-[var(--text-secondary)]">{caps.notes}</p>
                )}
              </>
            )}
            {error && (
              <p className="rounded-md border border-[var(--destructive)] px-3 py-2 text-[13px] text-[var(--text-primary)]">
                {error}
              </p>
            )}
          </div>
        )}

        {busy && (
          <div className="flex flex-col gap-2 py-2">
            <div
              className="h-2 rounded-full bg-[var(--bg-elevated)] overflow-hidden"
              role="progressbar"
              aria-valuemin={0}
              aria-valuemax={100}
              aria-valuenow={Math.round((progress ?? 0) * 100)}
              aria-label="Transcription progress"
            >
              <div
                className="h-full rounded-full transition-[width] duration-300"
                style={{ width: `${Math.round((progress ?? 0) * 100)}%`, background: "var(--accent)" }}
              />
            </div>
            <p className="text-[13px] text-[var(--text-primary)]">
              {stage ?? "Working…"} ({Math.round((progress ?? 0) * 100)}%)
            </p>
            <p className="text-[12px] text-[var(--text-secondary)]">
              First run downloads the whisper weights (~{model === "medium" ? "1.5 GB" : "500 MB"}) — next runs start instantly.
            </p>
          </div>
        )}

        {result && !busy && (
          <div className="flex flex-col gap-3">
            <p className="text-[13px] text-[var(--text-primary)]">
              {result.segments.length} lines · {result.speakers} voice{result.speakers === 1 ? "" : "s"} ·{" "}
              {result.language} · {result.model}
            </p>
            <div
              className="flex rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] overflow-hidden w-fit"
              role="group"
              aria-label="Apply mode"
            >
              {(["create", "fill"] as const).map((m) => (
                <button
                  key={m}
                  className={
                    mode === m
                      ? "h-7 px-3 text-[12px] text-white bg-[var(--accent)]"
                      : "h-7 px-3 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-hover)] hover:text-[var(--text-primary)]"
                  }
                  aria-pressed={mode === m}
                  onClick={() => setMode(m)}
                  title={
                    m === "create"
                      ? "Create new clips with the text, one character per voice"
                      : "Write the text into existing clips that overlap (empty scripts only)"
                  }
                >
                  {m === "create" ? "Create clips" : "Fill existing"}
                </button>
              ))}
            </div>
            {mode === "create" && (
              <div className="flex flex-col gap-1.5">
                {resultSpeakers.map((sp, i) => (
                  <div key={sp} className="flex items-center gap-2">
                    <span
                      className="w-3 h-3 rounded-full shrink-0"
                      style={{ background: CHARACTER_COLORS[i % CHARACTER_COLORS.length] }}
                    />
                    <span className="text-[12px] text-[var(--text-secondary)] w-[86px] shrink-0 tabular-nums">
                      {sp}
                    </span>
                    <input
                      className="h-7 flex-1 min-w-0 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] px-2 text-[12px]"
                      placeholder={`Speaker ${i + 1}`}
                      value={speakerNames[sp] ?? ""}
                      maxLength={60}
                      aria-label={`Name for ${sp}`}
                      onChange={(e) => setSpeakerNames((p) => ({ ...p, [sp]: e.target.value }))}
                    />
                    <select
                      className="h-7 max-w-[150px] rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-1 text-[12px] text-[var(--text-primary)]"
                      value={speakerCharacter[sp] ?? "__new__"}
                      aria-label={`Character for ${sp}`}
                      onChange={(e) => setSpeakerCharacter((p) => ({ ...p, [sp]: e.target.value }))}
                    >
                      <option value="__new__">New character</option>
                      {characters.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            )}
            <div className="max-h-48 overflow-y-auto scroll-thin rounded-md border border-[var(--border)] bg-[var(--bg-base)]">
              {result.segments.map((seg, i) => (
                <div
                  key={i}
                  className="flex items-start gap-2 px-3 py-1.5 border-b border-[var(--border)] last:border-b-0"
                >
                  <span className="shrink-0 text-[11px] text-[var(--text-disabled)] tabular-nums pt-[2px]">
                    {fmt(seg.start)}
                  </span>
                  <span
                    className="shrink-0 text-[11px] tabular-nums pt-[2px]"
                    style={{
                      color:
                        CHARACTER_COLORS[
                          resultSpeakers.indexOf(seg.speaker) % CHARACTER_COLORS.length
                        ],
                    }}
                  >
                    {seg.speaker.replace("SPEAKER_", "S")}
                  </span>
                  <span className="text-[13px] text-[var(--text-primary)] leading-[1.35]">{seg.text}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        <div className="mt-[20px] flex justify-end gap-2">
          {busy ? (
            <button
              type="button"
              className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
              onClick={cancelTranscription}
            >
              Cancel
            </button>
          ) : result ? (
            <>
              <button
                type="button"
                className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={clearResult}
              >
                Run again
              </button>
              <button
                type="button"
                className="h-8 rounded-md bg-[var(--accent)] px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-dim)]"
                onClick={apply}
              >
                {mode === "create" ? `Create ${result.segments.length} clips` : "Fill scripts"}
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                className="h-8 rounded-md border border-[var(--border)] bg-[var(--bg-elevated)] px-4 text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
                onClick={close}
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={!caps?.available}
                className="h-8 rounded-md bg-[var(--accent)] px-4 text-[13px] font-medium text-white hover:bg-[var(--accent-dim)] disabled:opacity-60"
                onClick={start}
              >
                Transcribe
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}

export default TranscribeModal
