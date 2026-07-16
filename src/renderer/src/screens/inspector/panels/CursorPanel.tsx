import type { StyleSettings } from '@/engine/types'
import { Slider } from '@/ui'
import { Note, SectionHeading, type SetStyle } from '../primitives'

/** Cursor size control. */
export function CursorPanel({ style, set }: { style: StyleSettings; set: SetStyle }): React.JSX.Element {
  return (
    <section>
      <SectionHeading>Cursor</SectionHeading>
      <Slider
        label="Size"
        value={style.cursorSize}
        min={0.5}
        max={3}
        step={0.1}
        onChange={(v) => set('cursorSize', v)}
        format={(v) => `${v.toFixed(1)}×`}
      />
      <Note>The cursor is redrawn from recorded motion — smoothed, scaled with zoom, and shown crisp at any size.</Note>
    </section>
  )
}
