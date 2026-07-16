export default function WidgetCountdown({
  count,
  onCancel
}: {
  count: number
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div className="widget widget-countdown">
      <div className="count-number">{count === 0 ? 'Go' : count}</div>
      <button className="count-cancel" onClick={onCancel}>
        Cancel
      </button>
    </div>
  )
}
