import { cn } from './cn'

/** Small count/label pill. */
export function Badge({ className, ...props }: React.HTMLAttributes<HTMLSpanElement>): React.JSX.Element {
  return (
    <span
      className={cn(
        'inline-flex h-[18px] min-w-[20px] items-center justify-center rounded-[9px] bg-panel-2 px-1.5 text-[11px] text-fg-dim',
        className
      )}
      {...props}
    />
  )
}
