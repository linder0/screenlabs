import { formatTime } from '@/util/format'
import { WIDGET_GLASS } from './chrome'
import { cn } from '@/ui'

/**
 * The floating "island" shown while a capture is running: a compact pill with
 * a pulsing indicator, the elapsed time, and stop/discard controls.
 */
export default function RecordingControl({
  elapsed,
  onStop,
  onCancel
}: {
  elapsed: number
  onStop: () => void
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div className={cn(WIDGET_GLASS, 'flex h-12 items-center gap-3 rounded-full py-0 pr-1.5 pl-4')}>
      <span className="relative flex h-2.5 w-2.5 flex-shrink-0">
        <span className="absolute inset-0 animate-ping rounded-full bg-rec opacity-50" />
        <span className="relative h-2.5 w-2.5 rounded-full bg-rec" />
      </span>
      <span className="min-w-[46px] text-[14px] font-semibold text-white tabular-nums">
        {formatTime(elapsed)}
      </span>
      <div className="h-5 w-px flex-shrink-0 bg-white/10" />
      <button
        className="group flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-none bg-rec transition-colors duration-100 hover:bg-rec-hover"
        onClick={onStop}
        title="Stop recording (⌘⇧2)"
        aria-label="Stop recording"
      >
        <span className="h-3 w-3 rounded-[2.5px] bg-white transition-transform duration-100 group-hover:scale-110" />
      </button>
      <button
        className="flex h-9 w-9 flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-none bg-white/[0.07] text-[13px] text-fg-dim transition-colors duration-100 hover:bg-white/[0.14] hover:text-fg"
        onClick={onCancel}
        title="Discard recording"
        aria-label="Discard recording"
      >
        ✕
      </button>
    </div>
  )
}
