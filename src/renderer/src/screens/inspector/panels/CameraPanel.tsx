import type { StyleSettings, WebcamPosition, ZoomRegion } from '@/engine/types'
import { Button, Slider, cn } from '@/ui'
import { ChoiceGroup, Divider, Note, SectionHeading, ToggleRow, pct, type SetStyle } from '../primitives'

const WEBCAM_POSITIONS: { id: WebcamPosition; label: string }[] = [
  { id: 'tl', label: 'Top left' },
  { id: 'tr', label: 'Top right' },
  { id: 'bl', label: 'Bottom left' },
  { id: 'br', label: 'Bottom right' }
]

export interface CameraPanelProps {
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
  /** Whether any clip on the timeline has a webcam companion track. */
  hasWebcam: boolean
}

/** Auto-camera defaults plus per-zoom editing, the zoom list, and the webcam bubble. */
export function CameraPanel({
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
  onRedetectZooms,
  hasWebcam
}: CameraPanelProps): React.JSX.Element {
  const selectedZoom = zooms.find((z) => z.id === selectedZoomId) ?? null

  return (
    <section>
      <SectionHeading>Auto Camera</SectionHeading>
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

      <Divider>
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
      </Divider>
    </section>
  )
}
