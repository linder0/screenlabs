import { cn } from './cn'

/** Determinate progress bar. `value` is 0..1. */
export function ProgressBar({ value, className }: { value: number; className?: string }): React.JSX.Element {
  return (
    <div className={cn('h-2 w-full overflow-hidden rounded bg-panel-2', className)}>
      <div
        className="h-full bg-gradient-to-r from-accent to-accent-2 transition-[width] duration-150"
        style={{ width: `${Math.round(value * 100)}%` }}
      />
    </div>
  )
}
