import { timeToPx } from './geometry'

interface PlayheadProps {
  currentTime: number
  pxPerSec: number
  /** Map a pointer clientX to a seek (parent knows the content origin). */
  onScrub: (clientX: number) => void
}

/**
 * The single playhead spanning ruler + lanes. Positioned purely from time so it
 * always lines up with the ruler; dragging the handle scrubs via the parent.
 */
export default function Playhead({ currentTime, pxPerSec, onScrub }: PlayheadProps): React.JSX.Element {
  const beginDrag = (e: React.PointerEvent): void => {
    e.stopPropagation()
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
      className="pointer-events-none absolute top-0 bottom-0 z-[5] w-0"
      style={{ left: `${timeToPx(currentTime, pxPerSec)}px` }}
    >
      <div
        className="pointer-events-auto absolute top-0 left-[-6px] h-3 w-3 cursor-ew-resize rounded-[3px] bg-accent"
        onPointerDown={beginDrag}
      />
      <div className="absolute top-0 bottom-0 left-[-1px] w-0.5 bg-accent" />
    </div>
  )
}
