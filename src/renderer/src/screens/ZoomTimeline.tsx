import { useEffect, useRef } from 'react'
import type { ZoomRegion } from '@/engine/types'
import { cn } from '@/ui'

const MIN_LEN = 0.3

type DragKind = 'move' | 'start' | 'end'

interface ZoomTimelineProps {
  zooms: ZoomRegion[]
  duration: number
  selectedId: string | null
  onSelect: (id: string | null) => void
  onChange: (id: string, patch: Partial<ZoomRegion>) => void
  onAdd: (start: number) => void
  onRemove: (id: string) => void
  onSeek: (t: number) => void
}

export default function ZoomTimeline({
  zooms,
  duration,
  selectedId,
  onSelect,
  onChange,
  onAdd,
  onRemove,
  onSeek
}: ZoomTimelineProps): React.JSX.Element {
  const laneRef = useRef<HTMLDivElement>(null)
  // Latest values for the window-level drag/keyboard handlers, so we never
  // resubscribe mid-drag and always read fresh geometry.
  const stateRef = useRef({ zooms, duration, selectedId })
  stateRef.current = { zooms, duration, selectedId }

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if ((e.key === 'Delete' || e.key === 'Backspace') && stateRef.current.selectedId) {
        e.preventDefault()
        onRemove(stateRef.current.selectedId)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onRemove])

  const timeAtClientX = (clientX: number): number => {
    const lane = laneRef.current
    if (!lane) return 0
    const rect = lane.getBoundingClientRect()
    const frac = (clientX - rect.left) / rect.width
    return Math.min(duration, Math.max(0, frac * duration))
  }

  const beginDrag = (e: React.PointerEvent, region: ZoomRegion, kind: DragKind): void => {
    e.stopPropagation()
    e.preventDefault()
    onSelect(region.id)
    const lane = laneRef.current
    if (!lane) return
    const laneWidth = lane.getBoundingClientRect().width
    const startX = e.clientX
    const orig = { start: region.start, end: region.end }
    const len = orig.end - orig.start

    const onMove = (ev: PointerEvent): void => {
      const dt = ((ev.clientX - startX) / laneWidth) * stateRef.current.duration
      const dur = stateRef.current.duration
      if (kind === 'move') {
        const start = Math.min(Math.max(orig.start + dt, 0), dur - len)
        onChange(region.id, { start, end: start + len })
      } else if (kind === 'start') {
        const start = Math.min(Math.max(orig.start + dt, 0), orig.end - MIN_LEN)
        onChange(region.id, { start })
      } else {
        const end = Math.min(Math.max(orig.end + dt, orig.start + MIN_LEN), dur)
        onChange(region.id, { end })
      }
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div
      ref={laneRef}
      className="relative h-10 w-full cursor-crosshair overflow-hidden rounded-md border border-white/[0.07] bg-panel/70 shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.02)]"
      onPointerDown={(e) => {
        // Clicking empty lane deselects and seeks.
        if (e.target === e.currentTarget) {
          onSelect(null)
          onSeek(timeAtClientX(e.clientX))
        }
      }}
      onDoubleClick={(e) => {
        if (e.target === e.currentTarget) onAdd(timeAtClientX(e.clientX))
      }}
    >
      {duration > 0 &&
        zooms.map((z) => {
          const left = (z.start / duration) * 100
          const width = Math.max(0.5, ((z.end - z.start) / duration) * 100)
          const selected = z.id === selectedId
          return (
            <div
              key={z.id}
              className={cn(
                'absolute top-1 bottom-1 box-border flex min-w-[6px] cursor-grab items-center justify-center rounded-[6px] border border-white/25 bg-white/15 shadow-[0_1px_3px_rgba(0,0,0,0.3)] select-none active:cursor-grabbing',
                z.auto && 'border-dashed bg-white/10',
                selected && 'z-[2] border-white/80 bg-white/25 shadow-[0_0_0_1px_rgba(255,255,255,0.5)]'
              )}
              style={{ left: `${left}%`, width: `${width}%` }}
              onPointerDown={(e) => beginDrag(e, z, 'move')}
              title={`${z.zoom.toFixed(1)}x · ${z.start.toFixed(1)}s–${z.end.toFixed(1)}s`}
            >
              <span
                className="absolute top-0 bottom-0 left-[-1px] w-2 cursor-ew-resize"
                onPointerDown={(e) => beginDrag(e, z, 'start')}
              />
              <span className="pointer-events-none overflow-hidden text-[10px] whitespace-nowrap text-white tabular-nums">
                {z.zoom.toFixed(1)}x
              </span>
              <span
                className="absolute top-0 right-[-1px] bottom-0 w-2 cursor-ew-resize"
                onPointerDown={(e) => beginDrag(e, z, 'end')}
              />
            </div>
          )
        })}
    </div>
  )
}
