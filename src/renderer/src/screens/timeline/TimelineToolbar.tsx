import {
  MicIcon,
  RecordIcon,
  RedoIcon,
  ScissorsIcon,
  TrashIcon,
  UndoIcon,
  ZoomFitIcon,
  ZoomInIcon,
  ZoomOutIcon
} from '@/components/icons'
import { RangeInput } from '@/ui'
import { formatTime } from '@/util/format'
import { clamp } from '@/util/math'

interface TimelineToolbarProps {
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
  /** Horizontal timeline zoom (1 = fit whole timeline). */
  zoom: number
  minZoom: number
  maxZoom: number
  onZoom: (zoom: number) => void
}

const BTN =
  'flex h-7 w-7 flex-none items-center justify-center rounded-md text-fg-dim transition-colors hover:bg-panel-hover hover:text-fg disabled:cursor-default disabled:opacity-40 [&>svg]:block'
const DIVIDER = 'mx-1 h-4 w-px flex-none bg-border'

/**
 * CapCut-style action bar pinned above the timeline: history + clip edits on the
 * left, and the timeline zoom (fit / out / slider / in) on the right.
 */
export default function TimelineToolbar({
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
  zoom,
  minZoom,
  maxZoom,
  onZoom
}: TimelineToolbarProps): React.JSX.Element {
  const zoomBy = (factor: number): void => onZoom(clamp(zoom * factor, minZoom, maxZoom))

  return (
    <div className="flex h-9 flex-none items-center gap-0.5 border-b border-border bg-panel px-editor-edge">
      <button type="button" className={BTN} onClick={onUndo} disabled={!canUndo} title="Undo (⌘Z)" aria-label="Undo">
        <UndoIcon size={15} />
      </button>
      <button type="button" className={BTN} onClick={onRedo} disabled={!canRedo} title="Redo (⌘⇧Z)" aria-label="Redo">
        <RedoIcon size={15} />
      </button>

      <span className={DIVIDER} />

      <button
        type="button"
        className={BTN}
        onClick={onSplit}
        disabled={!canSplit}
        title="Split at playhead (S)"
        aria-label="Split at playhead"
      >
        <ScissorsIcon size={15} />
      </button>
      <button
        type="button"
        className={BTN}
        onClick={onDelete}
        disabled={!canDelete}
        title="Delete selected clip (⌫)"
        aria-label="Delete selected clip"
      >
        <TrashIcon size={15} />
      </button>

      <span className={DIVIDER} />

      <button
        type="button"
        className={BTN}
        onClick={onRecordClip}
        disabled={voiceoverRecording}
        title="Record another screen clip"
        aria-label="Record another screen clip"
      >
        <RecordIcon size={15} />
      </button>
      {voiceoverRecording ? (
        <button
          type="button"
          className="flex h-7 flex-none items-center gap-1.5 rounded-md bg-rec/15 px-2 text-[11px] font-medium text-rec transition-colors hover:bg-rec/25"
          onClick={onStopVoiceover}
          title="Stop voiceover recording"
          aria-label="Stop voiceover recording"
        >
          <span className="h-2.5 w-2.5 flex-none animate-pulse rounded-[2px] bg-rec" />
          <span className="tabular-nums">{formatTime(voiceoverElapsed)}</span>
        </button>
      ) : (
        <button
          type="button"
          className={BTN}
          onClick={onStartVoiceover}
          title="Record a voiceover at the playhead"
          aria-label="Record a voiceover at the playhead"
        >
          <MicIcon size={15} />
        </button>
      )}

      <div className="ml-auto flex items-center gap-1.5">
        <button
          type="button"
          className={BTN}
          onClick={() => onZoom(minZoom)}
          disabled={zoom <= minZoom + 1e-3}
          title="Zoom to fit timeline (⇧Z)"
          aria-label="Zoom to fit timeline"
        >
          <ZoomFitIcon size={15} />
        </button>
        <button
          type="button"
          className={BTN}
          onClick={() => zoomBy(1 / 1.4)}
          disabled={zoom <= minZoom + 1e-3}
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOutIcon size={15} />
        </button>
        <RangeInput
          aria-label="Timeline zoom"
          className="w-[120px]"
          min={minZoom}
          max={maxZoom}
          step={0.5}
          value={zoom}
          onChange={onZoom}
        />
        <button
          type="button"
          className={BTN}
          onClick={() => zoomBy(1.4)}
          disabled={zoom >= maxZoom - 1e-3}
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomInIcon size={15} />
        </button>
      </div>
    </div>
  )
}
