import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { AssetKind } from '@shared/types'
import { trackAcceptsKind } from '@/engine/edits'
import type { ZoomRegion } from '@/engine/types'
import { formatTime } from '@/util/format'
import { cn } from '@/ui'
import { ApertureIcon, ChevronDownIcon, DisplayIcon, FilmIcon, PlusIcon } from '@/components/icons'
import ZoomLane from '../ZoomTimeline'
import ClipsLane, { type CrossTrackDrag, type TimelineClip } from './ClipsLane'
import Playhead from './Playhead'
import TimelineRuler from './TimelineRuler'
import TrackHeader from './TrackHeader'
import { clampTime, niceTickStep, pxToTime, timeToPx } from './geometry'

/** View model for one track row (header + lane). */
export interface TimelineTrack {
  id: string
  name: string
  kind: 'main' | 'overlay'
  hidden: boolean
  muted: boolean
  locked: boolean
  clips: TimelineClip[]
}

export interface TimelineProps {
  duration: number
  currentTime: number
  playing: boolean
  onSeek: (t: number) => void
  /** Horizontal timeline zoom (1 = fit). Owned by the parent so the control can
   * live in the transport bar. */
  zoom: number
  /** Preview media has loaded; gates filmstrip decoding to avoid contention. */
  ready: boolean
  /** Overlay tracks first (top), then the main track. */
  tracks: TimelineTrack[]
  selectedClipId: string | null
  onSelectClip: (id: string | null) => void
  // Media-track editing. Every lane reports the same time-based intents.
  onMoveClip: (trackId: string, id: string, offsetSec: number) => void
  onTrimClip: (trackId: string, id: string, edge: 'in' | 'out', value: number) => void
  onDropAsset: (trackId: string, assetId: string, atSec: number) => void
  /** Move a clip onto a different track (drag between layers). */
  onReparent: (clipId: string, targetTrackId: string, atSec: number) => void
  // Track management.
  onToggleTrack: (trackId: string, field: 'hidden' | 'muted' | 'locked') => void
  onAddTrack: () => void
  onRemoveTrack: (trackId: string) => void
  /** Reorder overlay tracks in their visible top-to-bottom order. */
  onReorderTrack: (trackId: string, targetTrackId: string, position: 'before' | 'after') => void
  // Zoom-lane editing (global timeline time; forwarded).
  zooms: ZoomRegion[]
  selectedZoomId: string | null
  onSelectZoom: (id: string | null) => void
  onChangeZoom: (id: string, patch: Partial<ZoomRegion>) => void
  onAddZoom: (start: number) => void
  onRemoveZoom: (id: string) => void
}

const MAIN_LANE_H = 'h-14'
const OVERLAY_LANE_H = 'h-10'
const ZOOM_LANE_H = 'h-10'

/**
 * The editor timeline: a track-header gutter on the left, and a zoomable,
 * scrollable strip where the ruler, the lanes, and the playhead all share one
 * `pxPerSec` scale so they stay aligned.
 */
export default function Timeline({
  duration,
  currentTime,
  playing,
  onSeek,
  zoom,
  ready,
  tracks,
  selectedClipId,
  onSelectClip,
  onMoveClip,
  onTrimClip,
  onDropAsset,
  onReparent,
  onToggleTrack,
  onAddTrack,
  onRemoveTrack,
  onReorderTrack,
  zooms,
  selectedZoomId,
  onSelectZoom,
  onChangeZoom,
  onAddZoom,
  onRemoveZoom
}: TimelineProps): React.JSX.Element {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [viewWidth, setViewWidth] = useState(0)
  // Hovered time on the strip: drawn as a faint ghost playhead under the cursor.
  const [hoverTime, setHoverTime] = useState<number | null>(null)
  // Cross-track drag: lane DOM nodes by track id, plus the highlighted target.
  const laneEls = useRef(new Map<string, HTMLElement>())
  const [dropTargetId, setDropTargetId] = useState<string | null>(null)
  const trackHeaderEls = useRef(new Map<string, HTMLElement>())
  const [draggedTrackId, setDraggedTrackId] = useState<string | null>(null)
  const [overlaysCollapsed, setOverlaysCollapsed] = useState(false)
  const [platformCollapsed, setPlatformCollapsed] = useState(false)
  const [trackDrop, setTrackDrop] = useState<{
    targetId: string
    position: 'before' | 'after'
  } | null>(null)

  const trackKinds = useMemo(
    () => new Map(tracks.map((t) => [t.id, t.clips.map((c) => c.kind)] as const)),
    [tracks]
  )
  const resolveTrackAt = useCallback((clientY: number): string | null => {
    for (const [id, el] of laneEls.current) {
      const r = el.getBoundingClientRect()
      if (clientY >= r.top && clientY <= r.bottom) return id
    }
    return null
  }, [])
  const accepts = useCallback(
    (trackId: string, kind: AssetKind): boolean => {
      const kinds = trackKinds.get(trackId)
      return kinds != null && trackAcceptsKind(kinds, kind)
    },
    [trackKinds]
  )
  const crossFor = useCallback(
    (currentTrackId: string): CrossTrackDrag => ({
      currentTrackId,
      resolveTrackAt,
      accepts,
      setDropTarget: setDropTargetId,
      reparent: onReparent
    }),
    [resolveTrackAt, accepts, onReparent]
  )
  const registerLane = useCallback((id: string, el: HTMLElement | null): void => {
    if (el) laneEls.current.set(id, el)
    else laneEls.current.delete(id)
  }, [])
  const registerTrackHeader = useCallback((id: string, el: HTMLElement | null): void => {
    if (el) trackHeaderEls.current.set(id, el)
    else trackHeaderEls.current.delete(id)
  }, [])

  const beginTrackDrag = useCallback(
    (trackId: string, e: React.PointerEvent<HTMLDivElement>): void => {
      if (e.button !== 0) return
      e.preventDefault()
      e.stopPropagation()
      let pending: { targetId: string; position: 'before' | 'after' } | null = null
      setDraggedTrackId(trackId)

      const onPointerMove = (ev: PointerEvent): void => {
        const rows = [...trackHeaderEls.current.entries()]
          .map(([id, el]) => ({ id, rect: el.getBoundingClientRect() }))
          .sort((a, b) => a.rect.top - b.rect.top)
        if (rows.length === 0) return
        const nearest = rows.reduce((best, row) =>
          Math.abs(ev.clientY - (row.rect.top + row.rect.height / 2)) <
          Math.abs(ev.clientY - (best.rect.top + best.rect.height / 2))
            ? row
            : best
        )
        pending =
          nearest.id === trackId
            ? null
            : {
                targetId: nearest.id,
                position: ev.clientY < nearest.rect.top + nearest.rect.height / 2 ? 'before' : 'after'
              }
        setTrackDrop(pending)
      }

      const finish = (): void => {
        window.removeEventListener('pointermove', onPointerMove)
        window.removeEventListener('pointerup', finish)
        window.removeEventListener('pointercancel', finish)
        setDraggedTrackId(null)
        setTrackDrop(null)
        if (pending) onReorderTrack(trackId, pending.targetId, pending.position)
      }

      window.addEventListener('pointermove', onPointerMove)
      window.addEventListener('pointerup', finish)
      window.addEventListener('pointercancel', finish)
    },
    [onReorderTrack]
  )

  // Track the visible width so `zoom = 1` fits the whole timeline.
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    setViewWidth(el.clientWidth)
    const ro = new ResizeObserver((entries) => setViewWidth(entries[0].contentRect.width))
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const basePxPerSec = duration > 0 && viewWidth > 0 ? viewWidth / duration : 1
  const pxPerSec = basePxPerSec * zoom
  const contentWidth = Math.max(viewWidth, duration * pxPerSec)
  const majorGridPx = Math.max(40, niceTickStep(pxPerSec) * pxPerSec)
  const minorGridPx = majorGridPx / 5

  const scrubToClientX = useCallback(
    (clientX: number): void => {
      const content = contentRef.current
      if (!content) return
      const rect = content.getBoundingClientRect()
      onSeek(clampTime(pxToTime(clientX - rect.left, pxPerSec), duration))
    },
    [pxPerSec, duration, onSeek]
  )

  // Keep the playhead in view while playing.
  useEffect(() => {
    if (!playing) return
    const el = scrollRef.current
    if (!el) return
    const x = timeToPx(currentTime, pxPerSec)
    const margin = 40
    if (x < el.scrollLeft + margin) el.scrollLeft = Math.max(0, x - margin)
    else if (x > el.scrollLeft + el.clientWidth - margin) el.scrollLeft = x - el.clientWidth + margin
  }, [currentTime, playing, pxPerSec])

  const overlayTracks = tracks.filter((t) => t.kind === 'overlay')
  const mainTrack = tracks.find((t) => t.kind === 'main')

  return (
    <div className="flex min-w-0 flex-1">
      {/* Track headers gutter (fixed; outside the horizontal scroll). */}
      <div className="flex w-[124px] flex-shrink-0 flex-col border-r border-white/[0.07] bg-[#161614]">
        <div className="flex h-[22px] items-end pb-0.5">
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.08em] text-fg-dim uppercase transition-colors hover:bg-white/[0.06] hover:text-fg [&>svg]:block"
            onClick={onAddTrack}
            title="Add overlay track"
          >
            <PlusIcon size={10} /> Track
          </button>
        </div>
        <div className="flex flex-col gap-1">
          <button
            type="button"
            className="group relative flex h-[22px] w-full items-center gap-1.5 border-y border-white/[0.07] bg-[#242420] px-1.5 text-[9px] font-semibold tracking-[0.1em] text-fg-dim uppercase transition-colors hover:bg-[#2a2a26] hover:text-fg"
            onClick={() => setOverlaysCollapsed((value) => !value)}
            aria-expanded={!overlaysCollapsed}
          >
            <span className="absolute inset-y-0 left-0 w-0.5 bg-white/20" />
            <span
              className={cn(
                'flex transition-transform duration-150',
                overlaysCollapsed ? '-rotate-90' : 'rotate-0'
              )}
            >
              <ChevronDownIcon size={10} />
            </span>
            <span className="truncate">Overlays</span>
            <span className="ml-auto rounded bg-black/25 px-1.5 py-0.5 text-[8px] tracking-normal text-fg-dim/60">
              {overlayTracks.length}
            </span>
          </button>
          {!overlaysCollapsed && overlayTracks.map((track) => (
            <div
              key={track.id}
              ref={(el) => registerTrackHeader(track.id, el)}
              className={cn('relative rounded-md', OVERLAY_LANE_H)}
            >
              {trackDrop?.targetId === track.id && (
                <span
                  className={cn(
                    'pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded-full bg-accent',
                    trackDrop.position === 'before' ? 'top-[-4px]' : 'bottom-[-4px]'
                  )}
                  aria-hidden
                />
              )}
              <TrackHeader
                name={track.name}
                icon={<FilmIcon size={11} />}
                hidden={track.hidden}
                muted={track.muted}
                locked={track.locked}
                onToggle={(field) => onToggleTrack(track.id, field)}
                onDragPointerDown={(e) => beginTrackDrag(track.id, e)}
                dragging={draggedTrackId === track.id}
                onRemove={() => onRemoveTrack(track.id)}
                className="h-full"
              />
            </div>
          ))}
          <button
            type="button"
            className="group relative flex h-[22px] w-full items-center gap-1.5 border-y border-white/[0.07] bg-[#242420] px-1.5 text-[9px] font-semibold tracking-[0.1em] text-fg-dim uppercase transition-colors hover:bg-[#2a2a26] hover:text-fg"
            onClick={() => setPlatformCollapsed((value) => !value)}
            aria-expanded={!platformCollapsed}
          >
            <span className="absolute inset-y-0 left-0 w-0.5 bg-white/20" />
            <span
              className={cn(
                'flex transition-transform duration-150',
                platformCollapsed ? '-rotate-90' : 'rotate-0'
              )}
            >
              <ChevronDownIcon size={10} />
            </span>
            <span className="truncate">Platform</span>
            <span className="ml-auto rounded bg-black/25 px-1.5 py-0.5 text-[8px] tracking-normal text-fg-dim/60">
              2
            </span>
          </button>
          {!platformCollapsed && mainTrack && (
            <TrackHeader
              name={mainTrack.name}
              icon={<DisplayIcon size={11} />}
              hidden={mainTrack.hidden}
              muted={mainTrack.muted}
              locked={mainTrack.locked}
              onToggle={(field) => onToggleTrack(mainTrack.id, field)}
              className={MAIN_LANE_H}
            />
          )}
          {!platformCollapsed && (
            <div
              className={`flex items-center gap-1.5 overflow-hidden rounded-md border border-white/[0.07] bg-[#1d1d1a] px-2 text-[9px] font-semibold tracking-[0.08em] text-fg-dim uppercase shadow-[0_1px_2px_rgba(0,0,0,0.25)] ${ZOOM_LANE_H}`}
            >
              <ApertureIcon size={11} /> Zooms
            </div>
          )}
        </div>
      </div>

      {/* Scrollable strip: ruler + lanes + playheads share one pxPerSec. */}
      <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden" ref={scrollRef}>
        <div
          className="relative min-w-full"
          ref={contentRef}
          style={{
            width: `${contentWidth}px`,
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.055) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,0.022) 1px, transparent 1px)',
            backgroundSize: `${majorGridPx}px 100%, ${minorGridPx}px 100%`
          }}
          onPointerMove={(e) => {
            const rect = contentRef.current?.getBoundingClientRect()
            if (!rect) return
            setHoverTime(clampTime(pxToTime(e.clientX - rect.left, pxPerSec), duration))
          }}
          onPointerLeave={() => setHoverTime(null)}
        >
          <TimelineRuler duration={duration} pxPerSec={pxPerSec} onScrub={scrubToClientX} />
          <div className="relative flex flex-col gap-1">
            <div className="relative h-[22px] flex-none border-y border-white/[0.07] bg-[#181816]" aria-hidden>
              <span className="absolute inset-y-0 left-0 w-0.5 bg-white/15" />
            </div>
            {!overlaysCollapsed && overlayTracks.map((track) => (
              <div
                key={track.id}
                ref={(el) => registerLane(track.id, el)}
                data-track-id={track.id}
                data-track-kind="overlay"
                className={cn(
                  'relative rounded-md transition-opacity',
                  dropTargetId === track.id && 'ring-2 ring-accent ring-inset',
                  draggedTrackId === track.id && 'opacity-50'
                )}
              >
                {trackDrop?.targetId === track.id && (
                  <span
                    className={cn(
                      'pointer-events-none absolute right-0 left-0 z-10 h-0.5 rounded-full bg-accent',
                      trackDrop.position === 'before' ? 'top-[-4px]' : 'bottom-[-4px]'
                    )}
                    aria-hidden
                  />
                )}
                <ClipsLane
                  trackId={track.id}
                  layout="free"
                  appearance="compact"
                  clips={track.clips}
                  duration={duration}
                  pxPerSec={pxPerSec}
                  ready={ready}
                  locked={track.locked}
                  hidden={track.hidden}
                  selectedId={selectedClipId}
                  onSelect={onSelectClip}
                  onSeek={onSeek}
                  onMove={onMoveClip}
                  onTrim={onTrimClip}
                  onDropAsset={onDropAsset}
                  cross={crossFor(track.id)}
                />
              </div>
            ))}
            <div className="relative h-[22px] flex-none border-y border-white/[0.07] bg-[#181816]" aria-hidden>
              <span className="absolute inset-y-0 left-0 w-0.5 bg-white/15" />
            </div>
            {!platformCollapsed && mainTrack && (
              <div
                ref={(el) => registerLane(mainTrack.id, el)}
                data-track-id={mainTrack.id}
                data-track-kind="main"
                className={cn(
                  'rounded-md',
                  dropTargetId === mainTrack.id && 'ring-2 ring-accent ring-inset'
                )}
              >
                <ClipsLane
                  trackId={mainTrack.id}
                  layout="ripple"
                  clips={mainTrack.clips}
                  duration={duration}
                  pxPerSec={pxPerSec}
                  ready={ready}
                  locked={mainTrack.locked}
                  hidden={mainTrack.hidden}
                  selectedId={selectedClipId}
                  onSelect={onSelectClip}
                  onSeek={onSeek}
                  onMove={onMoveClip}
                  onTrim={onTrimClip}
                  onDropAsset={onDropAsset}
                  cross={crossFor(mainTrack.id)}
                />
              </div>
            )}
            {!platformCollapsed && (
              <ZoomLane
                zooms={zooms}
                duration={duration}
                selectedId={selectedZoomId}
                onSelect={onSelectZoom}
                onChange={onChangeZoom}
                onAdd={onAddZoom}
                onRemove={onRemoveZoom}
                onSeek={onSeek}
              />
            )}
          </div>
          {hoverTime !== null && (
            <div
              className="pointer-events-none absolute top-0 bottom-0 z-[4] w-0"
              style={{ left: `${timeToPx(hoverTime, pxPerSec)}px` }}
              aria-hidden
            >
              <div className="absolute top-0 bottom-0 left-[-0.5px] w-px bg-fg/30" />
              <span className="absolute top-[26px] left-1.5 rounded-[5px] bg-black/70 px-1 py-px text-[9px] whitespace-nowrap text-fg-dim tabular-nums">
                {hoverLabel(hoverTime)}
              </span>
            </div>
          )}
          <Playhead currentTime={currentTime} pxPerSec={pxPerSec} onScrub={scrubToClientX} />
        </div>
      </div>
    </div>
  )
}

/** mm:ss.d — one decimal so fine positioning reads at any zoom. */
function hoverLabel(t: number): string {
  return `${formatTime(t)}.${Math.floor((t % 1) * 10)}`
}
