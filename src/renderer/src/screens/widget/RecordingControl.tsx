import { formatTime } from '@/util/format'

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
    <div className="widget widget-recording">
      <div className="rec-dot" />
      <span className="rec-time">{formatTime(elapsed)}</span>
      <div className="rec-spacer" />
      <button className="rec-btn stop" onClick={onStop} title="Stop">
        <span className="stop-square" />
      </button>
      <button className="rec-btn cancel" onClick={onCancel} title="Discard">
        ✕
      </button>
    </div>
  )
}
