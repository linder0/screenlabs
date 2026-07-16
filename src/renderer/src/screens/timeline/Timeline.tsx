import { useCallback, useEffect, useRef, useState } from 'react'
import type { ZoomRegion } from '@/engine/types'
import ZoomLane from '../ZoomTimeline'
import ClipLane from './ClipLane'
import Playhead from './Playhead'
import TimelineRuler from './TimelineRuler'
import WaveformLane from './WaveformLane'
import { clampTime, pxToTime, timeToPx } from './geometry'
import { useFilmstrip } from './useFilmstrip'
import { useWaveform } from './useWaveform'

export interface TimelineProps {
  duration: number
  currentTime: number
  playing: boolean
  onSeek: (t: number) => void
  /** Horizontal timeline zoom (1 = fit). Owned by the parent so the control can
   * live in the transport bar. */
  zoom: number
  /** Preview video has loaded; gates filmstrip decoding to avoid contention. */
  ready: boolean
  // Source video, for the clip filmstrip.
  videoUrl: string
  videoWidth: number
  videoHeight: number
  hasAudio: boolean
  // Zoom-lane editing (forwarded).
  zooms: ZoomRegion[]
  selectedZoomId: string | null
  onSelectZoom: (id: string | null) => void
  onChangeZoom: (id: string, patch: Partial<ZoomRegion>) => void
  onAddZoom: (start: number) => void
  onRemoveZoom: (id: string) => void
}

/** Number of filmstrip thumbnails, scaled to duration but capped. */
const thumbCount = (duration: number): number =>
  Math.min(48, Math.max(6, Math.round(duration * 1.5)))

/**
 * The editor timeline: a zoomable, scrollable strip where the ruler, the zoom
 * lane, and the playhead all share one `pxPerSec` scale so they stay aligned.
 */
export default function Timeline({
  duration,
  currentTime,
  playing,
  onSeek,
  zoom,
  ready,
  videoUrl,
  videoWidth,
  videoHeight,
  hasAudio,
  zooms,
  selectedZoomId,
  onSelectZoom,
  onChangeZoom,
  onAddZoom,
  onRemoveZoom
}: TimelineProps): React.JSX.Element {
  const count = thumbCount(duration)
  // Only decode thumbnails once the preview is ready, so two H.264 decoders
  // don't initialize on the same large file at once.
  const thumbs = useFilmstrip(ready ? videoUrl : '', duration, count, videoWidth, videoHeight)
  const peaks = useWaveform(ready ? videoUrl : '', hasAudio)
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  const [viewWidth, setViewWidth] = useState(0)

  // Track the visible width so `zoom = 1` fits the whole recording.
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

  return (
    <div className="min-w-0 flex-1 overflow-x-auto overflow-y-hidden" ref={scrollRef}>
      <div className="relative min-w-full" ref={contentRef} style={{ width: `${contentWidth}px` }}>
        <TimelineRuler duration={duration} pxPerSec={pxPerSec} onScrub={scrubToClientX} />
        <div className="relative flex flex-col gap-1.5">
          <ClipLane thumbs={thumbs} count={count} duration={duration} />
          {hasAudio && <WaveformLane peaks={peaks} />}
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
        </div>
        <Playhead currentTime={currentTime} pxPerSec={pxPerSec} onScrub={scrubToClientX} />
      </div>
    </div>
  )
}
