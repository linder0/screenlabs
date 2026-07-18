import { cn } from './cn'

export interface ToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  className?: string
}

/** Compact on/off switch with a high-contrast thumb and keyboard focus state. */
export function Toggle({ on, onChange, className }: ToggleProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={cn(
        'relative h-5 w-9 flex-shrink-0 cursor-pointer rounded-full border transition-[background-color,border-color,box-shadow] duration-200 ease-out outline-none',
        'focus-visible:ring-2 focus-visible:ring-accent/35 focus-visible:ring-offset-2 focus-visible:ring-offset-bg',
        on
          ? 'border-accent bg-accent shadow-[inset_0_0_0_1px_rgba(255,255,255,0.08)]'
          : 'border-white/10 bg-panel-2 hover:border-white/20',
        className
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 left-0.5 h-3.5 w-3.5 rounded-full shadow-[0_1px_3px_rgba(0,0,0,0.55)] transition-[transform,background-color] duration-200 ease-out',
          on ? 'translate-x-4 bg-bg' : 'translate-x-0 bg-fg-dim'
        )}
      />
    </button>
  )
}
