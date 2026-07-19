import type { StyleSettings, WebcamPosition } from '@/engine/types'
import { Slider } from '@/ui'
import { ChoiceGroup, Note, SectionHeading, ToggleRow, pct, type SetStyle } from '../primitives'

const WEBCAM_POSITIONS: { id: WebcamPosition; label: string }[] = [
  { id: 'tl', label: 'Top left' },
  { id: 'tr', label: 'Top right' },
  { id: 'bl', label: 'Bottom left' },
  { id: 'br', label: 'Bottom right' }
]

export interface CameraPanelProps {
  style: StyleSettings
  set: SetStyle
  /** Whether any clip on the timeline has a webcam companion track. */
  hasWebcam: boolean
}

/** The floating webcam bubble: visibility, corner, and size. */
export function CameraPanel({ style, set, hasWebcam }: CameraPanelProps): React.JSX.Element {
  return (
    <section>
      <SectionHeading>Webcam bubble</SectionHeading>
      {hasWebcam ? (
        <>
          <ToggleRow label="Show webcam" on={style.webcamEnabled} onChange={(on) => set('webcamEnabled', on)} />
          <div className="mt-4">
            <ChoiceGroup
              value={style.webcamPosition}
              onChange={(v) => set('webcamPosition', v)}
              options={WEBCAM_POSITIONS}
              columns={2}
            />
          </div>
          <div className="mt-4">
            <Slider
              label="Size"
              value={style.webcamSize}
              min={0.1}
              max={0.4}
              step={0.01}
              onChange={(v) => set('webcamSize', v)}
              format={pct}
            />
          </div>
        </>
      ) : (
        <Note className="mt-0">
          No webcam track in this project — enable the camera in the recorder widget before recording.
        </Note>
      )}
    </section>
  )
}
