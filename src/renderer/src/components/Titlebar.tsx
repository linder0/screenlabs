import { useEffect, useState } from 'react'

/**
 * Generic draggable window title bar. Reserves space for the macOS traffic
 * lights only while they are visible and lets the whole strip move the window;
 * interactive children opt out of dragging via the `.no-drag` class (buttons
 * do this automatically in CSS). Screen-specific chrome is composed on top of
 * this via `children`.
 */
export default function Titlebar({
  title,
  children
}: {
  title?: string
  children?: React.ReactNode
}): React.JSX.Element {
  const [isFullscreen, setIsFullscreen] = useState(false)

  useEffect(() => {
    let mounted = true
    void window.editorEvents.isFullscreen().then((value) => {
      if (mounted) setIsFullscreen(value)
    })
    const unsubscribe = window.editorEvents.onFullscreenChanged(setIsFullscreen)
    return () => {
      mounted = false
      unsubscribe()
    }
  }, [])

  return (
    <div
      className={`relative flex h-14 flex-shrink-0 items-center gap-editor-gap border-b border-border pr-editor-edge drag [&_button]:[-webkit-app-region:no-drag] ${
        isFullscreen ? 'pl-editor-edge' : 'pl-[84px]'
      }`}
    >
      {title && (
        <span className="pointer-events-none absolute inset-x-0 text-center text-[13px] font-medium text-fg-dim">
          {title}
        </span>
      )}
      {children}
    </div>
  )
}
