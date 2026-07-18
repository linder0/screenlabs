import type { StyleSettings } from '@/engine/types'
import { Toggle, cn } from '@/ui'

/** Applies a single style patch; shared by the style-editing panels. */
export type SetStyle = <K extends keyof StyleSettings>(key: K, value: StyleSettings[K]) => void

/** Formats a 0..1 ratio as a whole-number percentage. */
export const pct = (v: number): string => `${Math.round(v * 100)}%`

/** Muted caption text, shared by every panel. */
export const NOTE = 'text-[11px] leading-[1.6] text-fg-dim opacity-85'

/** Uppercase section heading. */
export function SectionHeading({
  children,
  className
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <h4 className={cn('mb-3 text-[11px] tracking-[0.08em] text-fg-dim uppercase', className)}>{children}</h4>
}

/** A caption paragraph, spaced below the preceding control. */
export function Note({
  children,
  className
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <p className={cn('mt-3', NOTE, className)}>{children}</p>
}

/** A form-field label (white, sits above its input). */
export function FieldLabel({
  children,
  className
}: {
  children: React.ReactNode
  className?: string
}): React.JSX.Element {
  return <label className={cn('mb-1.5 block text-[13px] text-fg', className)}>{children}</label>
}

/** A block separated from the content above it by a top divider. */
export function Divider({ children }: { children: React.ReactNode }): React.JSX.Element {
  return <div className="mt-5 border-t border-border pt-4">{children}</div>
}

export type ChoiceOption<T extends string> = T | { id: T; label: string }

const GRID_COLS = { 2: 'grid-cols-2', 3: 'grid-cols-3', 4: 'grid-cols-4' } as const

/** A single-select grid of pill buttons. */
export function ChoiceGroup<T extends string>({
  value,
  onChange,
  options,
  columns = 3
}: {
  value: T
  onChange: (value: T) => void
  options: readonly ChoiceOption<T>[]
  columns?: keyof typeof GRID_COLS
}): React.JSX.Element {
  return (
    <div className={cn('grid gap-editor-gap', GRID_COLS[columns])}>
      {options.map((option) => {
        const id = typeof option === 'string' ? option : option.id
        const label = typeof option === 'string' ? option : option.label
        return (
          <button
            key={id}
            type="button"
            onClick={() => onChange(id)}
            className={cn(
              'cursor-pointer rounded-lg border border-transparent bg-panel-2 px-2 py-2 text-[12px] text-fg-dim transition-colors hover:text-fg',
              value === id && 'border-accent text-fg'
            )}
          >
            {label}
          </button>
        )
      })}
    </div>
  )
}

/** A label (with optional description) paired with a right-aligned toggle. */
export function ToggleRow({
  label,
  desc,
  on,
  onChange,
  className
}: {
  label: string
  desc?: string
  on: boolean
  onChange: (on: boolean) => void
  className?: string
}): React.JSX.Element {
  return (
    <div className={cn('flex items-start justify-between gap-4', className)}>
      <div className="min-w-0">
        <div className="text-[13px] text-fg">{label}</div>
        {desc != null && <p className={cn('mt-1', NOTE)}>{desc}</p>}
      </div>
      <Toggle on={on} onChange={onChange} />
    </div>
  )
}
