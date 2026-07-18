import { useState } from 'react'
import { formatTime } from '@/util/format'
import { cn } from '@/ui'
import { ASSET_DRAG_TYPE, type CrossTrackDrag, type TimelineClip } from './ClipsLane'

interface OverlayLaneProps {
  trackId: string
  clips: TimelineClip[]
  duration: number
  pxPerSec: number
  locked: boolean
  hidden: boolean
  selectedId: string | null
  onSelect: (id: string | null) => void
  onSeek: (t: number) => void
  /** Move a clip's global start time. */
  onMove: (id: string, offsetSec: number) => void
  /** Absolute new source-time value for a trim edge. */
  onTrim: (id: string, edge: 'in' | 'out', value: number) => void
  onDropAsset: (trackId: string, assetId: string, atSec: number) => void
  cross?: CrossTrackDrag
}

/**
 * An overlay-track lane: clips are free-positioned by their global offset.
 * Drag a block to move it in time; drag its edges to trim; drop an asset from
 * the media pane to place a new overlay at that time.
 */
export default function OverlayLane({
  trackId,
  clips,
  duration,
  pxPerSec,
  locked,
  hidden,
  selectedId,
  onSelect,
  onSeek,
  onMove,
  onTrim,
  onDropAsset,
  cross
}: OverlayLaneProps): React.JSX.Element {
  const timeAtClientX = (clientX: number, el: HTMLElement): number => {
    const rect = el.getBoundingClientRect()
    return Math.max(0, (clientX - rect.left) / pxPerSec)
  }

  return (
    <div
      className={cn(
        'relative h-10 w-full rounded-lg border border-border bg-panel-2',
        hidden && 'opacity-45'
      )}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) {
          onSelect(null)
          onSeek(Math.min(duration, timeAtClientX(e.clientX, e.currentTarget)))
        }
      }}
      onDragOver={(e) => {
        if (!locked && e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) e.preventDefault()
      }}
      onDrop={(e) => {
        if (locked) return
        const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE)
        if (!assetId) return
        e.preventDefault()
        onDropAsset(trackId, assetId, timeAtClientX(e.clientX, e.currentTarget))
      }}
    >
      {clips.map((clip) => (
        <OverlayBlock
          key={clip.id}
          clip={clip}
          pxPerSec={pxPerSec}
          locked={locked}
          selected={clip.id === selectedId}
          onSelect={onSelect}
          onMove={onMove}
          onTrim={onTrim}
          cross={cross}
        />
      ))}
      {clips.length === 0 && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] text-fg-dim/70">
          Drop media here to overlay it on the scene
        </span>
      )}
    </div>
  )
}

function OverlayBlock({
  clip,
  pxPerSec,
  locked,
  selected,
  onSelect,
  onMove,
  onTrim,
  cross
}: {
  clip: TimelineClip
  pxPerSec: number
  locked: boolean
  selected: boolean
  onSelect: (id: string | null) => void
  onMove: (id: string, offsetSec: number) => void
  onTrim: (id: string, edge: 'in' | 'out', value: number) => void
  cross?: CrossTrackDrag
}): React.JSX.Element {
  const [dragging, setDragging] = useState(false)

  const beginMove = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    onSelect(clip.id)
    if (locked) return
    const startX = e.clientX
    const origOffset = clip.offsetSec
    // Track id this clip would reparent onto (a different, compatible lane).
    let reparentTo: string | null = null
    const onPointerMove = (ev: PointerEvent): void => {
      setDragging(true)
      const offset = Math.max(0, origOffset + (ev.clientX - startX) / pxPerSec)
      if (cross) {
        const target = cross.resolveTrackAt(ev.clientY)
        reparentTo =
          target && target !== cross.currentTrackId && cross.accepts(target, clip.kind) ? target : null
        cross.setDropTarget(reparentTo)
      }
      // While hovering a valid other lane, hold position; otherwise move in time.
      if (!reparentTo) onMove(clip.id, offset)
    }
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onUp)
      setDragging(false)
      cross?.setDropTarget(null)
      if (reparentTo && cross) {
        cross.reparent(clip.id, reparentTo, Math.max(0, origOffset + (ev.clientX - startX) / pxPerSec))
      }
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onUp)
  }

  const beginTrim = (e: React.PointerEvent, edge: 'in' | 'out'): void => {
    e.stopPropagation()
    e.preventDefault()
    onSelect(clip.id)
    if (locked) return
    const startX = e.clientX
    const orig = edge === 'in' ? clip.inSec : clip.outSec
    const onPointerMove = (ev: PointerEvent): void => {
      onTrim(clip.id, edge, orig + (ev.clientX - startX) / pxPerSec)
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onUp)
  }

  const left = clip.offsetSec * pxPerSec
  const width = Math.max(8, clip.durationSec * pxPerSec)
  const isImage = clip.kind === 'image'

  return (
    <div
      className={cn(
        'absolute top-[3px] bottom-[3px] overflow-hidden rounded-md border select-none',
        locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing',
        selected ? 'z-[2] border-accent shadow-[0_0_0_1px_var(--color-accent)]' : 'border-black/40',
        dragging && 'z-[3] opacity-80'
      )}
      style={{ left: `${left}px`, width: `${width}px` }}
      onPointerDown={beginMove}
      title={`${clip.name} · ${formatTime(clip.durationSec)}`}
    >
      <div
        className={cn('absolute inset-0', isImage ? 'bg-contain bg-center bg-repeat-x' : 'bg-accent/25')}
        style={isImage ? { backgroundImage: `url(${clip.url})` } : undefined}
      />
      <span className="pointer-events-none absolute top-1/2 left-1.5 max-w-[calc(100%-12px)] -translate-y-1/2 truncate text-[10px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]">
        {clip.name} · {formatTime(clip.durationSec)}
      </span>
      {!locked && (
        <>
          <span
            className="absolute top-0 bottom-0 left-0 w-[7px] cursor-ew-resize"
            onPointerDown={(e) => beginTrim(e, 'in')}
          />
          <span
            className="absolute top-0 right-0 bottom-0 w-[7px] cursor-ew-resize"
            onPointerDown={(e) => beginTrim(e, 'out')}
          />
        </>
      )}
    </div>
  )
}
