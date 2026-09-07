'use client'

import { useStore, type Toast } from "@/store/useStore"

function ToastItem({ toast, onDismiss }: { toast: Toast; onDismiss: (id: string) => void }) {
  const isError = toast.kind === "error"
  return (
    <div
      className={`toast-in toast-elevated pointer-events-auto flex items-start gap-2 rounded-[6px] border border-[var(--border)] border-l-[3px] bg-[var(--bg-elevated)] py-[10px] px-[12px] ${
        isError ? "border-l-[var(--destructive)]" : "border-l-[var(--accent)]"
      }`}
      role="status"
    >
      <span
        className="mt-[6px] w-1.5 h-1.5 rounded-full shrink-0"
        style={{ background: isError ? "var(--destructive)" : "var(--accent)" }}
        aria-hidden
      />
      <p className="flex-1 text-[13px] text-[var(--text-primary)]">{toast.message}</p>
      <button
        type="button"
        aria-label="Dismiss notification"
        title="Dismiss"
        className="text-[15px] leading-none text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        onClick={() => onDismiss(toast.id)}
      >
        ×
      </button>
    </div>
  )
}

export function Toasts() {
  const toasts = useStore((s) => s.toasts)
  const dismissToast = useStore((s) => s.dismissToast)

  return (
    <div className="pointer-events-none fixed bottom-4 right-4 z-[60] flex w-[300px] flex-col gap-2">
      {toasts.map((toast) => (
        <ToastItem key={toast.id} toast={toast} onDismiss={dismissToast} />
      ))}
    </div>
  )
}

export default Toasts
