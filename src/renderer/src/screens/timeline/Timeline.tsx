import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { moduleType, trackAcceptsModule, type ModuleType } from '@/engine/edits'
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
  /** Set the zoom (used by trackpad pinch-to-zoom on the strip). */
  onZoomChange: (zoom: number) => void
  minZoom: number
  maxZoom: number
  /** Preview media has loaded; gates filmstrip decoding to avoid contention. */
  ready: boolean
  /** Overlay tracks first (top), then the main track. */
  tracks: TimelineTrack[]
  selectedClipIds: string[]
  /** Select a clip; `additive` (shift/⌘-click) toggles it within the selection. */
  onSelectClip: (id: string, additive?: boolean) => void
  /** Replace the whole clip selection (marquee drag / empty-strip click). */
  onSelectClips: (ids: string[]) => void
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
  onZoomChange,
  minZoom,
  maxZoom,
  ready,
  tracks,
  selectedClipIds,
  onSelectClip,
  onSelectClips,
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
  const gutterRef = useRef<HTMLDivElement>(null)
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
  // Marquee selection: drag rectangle in content-local pixels while active.
  const [marquee, setMarquee] = useState<{ x: number; y: number; w: number; h: number } | null>(null)
  const [trackDrop, setTrackDrop] = useState<{
    targetId: string
    position: 'before' | 'after'
  } | null>(null)

  const trackModules = useMemo(
    () =>
      new Map(
        tracks.map(
          (t) => [t.id, t.clips.map((c): ModuleType => (c.isText ? 'text' : moduleType(c.kind)))] as const
        )
      ),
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
    (trackId: string, module: ModuleType): boolean => {
      const modules = trackModules.get(trackId)
      return modules != null && trackAcceptsModule(modules, module)
    },
    [trackModules]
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

  // Marquee selection: dragging from empty strip area (surfaces tagged with
  // data-marquee) draws a rectangle and selects every clip it touches. A plain
  // click (no movement) keeps the old behavior: deselect and seek. Clip blocks
  // and zoom regions stop propagation, so they never reach this handler.
  const beginMarquee = (e: React.PointerEvent): void => {
    if (e.button !== 0) return
    const target = e.target as HTMLElement
    if (target.dataset?.marquee === undefined) return
    const content = contentRef.current
    if (!content) return
    e.preventDefault()
    const origin = content.getBoundingClientRect()
    const start = { x: e.clientX, y: e.clientY }
    // Shift/⌘-drag adds to the existing selection instead of replacing it.
    const base = e.shiftKey || e.metaKey ? selectedClipIds : []
    let moved = false

    const hitTest = (cur: { x: number; y: number }): string[] => {
      const t0 = pxToTime(Math.min(start.x, cur.x) - origin.left, pxPerSec)
      const t1 = pxToTime(Math.max(start.x, cur.x) - origin.left, pxPerSec)
      const yMin = Math.min(start.y, cur.y)
      const yMax = Math.max(start.y, cur.y)
      const hits: string[] = []
      for (const track of tracks) {
        const lane = laneEls.current.get(track.id)
        if (!lane) continue
        const r = lane.getBoundingClientRect()
        if (r.bottom < yMin || r.top > yMax) continue
        for (const clip of track.clips) {
          if (clip.offsetSec < t1 && clip.offsetSec + clip.durationSec > t0) hits.push(clip.id)
        }
      }
      return hits
    }

    const onMove = (ev: PointerEvent): void => {
      const cur = { x: ev.clientX, y: ev.clientY }
      if (!moved && Math.hypot(cur.x - start.x, cur.y - start.y) < 4) return
      moved = true
      setMarquee({
        x: Math.min(start.x, cur.x) - origin.left,
        y: Math.min(start.y, cur.y) - origin.top,
        w: Math.abs(cur.x - start.x),
        h: Math.abs(cur.y - start.y)
      })
      onSelectClips([...new Set([...base, ...hitTest(cur)])])
    }
    const onUp = (ev: PointerEvent): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      setMarquee(null)
      if (!moved) {
        // Plain click on empty strip: clear the selection and seek there.
        onSelectClips([])
        scrubToClientX(ev.clientX)
      }
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  // The header gutter and the lane strip are independent scroll containers so
  // the strip can scroll horizontally while the gutter stays put. Mirror their
  // vertical scroll so track headers always line up with their lanes; the ruler
  // and gutter corner stay pinned via `sticky`. Guarded by the equality check:
  // assigning an already-equal scrollTop fires no scroll event, so no loop.
  const syncVerticalScroll = useCallback((source: 'gutter' | 'strip'): void => {
    const gutter = gutterRef.current
    const strip = scrollRef.current
    if (!gutter || !strip) return
    if (source === 'gutter' && strip.scrollTop !== gutter.scrollTop) strip.scrollTop = gutter.scrollTop
    else if (source === 'strip' && gutter.scrollTop !== strip.scrollTop) gutter.scrollTop = strip.scrollTop
  }, [])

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

  // Trackpad pinch-to-zoom. Chromium delivers a pinch as a wheel event with
  // ctrlKey set; zoom around the cursor so the time under it stays put. The
  // listener is native + non-passive so preventDefault stops the browser's own
  // page zoom.
  const pendingZoomAnchor = useRef<{ time: number; viewportX: number } | null>(null)
  useEffect(() => {
    const el = scrollRef.current
    if (!el) return
    const onWheel = (e: WheelEvent): void => {
      if (!e.ctrlKey) return
      e.preventDefault()
      const viewportX = e.clientX - el.getBoundingClientRect().left
      const time = pxToTime(el.scrollLeft + viewportX, pxPerSec)
      const next = Math.min(maxZoom, Math.max(minZoom, zoom * Math.exp(-e.deltaY * 0.01)))
      if (next === zoom) return
      pendingZoomAnchor.current = { time, viewportX }
      onZoomChange(next)
    }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [pxPerSec, zoom, minZoom, maxZoom, onZoomChange])

  // Once the pinch has changed pxPerSec, re-anchor the scroll so the cursor's
  // time lands back under it.
  useEffect(() => {
    const anchor = pendingZoomAnchor.current
    const el = scrollRef.current
    if (!anchor || !el) return
    pendingZoomAnchor.current = null
    el.scrollLeft = Math.max(0, timeToPx(anchor.time, pxPerSec) - anchor.viewportX)
  }, [pxPerSec])

  const overlayTracks = tracks.filter((t) => t.kind === 'overlay')
  const mainTrack = tracks.find((t) => t.kind === 'main')

  return (
    <div className="flex min-h-0 min-w-0 flex-1">
      {/* Track headers gutter (fixed horizontally; scrolls vertically in sync
          with the lane strip so headers stay aligned with their lanes). */}
      <div
        ref={gutterRef}
        onScroll={() => syncVerticalScroll('gutter')}
        className="flex w-[124px] min-h-0 flex-shrink-0 flex-col overflow-y-auto border-r border-white/[0.07] bg-[#161614] [scrollbar-width:none] [&::-webkit-scrollbar]:hidden"
      >
        <div className="sticky top-0 z-20 flex h-[22px] flex-none items-end bg-[#161614] pb-0.5">
          <button
            type="button"
            className="flex cursor-pointer items-center gap-1 rounded-md px-1.5 py-0.5 text-[9px] font-semibold tracking-[0.08em] text-fg-dim uppercase transition-colors hover:bg-white/[0.06] hover:text-fg [&>svg]:block"
            onClick={onAddTrack}
            title="Add overlay track"
          >
            <PlusIcon size={10} /> Track
          </button>
        </div>
        <div className="flex flex-none flex-col gap-1">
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
      <div
        className="min-h-0 min-w-0 flex-1 overflow-auto"
        ref={scrollRef}
        onScroll={() => syncVerticalScroll('strip')}
      >
        <div
          className="relative min-w-full"
          ref={contentRef}
          style={{
            width: `${contentWidth}px`,
            backgroundImage:
              'linear-gradient(to right, rgba(255,255,255,0.055) 1px, transparent 1px), linear-gradient(to right, rgba(255,255,255,0.022) 1px, transparent 1px)',
            backgroundSize: `${majorGridPx}px 100%, ${minorGridPx}px 100%`
          }}
          onPointerDown={beginMarquee}
          onPointerMove={(e) => {
            const rect = contentRef.current?.getBoundingClientRect()
            if (!rect) return
            setHoverTime(clampTime(pxToTime(e.clientX - rect.left, pxPerSec), duration))
          }}
          onPointerLeave={() => setHoverTime(null)}
        >
          {/* Sticky seek header: stays pinned to the top while the lanes scroll
              vertically, and rides the horizontal scroll so ticks stay aligned. */}
          <div className="sticky top-0 z-[3] bg-bg">
            <TimelineRuler duration={duration} pxPerSec={pxPerSec} onScrub={scrubToClientX} />
          </div>
          <div className="relative isolate flex flex-col gap-1" data-marquee="">
            <div
              className="relative h-[22px] flex-none border-y border-white/[0.07] bg-[#181816]"
              data-marquee=""
              aria-hidden
            >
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
                  selectedIds={selectedClipIds}
                  onSelect={onSelectClip}
                  onMove={onMoveClip}
                  onTrim={onTrimClip}
                  onDropAsset={onDropAsset}
                  cross={crossFor(track.id)}
                />
              </div>
            ))}
            <div
              className="relative h-[22px] flex-none border-y border-white/[0.07] bg-[#181816]"
              data-marquee=""
              aria-hidden
            >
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
                  selectedIds={selectedClipIds}
                  onSelect={onSelectClip}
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
          {marquee && (
            <div
              className="pointer-events-none absolute z-[6] rounded-[3px] border border-accent/80 bg-accent/15"
              style={{
                left: `${marquee.x}px`,
                top: `${marquee.y}px`,
                width: `${marquee.w}px`,
                height: `${marquee.h}px`
              }}
              aria-hidden
            />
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
