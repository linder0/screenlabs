import { cn } from './cn'

export function Spinner({ className }: { className?: string }): React.JSX.Element {
  return (
    <div
      className={cn(
        'h-[34px] w-[34px] animate-spin rounded-full border-[3px] border-border border-t-accent [animation-duration:0.8s]',
        className
      )}
    />
  )
}
