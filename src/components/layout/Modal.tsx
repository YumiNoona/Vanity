import { useLayoutEffect, useRef, type ReactNode } from "react"

export function Modal({ label, onClose, children }: {
  label: string
  onClose: () => void
  children: ReactNode
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    dialog.showModal()
    return () => dialog.close()
  }, [])
  return (
    <dialog
      ref={ref}
      aria-label={label}
      onCancel={onClose}
      onClick={event => { if (event.target === event.currentTarget) onClose() }}
      className="m-auto max-h-[90dvh] w-[92vw] max-w-lg rounded-3xl bg-transparent text-foreground backdrop:bg-black/80 backdrop:backdrop-blur-sm"
    >
      <div className="relative rounded-3xl border border-white/10 bg-background p-6 sm:p-8">
        {children}
      </div>
    </dialog>
  )
}
