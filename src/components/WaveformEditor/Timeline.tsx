"use client"

import { Fragment, useMemo } from "react"
import { formatTime } from "@/utils/formatTime"

export default function Timeline({ pxPerSec, duration }: { pxPerSec: number; duration: number }) {
  const ticks = useMemo(() => {
    const arr: { t: number; major: boolean }[] = []
    if (pxPerSec <= 0 || duration <= 0) return arr

    const minorStep = duration > 2400 ? 2 : duration > 1200 ? 1 : 0.5
    for (let ms = 0; ms <= duration * 1000; ms += minorStep * 1000) {
      const t = ms / 1000
      arr.push({ t, major: Math.abs(ms % 2000) < 1 })
    }
    return arr
  }, [pxPerSec, duration])

  return (
    <div className="relative h-6 border-b border-[var(--border)] bg-[var(--bg-surface)] overflow-hidden">
      {ticks.map(({ t, major }) => (
        <Fragment key={t}>
          <div
            className="absolute bottom-0 w-px"
            style={{
              left: t * pxPerSec,
              height: major ? 8 : 5,
              background: major ? "var(--text-secondary)" : "var(--border)",
            }}
          />
          {major && (
            <div
              className="absolute top-[3px] text-[11px] leading-none text-[var(--text-secondary)] whitespace-nowrap tabular-nums"
              style={{ left: t * pxPerSec + 3 }}
            >
              {formatTime(t)}
            </div>
          )}
        </Fragment>
      ))}
    </div>
  )
}
