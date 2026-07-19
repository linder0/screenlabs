import type { ClipDoc } from '@shared/types'
import type { StyleSettings, ZoomRegion } from '@/engine/types'
import type { AiController } from '@/util/useAi'
import { type TabId } from './InspectorTabs'
import type { SetStyle } from './primitives'
import { BackgroundPanel } from './panels/BackgroundPanel'
import { CursorPanel } from './panels/CursorPanel'
import { TranscriptPanel } from './panels/TranscriptPanel'
import { AudioPanel } from './panels/AudioPanel'
import { CameraPanel } from './panels/CameraPanel'
import { ElementPanel } from './panels/ElementPanel'
import { AiPanel } from './panels/AiPanel'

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
  selectedClip: ClipDoc | null
  onSetClipVolume: (clipId: string, volume: number) => void
  onPatchClip: (clipId: string, fn: (c: ClipDoc) => ClipDoc) => void
  hasWebcam: boolean
  ai: AiController
}

/** The right-hand properties pane for the active inspector tab. */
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
  onRedetectZooms,
  selectedClip,
  onSetClipVolume,
  onPatchClip,
  hasWebcam,
  ai
}: InspectorProps): React.JSX.Element {
  const set: SetStyle = (key, value) => onChange({ ...style, [key]: value })

  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-editor-edge py-editor-edge">
      {tab === 'background' && <BackgroundPanel style={style} set={set} />}
      {tab === 'cursor' && (
        <CursorPanel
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
      {tab === 'camera' && <CameraPanel style={style} set={set} hasWebcam={hasWebcam} />}
      {tab === 'audio' && (
        <AudioPanel style={style} set={set} selectedClip={selectedClip} onSetClipVolume={onSetClipVolume} />
      )}
      {tab === 'element' && <ElementPanel clip={selectedClip} onPatchClip={onPatchClip} />}
      {tab === 'transcript' && <TranscriptPanel ai={ai} currentTime={currentTime} onSeek={onSeek} />}
      {tab === 'ai' && <AiPanel ai={ai} />}
    </div>
  )
}
