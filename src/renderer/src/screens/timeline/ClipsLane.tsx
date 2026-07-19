import { useRef, useState } from 'react'
import type { AssetKind } from '@shared/types'
import { MIN_CLIP_LEN, moduleType, type ModuleType } from '@/engine/edits'
import { formatTime } from '@/util/format'
import { cn } from '@/ui'
import { useFilmstrip } from './useFilmstrip'
import { useWaveform } from './useWaveform'

/** Presentation model for one clip block on the lane. */
export interface TimelineClip {
  id: string
  name: string
  kind: AssetKind
  url: string
  offsetSec: number
  durationSec: number
  inSec: number
  outSec: number
  width: number
  height: number
  hasAudio: boolean
  assetDurationSec: number
  /** Text element (asset-less): renders as a solid label block, no media. */
  isText?: boolean
  /** Accent color for text blocks (the text's own color). */
  accentColor?: string
}

export const ASSET_DRAG_TYPE = 'application/x-ssd-asset'
export type ClipLayout = 'ripple' | 'free'
export type ClipAppearance = 'full' | 'compact'

/** Cross-track drag wiring shared by the clip and overlay lanes. Lets a block
 * detect when it's dragged over another lane and reparent onto it. */
export interface CrossTrackDrag {
  currentTrackId: string
  /** Track id whose lane sits under clientY, or null. */
  resolveTrackAt: (clientY: number) => string | null
  /** Whether a track accepts a clip of this module type. */
  accepts: (trackId: string, module: ModuleType) => boolean
  /** Highlight the pending drop target (or clear it). */
  setDropTarget: (id: string | null) => void
  /** Move a clip onto another track at a global time. */
  reparent: (clipId: string, targetTrackId: string, atSec: number) => void
}

/** Symmetric-bottom filled waveform path in a (len-1) x 100 viewBox. */
function buildWavePath(slice: number[]): string {
  let d = 'M 0 100'
  for (let i = 0; i < slice.length; i++) d += ` L ${i} ${(100 - slice[i] * 90).toFixed(1)}`
  return `${d} L ${slice.length - 1} 100 Z`
}

interface ClipsLaneProps {
  trackId: string
  layout: ClipLayout
  appearance?: ClipAppearance
  clips: TimelineClip[]
  duration: number
  pxPerSec: number
  ready: boolean
  locked?: boolean
  hidden?: boolean
  selectedIds: string[]
  /** Select a clip; `additive` (shift/⌘-click) toggles it within the selection. */
  onSelect: (id: string, additive?: boolean) => void
  /** Commit a clip's intended global start; the track resolves ripple vs free layout. */
  onMove: (trackId: string, id: string, offsetSec: number) => void
  /** Absolute new source-time value for a trim edge. */
  onTrim: (trackId: string, id: string, edge: 'in' | 'out', value: number) => void
  onDropAsset: (trackId: string, assetId: string, atSec: number) => void
  cross?: CrossTrackDrag
}

/**
 * The multi-clip lane: one block per clip, laid end-to-end. Blocks can be
 * selected, dragged to reorder, and trimmed at their edges; assets dragged in
 * from the media shelf insert a new clip at the drop position.
 */
export default function ClipsLane({
  trackId,
  layout,
  appearance = 'full',
  clips,
  duration,
  pxPerSec,
  ready,
  locked = false,
  hidden = false,
  selectedIds,
  onSelect,
  onMove,
  onTrim,
  onDropAsset,
  cross
}: ClipsLaneProps): React.JSX.Element {
  const laneRef = useRef<HTMLDivElement>(null)

  const timeAtClientX = (clientX: number): number => {
    const rect = laneRef.current?.getBoundingClientRect()
    if (!rect) return 0
    return Math.min(duration, Math.max(0, (clientX - rect.left) / pxPerSec))
  }

  return (
    <div
      ref={laneRef}
      data-track-id={trackId}
      data-track-layout={layout}
      // Empty lane area participates in the timeline-level marquee selection
      // (click-to-seek and deselect live there too, on pointerup).
      data-marquee=""
      className={cn(
        'relative w-full overflow-hidden rounded-md border border-white/[0.07] bg-panel/70 shadow-[0_1px_2px_rgba(0,0,0,0.25),inset_0_1px_0_rgba(255,255,255,0.02)]',
        appearance === 'full' ? 'h-14' : 'h-10',
        hidden && 'opacity-45'
      )}
      onDragOver={(e) => {
        if (!locked && e.dataTransfer.types.includes(ASSET_DRAG_TYPE)) e.preventDefault()
      }}
      onDrop={(e) => {
        if (locked) return
        const assetId = e.dataTransfer.getData(ASSET_DRAG_TYPE)
        if (!assetId) return
        e.preventDefault()
        onDropAsset(trackId, assetId, timeAtClientX(e.clientX))
      }}
    >
      {clips.map((clip) => (
        <ClipBlock
          key={clip.id}
          trackId={trackId}
          layout={layout}
          appearance={appearance}
          clip={clip}
          pxPerSec={pxPerSec}
          ready={ready}
          locked={locked}
          selected={selectedIds.includes(clip.id)}
          onSelect={onSelect}
          onMove={onMove}
          onTrim={onTrim}
          cross={cross}
        />
      ))}
      {clips.length === 0 && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center text-[11px] text-fg-dim">
          {layout === 'ripple'
            ? 'Drop media here, paste (⌘V), or record to add clips'
            : 'Drop media here to overlay it on the scene'}
        </span>
      )}
    </div>
  )
}

function ClipBlock({
  trackId,
  layout,
  appearance,
  clip,
  pxPerSec,
  ready,
  locked,
  selected,
  onSelect,
  onMove,
  onTrim,
  cross
}: {
  trackId: string
  layout: ClipLayout
  appearance: ClipAppearance
  clip: TimelineClip
  pxPerSec: number
  ready: boolean
  locked: boolean
  selected: boolean
  onSelect: (id: string, additive?: boolean) => void
  onMove: (trackId: string, id: string, offsetSec: number) => void
  onTrim: (trackId: string, id: string, edge: 'in' | 'out', value: number) => void
  cross?: CrossTrackDrag
}): React.JSX.Element {
  const [dragX, setDragX] = useState(0)
  const [dragging, setDragging] = useState(false)
  // Live trim preview: the clamped edge delta (seconds) while a handle is being
  // dragged. Kept local so we can mask the block to the new width without
  // committing — which would reflow the filmstrip and cause a decode flicker.
  const [trim, setTrim] = useState<{ edge: 'in' | 'out'; effDt: number } | null>(null)

  const isText = clip.isText === true
  const isImage = !isText && clip.kind === 'image'
  const isAudio = !isText && clip.kind === 'audio'
  const isVideo = !isText && !isImage && !isAudio
  const baseWidth = Math.max(8, clip.durationSec * pxPerSec)
  const frameAspect = clip.width > 0 && clip.height > 0 ? clip.width / clip.height : 16 / 9
  const frameTileWidth = 48 * frameAspect
  // Fill the clip with discrete frame tiles at their natural timeline aspect
  // instead of stretching a duration-based number of low-resolution images.
  const thumbCount = Math.min(48, Math.max(1, Math.ceil(baseWidth / frameTileWidth)))
  const thumbs = useFilmstrip(
    ready && appearance === 'full' && isVideo ? clip.url : '',
    clip.assetDurationSec,
    thumbCount,
    clip.width,
    clip.height,
    clip.inSec,
    clip.outSec
  )
  // Voiceovers always render a waveform (it's their whole identity); video clips
  // only do so in the tall "full" appearance where there's room beneath frames.
  const showWave = isAudio || (isVideo && ready && appearance === 'full')
  const peaks = useWaveform(showWave ? clip.url : '', clip.hasAudio)

  const beginMove = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    e.stopPropagation()
    onSelect(clip.id, e.shiftKey || e.metaKey)
    if (locked) return
    const startX = e.clientX
    let moved = false
    // Track id this clip would reparent onto (a different, compatible lane).
    let reparentTo: string | null = null
    const onPointerMove = (ev: PointerEvent): void => {
      const dx = ev.clientX - startX
      if (Math.abs(dx) > 4) moved = true
      if (moved) {
        setDragX(dx)
        setDragging(true)
      }
      if (cross) {
        const target = cross.resolveTrackAt(ev.clientY)
        const module: ModuleType = clip.isText ? 'text' : moduleType(clip.kind)
        reparentTo =
          target && target !== cross.currentTrackId && cross.accepts(target, module) ? target : null
        cross.setDropTarget(reparentTo)
      }
    }
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onUp)
      setDragX(0)
      setDragging(false)
      cross?.setDropTarget(null)
      if (!moved) return
      const dx = ev.clientX - startX
      if (reparentTo && cross) {
        cross.reparent(clip.id, reparentTo, Math.max(0, clip.offsetSec + dx / pxPerSec))
        return
      }
      onMove(trackId, clip.id, Math.max(0, clip.offsetSec + dx / pxPerSec))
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
    // Same clamps the parent applies, so the masked preview matches the commit.
    const maxOut = clip.assetDurationSec > 0 ? clip.assetDurationSec : 600
    const clampedDt = (dt: number): number =>
      edge === 'in'
        ? Math.min(Math.max(clip.inSec + dt, 0), clip.outSec - MIN_CLIP_LEN) - clip.inSec
        : Math.min(Math.max(clip.outSec + dt, clip.inSec + MIN_CLIP_LEN), maxOut) - clip.outSec
    const onPointerMove = (ev: PointerEvent): void => {
      // Preview only: mask the block to the new width, don't commit yet.
      setTrim({ edge, effDt: clampedDt((ev.clientX - startX) / pxPerSec) })
    }
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onPointerMove)
      window.removeEventListener('pointerup', onUp)
      const effDt = clampedDt((ev.clientX - startX) / pxPerSec)
      setTrim(null)
      // Decide the final width once the drag ends; a single filmstrip reflow.
      if (effDt !== 0) onTrim(trackId, clip.id, edge, orig + effDt)
    }
    window.addEventListener('pointermove', onPointerMove)
    window.addEventListener('pointerup', onUp)
  }

  const baseLeft = clip.offsetSec * pxPerSec

  // While trimming, the block's offset (left) is fixed by the clips ahead of it,
  // so only the width changes. The filmstrip stays at its original pixel size in
  // an inner layer and is masked by the block's `overflow-hidden`: trimming the
  // out-edge clips from the right; trimming the in-edge slides the content left
  // so the frames that survive the cut stay put. This keeps preview == commit.
  let width = baseWidth
  let left = baseLeft
  let innerLeft = 0
  let displayDur = clip.durationSec
  if (trim) {
    const dpx = trim.effDt * pxPerSec
    if (trim.edge === 'in') {
      width = Math.max(8, baseWidth - dpx)
      if (layout === 'free') left = baseLeft + dpx
      innerLeft = -dpx
      displayDur = clip.durationSec - trim.effDt
    } else {
      width = Math.max(8, baseWidth + dpx)
      displayDur = clip.durationSec + trim.effDt
    }
  }
  // A slim inset keeps adjacent ripple clips visually separate, like cards,
  // without changing their underlying time geometry.
  const cardInset = width > 10 ? 1 : 0
  const cardLeft = left + cardInset
  const cardWidth = Math.max(8, width - cardInset * 2)

  // Slice of the full-asset waveform covering this clip's trim window.
  const waveSlice = ((): number[] | null => {
    if (peaks.length < 2 || clip.assetDurationSec <= 0) return null
    const from = Math.floor((clip.inSec / clip.assetDurationSec) * peaks.length)
    const to = Math.ceil((clip.outSec / clip.assetDurationSec) * peaks.length)
    const slice = peaks.slice(Math.max(0, from), Math.min(peaks.length, to))
    return slice.length >= 2 ? slice : null
  })()

  return (
    <div
      data-clip-id={clip.id}
      className={cn(
        'absolute top-[3px] bottom-[3px] overflow-hidden rounded-[6px] border select-none shadow-[0_1px_3px_rgba(0,0,0,0.35)]',
        locked ? 'cursor-not-allowed' : 'cursor-grab active:cursor-grabbing',
        selected
          ? 'z-[2] border-white shadow-[0_0_0_1px_rgba(255,255,255,0.8),0_2px_8px_rgba(0,0,0,0.45)]'
          : 'border-white/10 hover:border-white/25',
        dragging && 'z-[3] opacity-80',
        trim && 'z-[3]'
      )}
      style={{
        left: `${cardLeft}px`,
        width: `${cardWidth}px`,
        transform: dragging ? `translateX(${dragX}px)` : undefined
      }}
      onPointerDown={beginMove}
      title={`${clip.name} · ${formatTime(displayDur)}`}
    >
      {appearance === 'full' ? (
        <div
          className="absolute top-0 bottom-0"
          style={{ left: `${innerLeft}px`, width: `${baseWidth}px` }}
        >
          <div className={cn('absolute inset-0', isAudio ? 'bg-[#2f2a44]' : 'bg-black')}>
            {isVideo ? (
              <div
                className="absolute inset-0 grid"
                style={{ gridTemplateColumns: `repeat(${thumbCount}, minmax(0, 1fr))` }}
              >
                {thumbs.map((thumb) => (
                  <img
                    key={thumb.t}
                    src={thumb.url}
                    className="h-full w-full object-cover"
                    alt=""
                    draggable={false}
                  />
                ))}
              </div>
            ) : isText ? (
              <div
                className="absolute inset-0"
                style={{ background: 'linear-gradient(180deg, rgba(255,255,255,0.10), rgba(255,255,255,0.02))' }}
              >
                <div
                  className="absolute left-0 top-0 bottom-0 w-[3px]"
                  style={{ background: clip.accentColor ?? '#ffffff' }}
                />
              </div>
            ) : isImage ? (
              <div
                className="absolute inset-0 bg-contain bg-center bg-repeat-x"
                style={{ backgroundImage: `url(${clip.url})` }}
              />
            ) : null}
          </div>
          {waveSlice && (
            <svg
              className={cn(
                'pointer-events-none absolute inset-x-0 w-full',
                isAudio ? 'inset-y-0 h-full' : 'bottom-0 h-[14px]'
              )}
              viewBox={`0 0 ${waveSlice.length - 1} 100`}
              preserveAspectRatio="none"
              aria-hidden
            >
              <path
                className={isAudio ? '[fill:rgba(190,175,255,0.65)]' : '[fill:rgba(255,255,255,0.4)]'}
                d={buildWavePath(waveSlice)}
              />
            </svg>
          )}
        </div>
      ) : (
        <>
          <div
            className={cn(
              'absolute inset-0',
              isVideo
                ? 'bg-white/15'
                : isText
                  ? 'bg-white/10'
                  : isAudio
                    ? 'bg-[#2f2a44]'
                    : 'bg-panel-hover bg-contain bg-center bg-repeat-x'
            )}
            style={isVideo || isText || isAudio ? undefined : { backgroundImage: `url(${clip.url})` }}
          />
          {isAudio && waveSlice && (
            <svg
              className="pointer-events-none absolute inset-0 h-full w-full"
              viewBox={`0 0 ${waveSlice.length - 1} 100`}
              preserveAspectRatio="none"
              aria-hidden
            >
              <path className="[fill:rgba(190,175,255,0.65)]" d={buildWavePath(waveSlice)} />
            </svg>
          )}
        </>
      )}
      <span
        className={cn(
          'pointer-events-none absolute left-1.5 max-w-[calc(100%-12px)] truncate text-[10px] font-semibold text-white [text-shadow:0_1px_3px_rgba(0,0,0,0.8)]',
          appearance === 'full' ? 'top-1' : 'top-1/2 -translate-y-1/2'
        )}
      >
        {clip.name} · {formatTime(displayDur)}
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
