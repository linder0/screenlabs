import { cn } from './cn'

/**
 * Centered modal over a dimmed backdrop. Passing `onClose` makes a backdrop
 * click dismiss it; the card itself never propagates clicks.
 */
export function Modal({
  children,
  onClose,
  className,
  role = 'dialog'
}: {
  children: React.ReactNode
  onClose?: () => void
  className?: string
  role?: React.AriaRole
}): React.JSX.Element {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/60"
      onClick={onClose}
    >
      <div
        role={role}
        aria-modal="true"
        className={cn(
          'flex min-w-[340px] flex-col items-center gap-3.5 rounded-2xl border border-border bg-panel px-9 py-7 text-center',
          className
        )}
        onClick={(e) => e.stopPropagation()}
      >
        {children}
      </div>
    </div>
  )
}
