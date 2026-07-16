import type { StyleSettings, ZoomRegion } from '@/engine/types'
import { type TabId } from './InspectorTabs'
import type { SetStyle } from './primitives'
import { BackgroundPanel } from './panels/BackgroundPanel'
import { CursorPanel } from './panels/CursorPanel'
import { TranscriptPanel } from './panels/TranscriptPanel'
import { AudioPanel } from './panels/AudioPanel'
import { CameraPanel } from './panels/CameraPanel'
import { AnimationPanel } from './panels/AnimationPanel'

export { InspectorTabs } from './InspectorTabs'
export type { TabId } from './InspectorTabs'

export interface InspectorProps {
  tab: TabId
  style: StyleSettings
  onChange: (s: StyleSettings) => void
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

/** The right-hand properties panel: renders the active tab's panel inside a card. */
export default function Inspector({
  tab,
  style,
  onChange,
  duration,
  currentTime,
  onSeek,
  zooms,
  selectedZoomId,
  onSelectZoom,
  onUpdateZoom,
  onRemoveZoom,
  onRedetectZooms
}: InspectorProps): React.JSX.Element {
  const set: SetStyle = (key, value) => onChange({ ...style, [key]: value })

  return (
    <div className="my-5 mr-5 min-h-0 flex-1 overflow-y-auto rounded-xl bg-panel p-5">
      {tab === 'background' && <BackgroundPanel style={style} set={set} />}
      {tab === 'cursor' && <CursorPanel style={style} set={set} />}
      {tab === 'transcript' && <TranscriptPanel />}
      {tab === 'audio' && <AudioPanel />}
      {tab === 'camera' && (
        <CameraPanel
          style={style}
          set={set}
          duration={duration}
          currentTime={currentTime}
          onSeek={onSeek}
          zooms={zooms}
          selectedZoomId={selectedZoomId}
          onSelectZoom={onSelectZoom}
          onUpdateZoom={onUpdateZoom}
          onRemoveZoom={onRemoveZoom}
          onRedetectZooms={onRedetectZooms}
        />
      )}
      {tab === 'animation' && <AnimationPanel />}
    </div>
  )
}
