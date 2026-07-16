import { cn } from './cn'

/** Container for a row/grid of segmented buttons. */
export function SegmentGroup({
  className,
  ...props
}: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn('flex', className)} {...props} />
}

const ACTIVE = {
  subtle: 'bg-panel-2 text-accent',
  solid: 'bg-accent text-bg'
} as const

const IDLE = {
  subtle: 'text-fg-dim hover:bg-white/[0.05] hover:text-fg',
  solid: 'text-fg-dim enabled:hover:bg-white/[0.06] enabled:hover:text-fg'
} as const

export interface SegmentButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  active?: boolean
  /** `subtle` = tinted-accent active (tabs); `solid` = filled-accent active (mode switch). */
  variant?: keyof typeof ACTIVE
  icon?: React.ReactNode
}

/** A single segmented button: an icon stacked over an optional label. */
export function SegmentButton({
  active,
  variant = 'subtle',
  icon,
  children,
  className,
  ...props
}: SegmentButtonProps): React.JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'flex cursor-pointer flex-col items-center gap-1 rounded-[9px] border-none bg-transparent transition-[background-color,color] duration-100 disabled:cursor-default disabled:opacity-35',
        active ? ACTIVE[variant] : IDLE[variant],
        className
      )}
      {...props}
    >
      {icon}
      {children != null && <span>{children}</span>}
    </button>
  )
}
