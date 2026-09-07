"use client"

import { useStore } from "@/store/useStore"

export function PrerollOverlay() {
  const prerollActive = useStore((s) => s.prerollActive)
  const countdown = useStore((s) => s.countdown)
  const recording = useStore((s) => s.recording)
  const recordingClipId = useStore((s) => s.recordingClipId)
  const clips = useStore((s) => s.project.clips)
  const prerollSeconds = useStore((s) => s.prerollSeconds)
  const stopRecording = useStore((s) => s.stopRecording)
  const cancelPreroll = useStore((s) => s.cancelPreroll)

  if (!prerollActive && !recording) return null

  const targetClip = clips.find((c) => c.id === (prerollActive ? useStore.getState().prerollClipId : recordingClipId))

  return (
    <div
      className="absolute inset-0 z-30 pointer-events-none flex items-center justify-center"
      aria-live="assertive"
      role="status"
    >
      {prerollActive && countdown !== null ? (
        <div
          key={countdown}
          className="flex flex-col items-center gap-3"
          style={{ animation: "preroll-pop 240ms ease-out" }}
        >
          <div
            className="flex items-center justify-center rounded-full"
            style={{
              width: 132,
              height: 132,
              background: "rgba(15,15,16,0.78)",
              border: "1px solid var(--border)",
              boxShadow: "0 0 0 4px rgba(90,90,255,0.18)",
            }}
          >
            <span
              className="font-medium tabular-nums"
              style={{ fontSize: 64, lineHeight: 1, color: "var(--text-primary)" }}
            >
              {countdown === 0 ? "GO" : countdown}
            </span>
          </div>
          <span className="text-[12px] text-[var(--text-secondary)] uppercase tracking-[0.12em]">
            Get ready — recording starts at {targetClip ? targetClip.label : "clip"}
          </span>
          {}
          {targetClip?.script ? (
            <div
              className="max-w-[520px] mx-4 rounded-lg px-4 py-2.5"
              style={{ background: "rgba(0,0,0,0.66)", border: "1px solid rgba(255,255,255,0.12)" }}
            >
              <p className="max-h-[26vh] overflow-y-auto scroll-thin text-center text-[16px] leading-[1.4] text-[var(--text-primary)] whitespace-pre-wrap">
                {targetClip.script}
              </p>
            </div>
          ) : null}
          <span className="text-[11px] text-[var(--text-disabled)]">
            {prerollSeconds}s pre-roll · Esc to cancel
          </span>
        </div>
      ) : recording ? (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 flex items-center gap-2 px-3 py-1.5 rounded-full bg-[rgba(15,15,16,0.78)] border border-[var(--border)]">
          <span
            className="w-2.5 h-2.5 rounded-full"
            style={{ background: "var(--destructive)", animation: "record-pulse 1.2s ease-in-out infinite" }}
            aria-hidden
          />
          <span className="text-[12px] text-[var(--text-primary)]">
            {targetClip ? `Recording ${targetClip.label}` : "Recording"} — press R to stop
          </span>
          <button
            type="button"
            className="pointer-events-auto ml-1 px-2 py-0.5 rounded text-[11px] bg-[var(--bg-elevated)] border border-[var(--border)] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => stopRecording()}
            title="Stop recording (R)"
          >
            Stop
          </button>
        </div>
      ) : null}

      {prerollActive && (
        <button
          type="button"
          className="absolute bottom-4 right-4 pointer-events-auto px-3 py-1.5 rounded-md bg-[rgba(15,15,16,0.78)] border border-[var(--border)] text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          onClick={() => cancelPreroll()}
          title="Cancel the pre-roll (Esc)"
        >
          Cancel
        </button>
      )}
    </div>
  )
}

export default PrerollOverlay
