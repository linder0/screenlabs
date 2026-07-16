import { WIDGET_BASE, WIDGET_GLASS } from './chrome'
import { cn } from '@/ui'

export default function WidgetCountdown({
  count,
  onCancel
}: {
  count: number
  onCancel: () => void
}): React.JSX.Element {
  return (
    <div className={cn(WIDGET_BASE, 'flex-col gap-2.5')}>
      <div
        className={cn(
          WIDGET_GLASS,
          'flex h-[120px] w-[120px] items-center justify-center rounded-[28px] text-[54px] font-bold text-white'
        )}
      >
        {count === 0 ? 'Go' : count}
      </div>
      <button
        className="cursor-pointer rounded-lg border-none bg-glass-dim px-3.5 py-[5px] text-[12px] text-fg-dim"
        onClick={onCancel}
      >
        Cancel
      </button>
    </div>
  )
}
