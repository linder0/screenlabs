import { cn } from './cn'

/** Square, borderless icon button (used in the editor header chrome). */
export function IconButton({
  className,
  ...props
}: React.ButtonHTMLAttributes<HTMLButtonElement>): React.JSX.Element {
  return (
    <button
      className={cn(
        'inline-flex h-9 w-9 items-center justify-center rounded-[9px] border-none bg-transparent text-fg cursor-pointer transition-colors duration-100 [&>svg]:block enabled:hover:bg-white/[0.09] enabled:hover:text-white disabled:opacity-40 disabled:cursor-default',
        className
      )}
      {...props}
    />
  )
}
