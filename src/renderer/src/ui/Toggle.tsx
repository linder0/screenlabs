import { cn } from './cn'

export interface ToggleProps {
  on: boolean
  onChange: (on: boolean) => void
  className?: string
}

/** A small on/off switch. */
export function Toggle({ on, onChange, className }: ToggleProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      onClick={() => onChange(!on)}
      className={cn(
        'relative h-6 w-11 flex-shrink-0 cursor-pointer rounded-full transition-colors duration-150',
        on ? 'bg-accent' : 'bg-panel-hover',
        className
      )}
    >
      <span
        className={cn(
          'absolute top-0.5 h-5 w-5 rounded-full transition-transform duration-150',
          on ? 'translate-x-[22px] bg-bg' : 'translate-x-0.5 bg-white'
        )}
      />
    </button>
  )
}
