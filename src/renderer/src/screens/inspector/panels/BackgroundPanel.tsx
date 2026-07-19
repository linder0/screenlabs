import { BACKGROUNDS } from '@/engine/backgrounds'
import type { StyleSettings } from '@/engine/types'
import { Slider, cn } from '@/ui'
import { Divider, SectionHeading, pct, type SetStyle } from '../primitives'

const SWATCH =
  'h-6 w-6 cursor-pointer rounded-md shadow-[inset_0_0_0_1px_rgba(255,255,255,0.14)] transition-transform duration-100 hover:scale-110'
const SELECTED = 'ring-2 ring-accent ring-offset-1 ring-offset-bg'

/** Solid-color background picker plus the frame (padding / corners / shadow) controls. */
export function BackgroundPanel({ style, set }: { style: StyleSettings; set: SetStyle }): React.JSX.Element {
  const isCustom = style.background.startsWith('#')

  return (
    <section>
      <SectionHeading>Background color</SectionHeading>
      <div className="flex flex-wrap gap-1.5">
        {BACKGROUNDS.map((b) => (
          <button
            key={b.id}
            type="button"
            title={b.label}
            aria-label={b.label}
            className={cn(SWATCH, style.background === b.id && SELECTED)}
            style={{ background: b.color }}
            onClick={() => set('background', b.id)}
          />
        ))}
        <label
          title="Custom color"
          className={cn(SWATCH, 'relative block', isCustom && SELECTED)}
          style={{
            background: isCustom
              ? style.background
              : 'conic-gradient(#f87171, #facc15, #4ade80, #38bdf8, #a78bfa, #f87171)'
          }}
        >
          <input
            type="color"
            aria-label="Custom color"
            className="absolute inset-0 h-full w-full cursor-pointer opacity-0"
            value={isCustom ? style.background : '#4f46e5'}
            onChange={(e) => set('background', e.target.value)}
          />
        </label>
      </div>

      <Divider>
        <SectionHeading>Frame</SectionHeading>
        <Slider label="Padding" value={style.padding} min={0} max={0.2} step={0.005} onChange={(v) => set('padding', v)} format={pct} />
        <Slider label="Corner radius" value={style.cornerRadius} min={0} max={40} step={1} onChange={(v) => set('cornerRadius', v)} format={(v) => `${v}px`} />
        <Slider label="Shadow" value={style.shadow} min={0} max={1} step={0.05} onChange={(v) => set('shadow', v)} format={pct} />
      </Divider>
    </section>
  )
}
