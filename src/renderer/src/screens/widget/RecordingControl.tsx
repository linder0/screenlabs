import { formatTime } from '@/util/format'

const REC_BTN = 'flex h-[38px] w-[38px] cursor-pointer items-center justify-center rounded-full border-none text-white'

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
    <div className="m-2 flex h-[calc(100vh-16px)] items-center justify-center gap-2.5 rounded-2xl border border-white/[0.08] bg-glass-strong px-3.5 shadow-glass drag select-none backdrop-blur-[24px] [&_button]:no-drag">
      <div className="h-3 w-3 flex-shrink-0 animate-rec-pulse rounded-full bg-danger" />
      <span className="text-[18px] font-semibold text-white tabular-nums">{formatTime(elapsed)}</span>
      <div className="flex-1" />
      <button className={`${REC_BTN} bg-danger hover:bg-danger-hover`} onClick={onStop} title="Stop">
        <span className="h-[13px] w-[13px] rounded-[3px] bg-white" />
      </button>
      <button
        className={`${REC_BTN} bg-white/10 text-[13px] text-fg-dim hover:bg-white/[0.18] hover:text-fg`}
        onClick={onCancel}
        title="Discard"
      >
        ✕
      </button>
    </div>
  )
}
