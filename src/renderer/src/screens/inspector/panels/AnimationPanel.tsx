import { useState } from 'react'
import { cn } from '@/ui'
import { ChoiceGroup, Divider, FieldLabel, NOTE, Note, SectionHeading } from '../primitives'

const SCREEN_STYLES = ['Focused', 'Smooth'] as const
const CURSOR_STYLES = ['Smooth', 'Medium', 'Rapid', 'None'] as const

type ScreenStyle = (typeof SCREEN_STYLES)[number]
type CursorStyle = (typeof CURSOR_STYLES)[number]

/** Placeholder UI for screen/cursor animation and motion blur (not yet wired). */
export function AnimationPanel(): React.JSX.Element {
  const [screenAnim, setScreenAnim] = useState<ScreenStyle>('Focused')
  const [cursorAnim, setCursorAnim] = useState<CursorStyle>('Smooth')
  const [motionBlur, setMotionBlur] = useState(0.6)

  return (
    <section>
      <SectionHeading>Screen animation style</SectionHeading>
      <ChoiceGroup value={screenAnim} onChange={setScreenAnim} columns={2} options={SCREEN_STYLES} />
      <Note>Animation stabilizes quickly, making it easier to follow and read the content.</Note>

      <SectionHeading className="mt-6">Cursor animation style</SectionHeading>
      <ChoiceGroup value={cursorAnim} onChange={setCursorAnim} columns={4} options={CURSOR_STYLES} />

      <Divider>
        <FieldLabel>Motion blur</FieldLabel>
        <p className={cn('mb-2.5', NOTE)}>
          While the cursor or screen is moving, a cinematic motion-blur effect is applied.
        </p>
        <input
          type="range"
          min={0}
          max={1}
          step={0.05}
          value={motionBlur}
          onChange={(e) => setMotionBlur(Number(e.target.value))}
          className="w-full accent-accent"
        />
      </Divider>
    </section>
  )
}
