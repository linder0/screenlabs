import { cn } from './cn'

export function Kbd({ className, ...props }: React.HTMLAttributes<HTMLElement>): React.JSX.Element {
  return (
    <kbd
      className={cn(
        'rounded-[5px] border border-border bg-panel-2 px-1.5 py-px text-[11px] font-[inherit]',
        className
      )}
      {...props}
    />
  )
}
