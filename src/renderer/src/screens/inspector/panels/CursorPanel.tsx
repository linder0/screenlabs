import { useState } from 'react'
import type { StyleSettings, ZoomRegion } from '@/engine/types'
import { Button, RangeInput, Slider, cn } from '@/ui'
import { ChoiceGroup, Divider, FieldLabel, NOTE, Note, SectionHeading, ToggleRow, pct, type SetStyle } from '../primitives'

const SCREEN_STYLES = ['Focused', 'Smooth'] as const
const CURSOR_STYLES = ['Smooth', 'Medium', 'Rapid', 'None'] as const

type ScreenStyle = (typeof SCREEN_STYLES)[number]
type CursorStyle = (typeof CURSOR_STYLES)[number]

export interface CursorPanelProps {
  style: StyleSettings
  set: SetStyle
  duration: number
  currentTime: number
  onSeek: (t: number) => void
  zooms: ZoomRegion[]
  selectedZoomId: string | null
  onSelectZoom: (id: string | null) => void
  onUpdateZoom: (id: string, patch: Partial<ZoomRegion>) => void
  onRemoveZoom: (id: string) => void
  onRedetectZooms: () => void
}

/**
 * The merged motion panel: cursor, keyboard tracking, screen animation, and
 * the auto-camera zoom editor. (Animation style + motion blur are placeholder
 * UI, not yet wired into the engine.)
 */
export function CursorPanel({
  style,
  set,
  duration,
  currentTime,
  onSeek,
  zooms,
  selectedZoomId,
  onSelectZoom,
  onUpdateZoom,
  onRemoveZoom,
  onRedetectZooms
}: CursorPanelProps): React.JSX.Element {
  const [screenAnim, setScreenAnim] = useState<ScreenStyle>('Focused')
  const [cursorAnim, setCursorAnim] = useState<CursorStyle>('Smooth')
  const [motionBlur, setMotionBlur] = useState(0.6)

  const selectedZoom = zooms.find((z) => z.id === selectedZoomId) ?? null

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
      <div className="mt-4">
        <FieldLabel>Cursor animation style</FieldLabel>
        <ChoiceGroup value={cursorAnim} onChange={setCursorAnim} columns={4} options={CURSOR_STYLES} />
      </div>
      <Note>The cursor is redrawn from recorded motion — smoothed, scaled with zoom, and shown crisp at any size.</Note>

      <Divider>
        <SectionHeading>Keyboard</SectionHeading>
        <ToggleRow
          label="Show keystrokes"
          desc="Displays typed keys and shortcuts as an overlay pill at the bottom of the video."
          on={style.showKeystrokes}
          onChange={(on) => set('showKeystrokes', on)}
        />
        <Note>Recordings made before keyboard tracking only store key timing, so nothing is shown for them.</Note>
      </Divider>

      <Divider>
        <SectionHeading>Screen animation</SectionHeading>
        <ChoiceGroup value={screenAnim} onChange={setScreenAnim} columns={2} options={SCREEN_STYLES} />
        <Note>Animation stabilizes quickly, making it easier to follow and read the content.</Note>
        <div className="mt-4">
          <FieldLabel>Motion blur</FieldLabel>
          <p className={cn('mb-2.5', NOTE)}>
            While the cursor or screen is moving, a cinematic motion-blur effect is applied.
          </p>
          <RangeInput aria-label="Motion blur" min={0} max={1} step={0.05} value={motionBlur} onChange={setMotionBlur} />
        </div>
      </Divider>

      <Divider>
        <SectionHeading>Zoom</SectionHeading>
        <Slider label="Default zoom level" value={style.zoomIntensity} min={0} max={1} step={0.05} onChange={(v) => set('zoomIntensity', v)} format={pct} />
        <Note>Sets the level used for detected and newly added zooms.</Note>
        <Button variant="ghost" fullWidth className="mt-3" onClick={onRedetectZooms}>
          Re-detect zooms from clicks
        </Button>

        {selectedZoom ? (
          <div className="mt-5 rounded-[10px] border border-border bg-panel-2 p-3.5">
            <SectionHeading>Selected zoom</SectionHeading>
            <Slider
              label="Zoom level"
              value={selectedZoom.zoom}
              min={1}
              max={4}
              step={0.1}
              onChange={(v) => onUpdateZoom(selectedZoom.id, { zoom: v })}
              format={(v) => `${v.toFixed(1)}×`}
            />
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[12px] text-fg-dim tabular-nums">
              <span>
                {selectedZoom.start.toFixed(1)}s – {Math.min(selectedZoom.end, duration).toFixed(1)}s
              </span>
              <Button variant="danger" onClick={() => onRemoveZoom(selectedZoom.id)}>
                Remove
              </Button>
            </div>
            <Note>Click the preview to set where this zoom points.</Note>
          </div>
        ) : (
          <Note>Select a zoom on the timeline, or double-click the timeline to add one.</Note>
        )}

        <div className="mt-5 mb-2 text-[12px] text-fg-dim">
          {zooms.length} zoom{zooms.length === 1 ? '' : 's'}
        </div>
        <div className="flex flex-col gap-1">
          {zooms.length === 0 && (
            <div className="text-[12px] leading-[1.6] text-fg-dim">No zooms yet — double-click the timeline to add one.</div>
          )}
          {[...zooms]
            .sort((a, b) => a.start - b.start)
            .map((z, i) => {
              const active = currentTime >= z.start && currentTime <= z.end
              const selected = z.id === selectedZoomId
              return (
                <button
                  key={z.id}
                  className={cn(
                    'flex cursor-pointer items-center gap-2 rounded-lg border border-transparent bg-panel-2 px-2.5 py-2 text-left text-[12px] text-fg hover:border-border',
                    active && 'border-accent bg-accent/[0.14]',
                    selected && 'border-accent bg-accent/20'
                  )}
                  onClick={() => {
                    onSelectZoom(z.id)
                    onSeek(z.start)
                  }}
                >
                  <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-accent text-[11px] text-bg">
                    {i + 1}
                  </span>
                  <span className="flex-1 tabular-nums">
                    {z.start.toFixed(1)}s – {Math.min(z.end, duration).toFixed(1)}s
                  </span>
                  <span className="text-[11px] text-fg-dim">
                    {z.zoom.toFixed(1)}×{z.auto ? '' : ' · manual'}
                  </span>
                </button>
              )
            })}
        </div>
      </Divider>
    </section>
  )
}
