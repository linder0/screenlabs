import { useState } from 'react'
import { ChoiceGroup, Divider, Note, SectionHeading, ToggleRow } from '../primitives'

const BG_AUDIO = ['Lo-Fi', 'Commercial', 'Electronic', 'Instrumental'] as const

/** Placeholder UI for microphone / system / background audio (not yet wired). */
export function AudioPanel(): React.JSX.Element {
  const [muteMic, setMuteMic] = useState(false)
  const [improveMic, setImproveMic] = useState(false)
  const [muteSystem, setMuteSystem] = useState(false)
  const [bgAudio, setBgAudio] = useState<string>('Lo-Fi')

  return (
    <section>
      <SectionHeading>Microphone</SectionHeading>
      <ToggleRow label="Mute microphone" on={muteMic} onChange={setMuteMic} />
      <ToggleRow
        className="mt-4"
        label="Improve microphone audio"
        desc="Reduce microphone recording noise and normalize volume."
        on={improveMic}
        onChange={setImproveMic}
      />

      <Divider>
        <SectionHeading>System audio</SectionHeading>
        <ToggleRow label="Mute system audio" on={muteSystem} onChange={setMuteSystem} />
      </Divider>

      <Divider>
        <SectionHeading>Background audio</SectionHeading>
        <ChoiceGroup value={bgAudio} onChange={setBgAudio} columns={2} options={BG_AUDIO} />
        <Note>Background music is mixed under your recording during export.</Note>
      </Divider>
    </section>
  )
}
