import { cn } from '@/ui'

/**
 * Popover menu for the recorder island. It renders as an absolute overlay
 * anchored to the top of the island (bottom-full) so opening it never changes
 * the island's layout or resizes the window — it simply layers over the empty
 * canvas above. The parent must be `position: relative`.
 */
export function WidgetMenu({
  left,
  containerWidth,
  width = 280,
  onClose,
  children
}: {
  /** Desired left offset of the panel, relative to the island's left edge. */
  left: number
  /** Width of the anchoring container (the island bar), for right-edge clamping. */
  containerWidth: number
  width?: number
  onClose: () => void
  children: React.ReactNode
}): React.JSX.Element {
  const clampedLeft = Math.max(0, Math.min(left, Math.max(0, containerWidth - width)))

  return (
    <>
      {/* Click-away catcher. Tagged data-widget-ui so the window stays mouse-
          interactive while the menu is open (clicking off it closes it). */}
      <div data-widget-ui className="no-drag fixed inset-0 z-10" onClick={onClose} />
      <div className="absolute right-0 bottom-full left-0 z-20 mb-1.5">
        <div
          className="animate-widget-pop flex origin-bottom flex-col rounded-[14px] border border-white/[0.09] bg-glass-strong p-1 shadow-glass"
          style={{ marginLeft: clampedLeft, width }}
        >
          {children}
        </div>
      </div>
    </>
  )
}

export function WidgetMenuItem({
  checked = false,
  disabled = false,
  hint,
  onSelect,
  children
}: {
  checked?: boolean
  disabled?: boolean
  /** Trailing dim text (shortcut or submenu arrow). */
  hint?: string
  onSelect?: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'flex cursor-pointer items-center gap-1.5 rounded-[8px] border-none bg-transparent px-2 py-[6px] text-left text-[12.5px] text-fg',
        disabled ? 'cursor-default opacity-40' : 'hover:bg-white/[0.08]'
      )}
      onClick={disabled ? undefined : onSelect}
      disabled={disabled}
    >
      <span className="w-4 flex-shrink-0 text-center text-[11px]">{checked ? '✓' : ''}</span>
      <span className="min-w-0 flex-1 truncate">{children}</span>
      {hint != null && <span className="flex-shrink-0 text-[11px] text-fg-dim">{hint}</span>}
    </button>
  )
}

export function WidgetMenuSeparator(): React.JSX.Element {
  return <div className="mx-2 my-1 h-px bg-white/[0.08]" />
}
