import type { ZoomRegion } from '@/engine/types'
import Timeline, { type TimelineTrack } from '../timeline/Timeline'
import TimelineToolbar from '../timeline/TimelineToolbar'

const TIMELINE_ZOOM_MIN = 1
const TIMELINE_ZOOM_MAX = 30

export interface TimelinePaneProps {
  height: number
  onStartResize: (e: React.PointerEvent<HTMLDivElement>) => void
  onResizeMove: (e: React.PointerEvent<HTMLDivElement>) => void
  onEndResize: (e: React.PointerEvent<HTMLDivElement>) => void
  // Toolbar.
  onSplit: () => void
  canSplit: boolean
  onDelete: () => void
  canDelete: boolean
  onUndo: () => void
  canUndo: boolean
  onRedo: () => void
  canRedo: boolean
  /** Open the recorder widget to append another screen clip. */
  onRecordClip: () => void
  voiceoverRecording: boolean
  voiceoverElapsed: number
  onStartVoiceover: () => void
  onStopVoiceover: () => void
  timelineZoom: number
  onTimelineZoom: (zoom: number) => void
  // Timeline body.
  duration: number
  currentTime: number
  playing: boolean
  onSeek: (t: number) => void
  ready: boolean
  tracks: TimelineTrack[]
  selectedClipIds: string[]
  onSelectClip: (id: string, additive?: boolean) => void
  onSelectClips: (ids: string[]) => void
  onMoveClip: (trackId: string, id: string, offsetSec: number) => void
  onTrimClip: (trackId: string, id: string, edge: 'in' | 'out', value: number) => void
  onDropAsset: (trackId: string, assetId: string, atSec: number) => void
  onReparent: (clipId: string, targetTrackId: string, atSec: number) => void
  onToggleTrack: (trackId: string, field: 'hidden' | 'muted' | 'locked') => void
  onAddTrack: () => void
  onRemoveTrack: (trackId: string) => void
  onReorderTrack: (trackId: string, targetTrackId: string, position: 'before' | 'after') => void
  zooms: ZoomRegion[]
  selectedZoomId: string | null
  onSelectZoom: (id: string | null) => void
  onChangeZoom: (id: string, patch: Partial<ZoomRegion>) => void
  onAddZoom: (start: number) => void
  onRemoveZoom: (id: string) => void
}

/** The bottom timeline region: the drag-to-resize handle, the action toolbar,
 * and the zoomable timeline itself. */
export default function TimelinePane({
  height,
  onStartResize,
  onResizeMove,
  onEndResize,
  onSplit,
  canSplit,
  onDelete,
  canDelete,
  onUndo,
  canUndo,
  onRedo,
  canRedo,
  onRecordClip,
  voiceoverRecording,
  voiceoverElapsed,
  onStartVoiceover,
  onStopVoiceover,
  timelineZoom,
  onTimelineZoom,
  duration,
  currentTime,
  playing,
  onSeek,
  ready,
  tracks,
  selectedClipIds,
  onSelectClip,
  onSelectClips,
  onMoveClip,
  onTrimClip,
  onDropAsset,
  onReparent,
  onToggleTrack,
  onAddTrack,
  onRemoveTrack,
  onReorderTrack,
  zooms,
  selectedZoomId,
  onSelectZoom,
  onChangeZoom,
  onAddZoom,
  onRemoveZoom
}: TimelinePaneProps): React.JSX.Element {
  return (
    <>
      <div
        role="separator"
        aria-label="Resize timeline"
        aria-orientation="horizontal"
        className="group relative z-20 h-editor-gutter flex-none cursor-row-resize touch-none"
        onPointerDown={onStartResize}
        onPointerMove={onResizeMove}
        onPointerUp={onEndResize}
        onPointerCancel={onEndResize}
        title="Drag to resize timeline"
      >
        <div className="absolute inset-x-0 bottom-0 h-px bg-border transition-colors group-hover:bg-accent" />
      </div>

      <div
        className="relative flex min-h-0 flex-none flex-col overflow-hidden"
        style={{ height: `${height}px` }}
      >
        <TimelineToolbar
          onSplit={onSplit}
          canSplit={canSplit}
          onDelete={onDelete}
          canDelete={canDelete}
          onUndo={onUndo}
          canUndo={canUndo}
          onRedo={onRedo}
          canRedo={canRedo}
          onRecordClip={onRecordClip}
          voiceoverRecording={voiceoverRecording}
          voiceoverElapsed={voiceoverElapsed}
          onStartVoiceover={onStartVoiceover}
          onStopVoiceover={onStopVoiceover}
          zoom={timelineZoom}
          minZoom={TIMELINE_ZOOM_MIN}
          maxZoom={TIMELINE_ZOOM_MAX}
          onZoom={onTimelineZoom}
        />
        <Timeline
          duration={duration}
          currentTime={currentTime}
          playing={playing}
          onSeek={onSeek}
          zoom={timelineZoom}
          onZoomChange={onTimelineZoom}
          minZoom={TIMELINE_ZOOM_MIN}
          maxZoom={TIMELINE_ZOOM_MAX}
          ready={ready}
          tracks={tracks}
          selectedClipIds={selectedClipIds}
          onSelectClip={onSelectClip}
          onSelectClips={onSelectClips}
          onMoveClip={onMoveClip}
          onTrimClip={onTrimClip}
          onDropAsset={onDropAsset}
          onReparent={onReparent}
          onToggleTrack={onToggleTrack}
          onAddTrack={onAddTrack}
          onRemoveTrack={onRemoveTrack}
          onReorderTrack={onReorderTrack}
          zooms={zooms}
          selectedZoomId={selectedZoomId}
          onSelectZoom={onSelectZoom}
          onChangeZoom={onChangeZoom}
          onAddZoom={onAddZoom}
          onRemoveZoom={onRemoveZoom}
        />
      </div>
    </>
  )
}
