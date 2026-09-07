"use client"

import { useEffect, useState } from "react"
import { useStore } from "@/store/useStore"
import { fetchSeparationCapabilities } from "@/utils/hostSeparation"
import {
  engineForQuality,
  QUALITY_ARCH,
  QUALITY_TIME_HINTS,
} from "@/lib/separation/types"
import type {
  Capabilities,
  SeparationDevice,
  SeparationQuality,
} from "@/lib/separation/types"

interface LevelOption {
  value: SeparationQuality
  title: string
  time: string
  arch: string
  lines: string[]

  footnote?: string
}

const LEVEL_OPTIONS: LevelOption[] = [
  {
    value: "fast",
    title: "Fast",
    time: QUALITY_TIME_HINTS.fast,
    arch: QUALITY_ARCH.fast,
    lines: ["Mid/side channel filter — pure machine processing.", "A quick draft; some of the original voice stays audible."],
  },
  {
    value: "balanced",
    title: "Balanced",
    time: QUALITY_TIME_HINTS.balanced,
    arch: QUALITY_ARCH.balanced,
    lines: ["STFT soft-mask with two passes — machine processing.", "Much cleaner vocal removal, still no neural network."],
  },
  {
    value: "high",
    title: "High",
    time: QUALITY_TIME_HINTS.high,
    arch: QUALITY_ARCH.high,
    lines: ["Demucs htdemucs — a single neural network.", "Dramatically cleaner vocal isolation than any DSP method."],
  },
  {
    value: "maximum",
    title: "Maximum",
    time: QUALITY_TIME_HINTS.maximum,
    arch: QUALITY_ARCH.maximum,
    lines: [
      "Two networks in sequence — Kim Mel-Band Roformer separates,",
      "then BS-Roformer ViperX-1297 removes the leftover vocals.",
    ],
    footnote: "First run downloads ~1.6 GB of model weights.",
  },
]

function archBadgeStyle(arch: string): { background: string; color: string } {
  if (arch === "2× NEURAL") {
    return {
      background: "color-mix(in srgb, var(--ok) 16%, transparent)",
      color: "var(--ok)",
    }
  }
  if (arch === "NEURAL") {
    return {
      background: "color-mix(in srgb, var(--accent) 16%, transparent)",
      color: "var(--accent)",
    }
  }
  return {
    background: "color-mix(in srgb, var(--text-secondary) 14%, transparent)",
    color: "var(--text-secondary)",
  }
}

function QualityForm({
  file,
  lastSelection,
}: {
  file: File
  lastSelection: { quality: SeparationQuality; device: SeparationDevice | null }
}) {
  const confirmImport = useStore((s) => s.confirmImport)
  const cancelImport = useStore((s) => s.cancelImport)
  const [caps, setCaps] = useState<Capabilities | null | undefined>(undefined)
  const [quality, setQuality] = useState<SeparationQuality>(lastSelection.quality)
  const [device, setDevice] = useState<SeparationDevice>(lastSelection.device ?? "cpu")

  useEffect(() => {
    let alive = true
    void fetchSeparationCapabilities().then((c) => {
      if (!alive) return
      setCaps(c)
      if (c) {

        const lastOk = c.levels.find((l) => l.id === lastSelection.quality)?.available
        if (!lastOk) setQuality(c.recommended)
        if (!lastSelection.device) setDevice(c.cuda ? "gpu" : "cpu")
      }
    })
    return () => {
      alive = false
    }
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.stopPropagation()
        cancelImport()
      }
    }
    window.addEventListener("keydown", onKey, true)
    return () => window.removeEventListener("keydown", onKey, true)
  }, [cancelImport])

  const levelAvailability = (id: SeparationQuality): { available: boolean; note?: string } => {
    if (!caps) return { available: true }
    const level = caps.levels.find((l) => l.id === id)
    return { available: level?.available ?? true, note: level?.note }
  }

  const hostUnreachable = caps === null
  const engine = engineForQuality(quality)
  const neural = engine === "demucs" || engine === "ensemble"
  const cudaAvailable = caps?.cuda === true
  const gpuUsable = neural && cudaAvailable

  const cudaDetail = caps?.cudaDetail
  const gpuNoteShort =
    cudaDetail?.reason === "cpu-build"
      ? "CPU-only torch"
      : cudaDetail?.reason === "driver-lib"
        ? "driver not visible"
        : cudaDetail?.reason === "driver-old"
          ? "driver too old"
          : cudaDetail?.reason === "no-torch"
            ? "torch missing"
            : "CUDA not usable"

  const separator = (label: string) => (
    <p className="mt-4 text-[11px] uppercase tracking-[0.08em] text-[var(--text-secondary)]">{label}</p>
  )

  return (
    <div
      className="fade-in fixed inset-0 z-[78] bg-[rgba(0,0,0,0.55)]"
      onClick={() => cancelImport()}
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Separation quality"
        className="modal-in absolute left-1/2 top-1/2 w-[480px] max-w-[calc(100vw-32px)] max-h-[calc(100vh-48px)] overflow-y-auto -translate-x-1/2 -translate-y-1/2 rounded-lg border border-[var(--border)] bg-[var(--bg-surface)] p-5"
        onClick={(e) => e.stopPropagation()}
      >
        <h2 className="text-[15px] font-medium text-[var(--text-primary)]">Separation Quality</h2>
        <p className="mt-1 text-[13px] text-[var(--text-secondary)] truncate" title={file.name}>
          How thoroughly should the voice be removed from “{file.name}”?
        </p>

        <p className="mt-2 text-[11px] leading-[1.4] text-[var(--text-secondary)]">
          {caps === undefined ? (
            <span className="flex items-center gap-2">
              <span className="spinner" style={{ width: 12, height: 12 }} />
              Checking the host’s separation engines…
            </span>
          ) : hostUnreachable ? (
            <span style={{ color: "var(--warn)" }}>
              Host unreachable — separation will fail. Check that the dev server is running.
            </span>
          ) : (
            <>
              <span style={{ color: caps.cuda ? "var(--ok)" : "var(--text-secondary)" }}>
                {caps.cuda
                  ? `GPU ready: ${caps.gpuName ?? "CUDA device"} — neural tiers run on CUDA.`
                  : caps.gpu
                    ? `GPU detected${caps.gpuName ? ` (${caps.gpuName})` : ""} — ${cudaDetail?.short ?? "CUDA not usable"}; neural tiers run on the CPU.`
                    : "No CUDA GPU detected — neural tiers run on the CPU."}
              </span>{" "}
              All separation runs on the host — the tab only uploads and displays.
            </>
          )}
        </p>

        {}
        {caps && caps.gpu && !caps.cuda && cudaDetail?.fix ? (
          <p
            className="mt-1.5 rounded border p-2 text-[11px] leading-[1.45]"
            style={{
              borderColor: "color-mix(in srgb, var(--warn) 35%, transparent)",
              background: "color-mix(in srgb, var(--warn) 8%, var(--bg-elevated))",
              color: "var(--warn)",
            }}
          >
            <span className="font-medium">Fix for GPU acceleration:</span> {cudaDetail.fix}
            {cudaDetail.torchVersion ? (
              <span className="text-[var(--text-disabled)]">
                {" "}(installed: torch {cudaDetail.torchVersion}
                {cudaDetail.driverVersion ? `, driver ${cudaDetail.driverVersion}` : ""})
              </span>
            ) : null}
          </p>
        ) : null}

        {separator("Quality")}
        <div role="radiogroup" aria-label="Separation quality" className="mt-2 flex flex-col gap-2">
          {LEVEL_OPTIONS.map((opt) => {
            const selected = quality === opt.value
            const { available, note } = levelAvailability(opt.value)
            const recommended = caps?.recommended === opt.value && available && !hostUnreachable
            return (
              <button
                key={opt.value}
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={() => {
                  if (!available) return
                  setQuality(opt.value)
                }}
                className="text-left rounded-md border p-3 transition-colors duration-100"
                style={{
                  borderColor: selected ? "var(--accent)" : "var(--border)",
                  background: selected
                    ? "color-mix(in srgb, var(--accent) 10%, var(--bg-elevated))"
                    : "var(--bg-elevated)",
                  opacity: available ? 1 : 0.55,
                  cursor: available ? "pointer" : "not-allowed",
                }}
                title={available ? undefined : (note ?? "Unavailable on this host")}
              >
                <div className="flex items-center gap-2">
                  <span
                    className="w-3.5 h-3.5 rounded-full border flex items-center justify-center shrink-0"
                    style={{ borderColor: selected ? "var(--accent)" : "var(--border)" }}
                    aria-hidden
                  >
                    {selected && (
                      <span className="w-1.5 h-1.5 rounded-full" style={{ background: "var(--accent)" }} />
                    )}
                  </span>
                  <span className="text-[15px] text-[var(--text-primary)]">{opt.title}</span>
                  <span
                    className="h-4 px-1.5 rounded text-[10px] leading-4 font-medium shrink-0"
                    style={archBadgeStyle(opt.arch)}
                  >
                    {opt.arch}
                  </span>
                  {recommended && (
                    <span
                      className="h-4 px-1.5 rounded text-[10px] leading-4 font-medium"
                      style={{ background: "color-mix(in srgb, var(--ok) 16%, transparent)", color: "var(--ok)" }}
                    >
                      recommended
                    </span>
                  )}
                  <span className="flex-1" />
                  <span className="text-[11px] tabular-nums text-[var(--text-secondary)]">{opt.time}</span>
                </div>
                {opt.lines.map((line) => (
                  <p key={line} className="mt-1 pl-5.5 text-[12px] leading-[1.35] text-[var(--text-secondary)]">
                    {line}
                  </p>
                ))}
                {opt.footnote && (
                  <p className="mt-1 pl-5.5 text-[11px] leading-[1.35] text-[var(--text-disabled)]">{opt.footnote}</p>
                )}
                {!available && note && (
                  <p className="mt-1 pl-5.5 text-[11px] leading-[1.35]" style={{ color: "var(--warn)" }}>
                    {note}
                  </p>
                )}
              </button>
            )
          })}
        </div>

        {separator("Device")}
        <div role="radiogroup" aria-label="Processing device" className="mt-2 flex gap-2">
          {(["cpu", "gpu"] as const).map((dev) => {
            const selected = device === dev

            const usable = dev === "cpu" || neural
            const note =
              dev === "gpu" && !neural
                ? "DSP tiers are CPU-only"
                : dev === "gpu" && !cudaAvailable && caps !== undefined && !hostUnreachable
                  ? caps.gpu
                    ? gpuNoteShort
                    : "No NVIDIA GPU detected"
                  : undefined
            const noteTitle =
              dev === "gpu" && !cudaAvailable && caps?.gpu && cudaDetail?.fix ? cudaDetail.fix : note
            const isGpuUnusable = dev === "gpu" && !gpuUsable
            return (
              <button
                key={dev}
                type="button"
                role="radio"
                aria-checked={selected}
                disabled={!usable}
                onClick={() => setDevice(dev)}
                className="flex-1 h-9 rounded-md border text-[13px] transition-colors duration-100"
                style={{
                  borderColor: selected && !isGpuUnusable ? "var(--accent)" : selected && isGpuUnusable ? "var(--warn)" : "var(--border)",
                  background: selected && !isGpuUnusable
                    ? "color-mix(in srgb, var(--accent) 12%, var(--bg-elevated))"
                    : selected && isGpuUnusable
                      ? "color-mix(in srgb, var(--warn) 10%, var(--bg-elevated))"
                      : "var(--bg-elevated)",
                  color: usable ? "var(--text-primary)" : "var(--text-disabled)",
                  cursor: usable ? "pointer" : "not-allowed",
                }}
                title={noteTitle}
              >
                {dev === "cpu" ? "CPU" : "GPU (CUDA)"}
                {note ? <span className="ml-1.5 text-[10px] text-[var(--text-disabled)]">· {note}</span> : null}
              </button>
            )
          })}
        </div>
        {device === "gpu" && !gpuUsable && (
          <p className="mt-1.5 text-[11px]" style={{ color: "var(--warn)" }}>
            GPU selected but not usable{caps ? " on this host" : ""} — the job will fail with an error and will NOT automatically switch to CPU.
            {cudaDetail?.fix ? " See the fix above to enable it." : ""}
          </p>
        )}

        <p className="mt-3 text-[11px] text-[var(--text-disabled)]">
          Processing time depends on the host’s CPU/GPU and the video length. The choice is remembered for next
          time — you will be asked again on every import.
        </p>

        <div className="mt-4 flex justify-end gap-2">
          <button
            type="button"
            className="h-8 px-4 rounded-md bg-[var(--bg-elevated)] border border-[var(--border)] text-[13px] text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            onClick={() => cancelImport()}
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={caps === undefined || hostUnreachable}
            className={
              caps === undefined || hostUnreachable
                ? "h-8 px-4 rounded-md text-[13px] text-white opacity-50 cursor-not-allowed flex items-center gap-2"
                : "h-8 px-4 rounded-md text-[13px] text-white hover:opacity-90 flex items-center gap-2"
            }
            style={{ background: "var(--accent)" }}
            onClick={() =>
              confirmImport({
                engine,
                quality,
                device,
              })
            }
            title={
              caps === undefined
                ? "Waiting for host capabilities…"
                : hostUnreachable
                  ? "Host unreachable"
                  : "Start the host-side import + separation pipeline"
            }
          >
            {caps === undefined && <span className="spinner" style={{ width: 12, height: 12, borderWidth: 2, borderColor: "white", borderTopColor: "transparent" }} />}
            Separate
          </button>
        </div>
      </div>
    </div>
  )
}

export function SeparationQualityModal() {
  const file = useStore((s) => s.pendingImportFile)
  const importing = useStore((s) => s.importing)
  const lastQuality = useStore((s) => s.separationQuality)
  const lastDevice = useStore((s) => s.separationDevice)

  if (!file || importing) return null

  return (
    <QualityForm
      key={`${file.name}:${file.lastModified}:${file.size}`}
      file={file}
      lastSelection={{ quality: lastQuality, device: lastDevice }}
    />
  )
}

export default SeparationQualityModal
