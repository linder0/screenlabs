import type { InputHTMLAttributes } from 'react'
import { cn } from './cn'

export interface RangeInputProps
  extends Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'min' | 'max' | 'step' | 'onChange'> {
  value: number
  min: number
  max: number
  step: number
  onChange: (value: number) => void
}

/** Styled range input shared by compact and labeled sliders. */
export function RangeInput({
  value,
  min,
  max,
  step,
  onChange,
  className,
  style,
  ...props
}: RangeInputProps): React.JSX.Element {
  const fill = max === min ? 0 : Math.min(100, Math.max(0, ((value - min) / (max - min)) * 100))

  return (
    <span
      className={cn('relative block h-5 w-full', props.disabled && 'opacity-40', className)}
      style={style}
    >
      <span className="pointer-events-none absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2 overflow-hidden rounded-full bg-panel-hover">
        <span className="block h-full bg-accent" style={{ width: `${fill}%` }} />
      </span>
      <input
        {...props}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className={cn(
          'absolute inset-0 h-5 w-full cursor-pointer appearance-none bg-transparent outline-none disabled:cursor-not-allowed',
          '[&::-webkit-slider-runnable-track]:h-0.5 [&::-webkit-slider-runnable-track]:bg-transparent',
          '[&::-webkit-slider-thumb]:-mt-[6px] [&::-webkit-slider-thumb]:h-3.5 [&::-webkit-slider-thumb]:w-3.5 [&::-webkit-slider-thumb]:appearance-none',
          '[&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-bg [&::-webkit-slider-thumb]:bg-accent',
          '[&::-webkit-slider-thumb]:shadow-[0_1px_4px_rgba(0,0,0,0.65)] [&::-webkit-slider-thumb]:transition-transform',
          'hover:[&::-webkit-slider-thumb]:scale-110 focus-visible:[&::-webkit-slider-thumb]:ring-2 focus-visible:[&::-webkit-slider-thumb]:ring-accent/35'
        )}
      />
    </span>
  )
}

interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  format?: (v: number) => string
}

/** Labeled range input with a live formatted value. */
export function Slider({ label, value, min, max, step, onChange, format }: SliderProps): React.JSX.Element {
  return (
    <label className="mb-3.5 block">
      <span className="mb-1 flex justify-between text-[13px] text-fg">
        {label}
        <span className="rounded-md bg-panel-2 px-1.5 py-0.5 text-[11px] text-fg-dim tabular-nums">
          {format ? format(value) : value}
        </span>
      </span>
      <RangeInput
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={onChange}
      />
    </label>
  )
}
