import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from './cn'

const button = cva(
  'inline-flex items-center justify-center gap-2 font-semibold cursor-pointer select-none text-fg transition-[background-color,transform] duration-150 [&>svg]:block active:not-disabled:scale-[0.98] disabled:opacity-50 disabled:cursor-default',
  {
    variants: {
      variant: {
        primary: 'bg-accent text-bg hover:not-disabled:bg-accent-hover',
        secondary: 'bg-panel-2 hover:not-disabled:bg-panel-hover',
        ghost: 'bg-transparent border border-border text-fg-dim',
        danger: 'bg-transparent border border-danger/40 text-danger'
      },
      size: {
        md: 'rounded-[10px] px-[22px] py-3 text-sm',
        sm: 'rounded-lg px-[14px] py-[7px] text-[13px]',
        icon: 'rounded-[10px] w-11 py-2.5 text-[15px]'
      },
      fullWidth: { true: 'w-full' }
    },
    defaultVariants: { variant: 'secondary', size: 'md' }
  }
)

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof button> {}

export function Button({ className, variant, size, fullWidth, ...props }: ButtonProps): React.JSX.Element {
  return <button className={cn(button({ variant, size, fullWidth }), className)} {...props} />
}
