import type { StyleSettings } from '@/engine/types'
import { Slider } from '@/ui'
import { Note, SectionHeading, ToggleRow, type SetStyle } from '../primitives'

/** Cursor visibility + size controls. */
export function CursorPanel({ style, set }: { style: StyleSettings; set: SetStyle }): React.JSX.Element {
  return (
    <section>
      <SectionHeading>Cursor</SectionHeading>
      <ToggleRow label="Show cursor" on={style.showCursor} onChange={(on) => set('showCursor', on)} />
      <div className="mt-4">
        <Slider
          label="Size"
          value={style.cursorSize}
          min={0.5}
          max={3}
          step={0.1}
          onChange={(v) => set('cursorSize', v)}
          format={(v) => `${v.toFixed(1)}×`}
        />
      </div>
      <Note>The cursor is redrawn from recorded motion — smoothed, scaled with zoom, and shown crisp at any size.</Note>
    </section>
  )
}
