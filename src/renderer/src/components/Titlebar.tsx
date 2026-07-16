/**
 * Generic draggable window title bar. Reserves space for the macOS traffic
 * lights and lets the whole strip move the window; interactive children opt out
 * of dragging via the `.no-drag` class (buttons do this automatically in CSS).
 * Screen-specific chrome is composed on top of this via `children`.
 */
export default function Titlebar({
  title,
  children
}: {
  title?: string
  children?: React.ReactNode
}): React.JSX.Element {
  return (
    <div className="relative flex h-[60px] flex-shrink-0 items-center gap-2 border-b border-border pr-5 pl-[92px] drag [&_button]:[-webkit-app-region:no-drag]">
      {title && (
        <span className="pointer-events-none absolute inset-x-0 text-center text-[13px] font-medium text-fg-dim">
          {title}
        </span>
      )}
      {children}
    </div>
  )
}
