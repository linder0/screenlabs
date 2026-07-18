import { useEffect, useRef, useState } from 'react'

interface Point {
  x: number
  y: number
}

export default function AreaOverlay(): React.JSX.Element {
  const [start, setStart] = useState<Point | null>(null)
  const [end, setEnd] = useState<Point | null>(null)
  const displayId = useRef<number | null>(null)

  useEffect(() => {
    // One overlay exists per display; capture the display this overlay covers.
    // Client coordinates are already display-local, which is what the
    // sidecar's area mode expects.
    window.overlay.getOverlayBounds().then((b) => {
      displayId.current = b.displayId
    })
  }, [])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Escape') window.overlay.submitArea(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const rect =
    start && end
      ? {
          x: Math.min(start.x, end.x),
          y: Math.min(start.y, end.y),
          width: Math.abs(end.x - start.x),
          height: Math.abs(end.y - start.y)
        }
      : null

  const finish = (): void => {
    if (rect && rect.width > 8 && rect.height > 8 && displayId.current != null) {
      window.overlay.submitArea({ displayId: displayId.current, ...rect })
    } else {
      window.overlay.submitArea(null)
    }
  }

  return (
    <div
      className="fixed inset-0 cursor-crosshair bg-black/[0.28]"
      onMouseDown={(e) => {
        if (e.button !== 0) {
          window.overlay.submitArea(null)
          return
        }
        setStart({ x: e.clientX, y: e.clientY })
        setEnd({ x: e.clientX, y: e.clientY })
      }}
      onMouseMove={(e) => start && setEnd({ x: e.clientX, y: e.clientY })}
      onMouseUp={finish}
    >
      {!rect && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 rounded-[10px] bg-black/55 px-[18px] py-2.5 text-[15px] text-white">
          Drag to select an area · Esc to cancel
        </div>
      )}
      {rect && (
        <div
          className="absolute border-2 border-accent bg-accent/[0.14]"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        >
          <span className="absolute -top-[26px] left-0 rounded-md bg-accent px-2 py-0.5 text-[12px] text-bg tabular-nums">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </span>
        </div>
      )}
    </div>
  )
}
