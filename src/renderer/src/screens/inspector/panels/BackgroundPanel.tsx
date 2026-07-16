import { BACKGROUNDS, backgroundCss } from '@/engine/backgrounds'
import type { StyleSettings } from '@/engine/types'
import { Slider, cn } from '@/ui'
import { Divider, SectionHeading, pct, type SetStyle } from '../primitives'

/** Background swatch picker plus the frame (padding / corners / shadow) controls. */
export function BackgroundPanel({ style, set }: { style: StyleSettings; set: SetStyle }): React.JSX.Element {
  return (
    <section>
      <SectionHeading>Background</SectionHeading>
      <div className="flex flex-wrap gap-2">
        {BACKGROUNDS.map((b) => (
          <button
            key={b.id}
            title={b.label}
            className={cn(
              'h-10 w-10 cursor-pointer rounded-[10px] border-2 border-transparent',
              style.background === b.id && 'border-white shadow-[0_0_0_2px_#7c5cff]'
            )}
            style={{ background: backgroundCss(b.id) }}
            onClick={() => set('background', b.id)}
          />
        ))}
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
