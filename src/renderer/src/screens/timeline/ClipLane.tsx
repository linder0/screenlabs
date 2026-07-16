import { formatTime } from '@/util/format'
import type { Thumb } from './useFilmstrip'

interface ClipLaneProps {
  thumbs: Thumb[]
  count: number
  duration: number
}

/**
 * The video clip lane: a filmstrip of frame thumbnails tiled across the timeline
 * width. Thumbnails are positioned by time (as percentages of the scaled content
 * width) so they stay aligned with the ruler at any zoom.
 */
export default function ClipLane({ thumbs, count, duration }: ClipLaneProps): React.JSX.Element {
  const slotPct = count > 0 ? 100 / count : 100
  return (
    <div className="relative h-12 w-full overflow-hidden rounded-lg border border-border bg-panel-2">
      <div className="absolute inset-0">
        {duration > 0 &&
          thumbs.map((thumb) => {
            const centerPct = (thumb.t / duration) * 100
            return (
              <div
                key={thumb.t}
                className="absolute top-0 bottom-0 bg-cover bg-center shadow-[inset_-1px_0_0_rgba(0,0,0,0.25)]"
                style={{
                  left: `${centerPct - slotPct / 2}%`,
                  width: `${slotPct}%`,
                  backgroundImage: `url(${thumb.url})`
                }}
              />
            )
          })}
      </div>
      <span className="pointer-events-none absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2 text-[11px] font-semibold whitespace-nowrap text-white tabular-nums [text-shadow:0_1px_3px_rgba(0,0,0,0.7)]">
        Clip · {formatTime(duration)}
      </span>
    </div>
  )
}
