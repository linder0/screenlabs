import { useEffect, useRef, useState } from 'react'
import type { DisplayInfo } from '@shared/types'

interface Point {
  x: number
  y: number
}

export default function AreaOverlay(): React.JSX.Element {
  const [start, setStart] = useState<Point | null>(null)
  const [end, setEnd] = useState<Point | null>(null)
  const displayId = useRef<number | null>(null)

  useEffect(() => {
    window.overlay.listDisplays().then((list: DisplayInfo[]) => {
      displayId.current = (list.find((d) => d.isPrimary) ?? list[0])?.id ?? null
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
      className="overlay-root"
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
      {!rect && <div className="overlay-hint">Drag to select an area · Esc to cancel</div>}
      {rect && (
        <div
          className="overlay-selection"
          style={{ left: rect.x, top: rect.y, width: rect.width, height: rect.height }}
        >
          <span className="overlay-dims">
            {Math.round(rect.width)} × {Math.round(rect.height)}
          </span>
        </div>
      )}
    </div>
  )
}
