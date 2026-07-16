import { cn } from './cn'

/** A bordered surface container (the app's card/panel primitive). */
export function Panel({ className, ...props }: React.HTMLAttributes<HTMLDivElement>): React.JSX.Element {
  return <div className={cn('rounded-[14px] border border-border bg-panel', className)} {...props} />
}
