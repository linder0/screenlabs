import { formatTime } from '@/util/format'
import { niceTickStep, timeToPx } from './geometry'

interface TimelineRulerProps {
  duration: number
  pxPerSec: number
  /** Map a pointer clientX to a seek (parent knows the content origin). */
  onScrub: (clientX: number) => void
}

/** Tick label: mm:ss for >=1s steps, one-decimal seconds for finer zooms. */
function tickLabel(t: number, step: number): string {
  return step >= 1 ? formatTime(t) : `${t.toFixed(1)}s`
}

export default function TimelineRuler({ duration, pxPerSec, onScrub }: TimelineRulerProps): React.JSX.Element {
  const step = niceTickStep(pxPerSec)
  const ticks: number[] = []
  // Guard against pathological tiny steps producing thousands of nodes.
  for (let t = 0; t <= duration + 1e-6 && ticks.length < 2000; t += step) {
    ticks.push(Number(t.toFixed(6)))
  }

  const beginScrub = (e: React.PointerEvent): void => {
    e.preventDefault()
    onScrub(e.clientX)
    const onMove = (ev: PointerEvent): void => onScrub(ev.clientX)
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  return (
    <div
      className="relative h-[22px] cursor-pointer border-b border-white/[0.06] bg-bg/35 select-none"
      onPointerDown={beginScrub}
    >
      {ticks.map((t) => {
        const left = timeToPx(t, pxPerSec)
        return (
          <div key={t} className="pointer-events-none absolute top-0 bottom-0" style={{ left: `${left}px` }}>
            <span className="absolute bottom-0 left-0 h-[6px] w-px bg-white/15" />
            <span className="absolute top-px left-1 text-[9px] whitespace-nowrap text-fg-dim tabular-nums">
              {tickLabel(t, step)}
            </span>
          </div>
        )
      })}
    </div>
  )
}
