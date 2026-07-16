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
        <span className="text-fg-dim tabular-nums">{format ? format(value) : value}</span>
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full accent-accent"
      />
    </label>
  )
}
