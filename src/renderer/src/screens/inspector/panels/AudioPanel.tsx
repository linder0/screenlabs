import type { ClipDoc } from '@shared/types'
import type { StyleSettings } from '@/engine/types'
import { Slider } from '@/ui'
import { Divider, Note, SectionHeading, ToggleRow, pct, type SetStyle } from '../primitives'

/** Microphone / system audio mutes plus per-clip volume. */
export function AudioPanel({
  style,
  set,
  selectedClip,
  onSetClipVolume
}: {
  style: StyleSettings
  set: SetStyle
  selectedClip: ClipDoc | null
  onSetClipVolume: (clipId: string, volume: number) => void
}): React.JSX.Element {
  return (
    <section>
      <SectionHeading>Microphone</SectionHeading>
      <ToggleRow
        label="Mute microphone"
        desc="Silences the mic companion track in preview and export."
        on={style.muteMic}
        onChange={(on) => set('muteMic', on)}
      />

      <Divider>
        <SectionHeading>System audio</SectionHeading>
        <ToggleRow
          label="Mute system audio"
          desc="Silences audio captured with the screen recording."
          on={style.muteSystem}
          onChange={(on) => set('muteSystem', on)}
        />
      </Divider>

      <Divider>
        <SectionHeading>Selected clip</SectionHeading>
        {selectedClip ? (
          <Slider
            label="Clip volume"
            value={selectedClip.volume ?? 1}
            min={0}
            max={1}
            step={0.05}
            onChange={(v) => onSetClipVolume(selectedClip.id, v)}
            format={pct}
          />
        ) : (
          <Note className="mt-0">Select a clip on the timeline to adjust its volume.</Note>
        )}
      </Divider>
    </section>
  )
}
