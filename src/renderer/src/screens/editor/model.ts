import type { AssetRef, ClipDoc, LoadedAsset, TrackDoc } from '@shared/types'
import type { StyleSettings } from '@/engine/types'
import type { Sequence } from '@/engine/sequence'
import type { TimelineTrack } from '../timeline/Timeline'
import type { TimelineClip } from '../timeline/ClipsLane'

// --- Layout constants --------------------------------------------------------

/** Preview renders at a capped size; export always uses full output resolution. */
export const PREVIEW_MAX_W = 1400
export const PREVIEW_MAX_H = 760
/** The preview column never gives up more than this to the side panels. */
export const PREVIEW_MIN_COL_W = 460
export const TIMELINE_MIN_HEIGHT = 160
/** Default clip length for still images dropped on the timeline. */
export const IMAGE_CLIP_SEC = 4
/** Manual preview zoom bounds (output px -> css px scale). */
export const PREVIEW_MIN_ZOOM = 0.1
export const PREVIEW_MAX_ZOOM = 3
/** Shared class for the floating preview controls (transport + zoom), matching
 * the preview header's `Button size="sm"` pills so the chrome reads consistently. */
export const PREVIEW_CTRL_BTN = 'rounded-[9px] px-2.5 py-[7px]'
/** Seek step for arrow-key frame stepping (no fps in the model; 30 is a
 * comfortable editing granularity for screen recordings). */
export const FRAME_STEP_SEC = 1 / 30

// --- Editor document ---------------------------------------------------------

/** The undoable editor document: everything a user edit can change. */
export interface EditorDoc {
  style: StyleSettings
  tracks: TrackDoc[]
}

export type ExportState =
  | { phase: 'idle' }
  | { phase: 'running'; progress: number }
  | { phase: 'done'; path: string }

// --- Pure helpers ------------------------------------------------------------

export { clamp } from '@/util/math'

export { newClipId, newTrackId } from '@/engine/ids'

export const mainOf = (tracks: TrackDoc[]): TrackDoc => tracks.find((t) => t.kind === 'main') ?? tracks[0]

/** Whether the element is a text field or contenteditable, so editor shortcuts
 * defer to native text editing. */
export const isEditableTarget = (el: Element | null): boolean =>
  el instanceof HTMLInputElement ||
  el instanceof HTMLTextAreaElement ||
  (el instanceof HTMLElement && el.isContentEditable)

export const allClips = (tracks: TrackDoc[]): ClipDoc[] => tracks.flatMap((t) => t.clips)

/** Zooms are addressed globally as clipId::zoomId (split clips share zoom ids). */
export const zoomGid = (clipId: string, zoomId: string): string => `${clipId}::${zoomId}`
export const parseZoomGid = (g: string): [string, string] => {
  const i = g.indexOf('::')
  return [g.slice(0, i), g.slice(i + 2)]
}

/**
 * Build the timeline view-model: overlay tracks (top-to-bottom = front-to-back,
 * so reversed from document order) above the main track's ripple clips. Clips
 * whose asset is missing are dropped.
 */
export function toTimelineTracks(
  sequence: Sequence,
  tracks: TrackDoc[],
  assetsById: Map<string, LoadedAsset>
): TimelineTrack[] {
  const clipView = (doc: ClipDoc, offsetSec: number, durationSec: number): TimelineClip | null => {
    if (doc.text != null) {
      const label = doc.text.text.split('\n')[0] || 'Text'
      return {
        id: doc.id,
        name: label,
        kind: 'image',
        url: '',
        offsetSec,
        durationSec,
        inSec: doc.inSec,
        outSec: doc.outSec,
        width: 0,
        height: 0,
        hasAudio: false,
        assetDurationSec: 0,
        isText: true,
        accentColor: doc.text.color
      }
    }
    const asset = doc.assetId ? assetsById.get(doc.assetId) : undefined
    if (!asset) return null
    return {
      id: doc.id,
      name: asset.name,
      kind: asset.kind,
      url: asset.url,
      offsetSec,
      durationSec,
      inSec: doc.inSec,
      outSec: doc.outSec,
      width: asset.width,
      height: asset.height,
      hasAudio: asset.hasAudio,
      assetDurationSec: asset.durationSec
    }
  }
  const mainViews = sequence.clips
    .map((rt) => clipView(rt.doc, rt.offsetSec, rt.durationSec))
    .filter((c): c is TimelineClip => c !== null)
  // Overlay tracks render above the main track, newest on top.
  const overlayTracks = tracks
    .filter((t) => t.kind === 'overlay')
    .map((t) => ({
      id: t.id,
      name: t.name,
      kind: 'overlay' as const,
      hidden: t.hidden,
      muted: t.muted,
      locked: t.locked,
      clips: t.clips
        .map((c) => clipView(c, c.offsetSec ?? 0, Math.max(0, c.outSec - c.inSec)))
        .filter((c): c is TimelineClip => c !== null)
    }))
    .reverse()
  const main = mainOf(tracks)
  return [
    ...overlayTracks,
    { id: main.id, name: main.name, kind: 'main' as const, hidden: main.hidden, muted: main.muted, locked: main.locked, clips: mainViews }
  ]
}

/** Project a runtime asset down to its persisted reference. */
export const toRef = (a: LoadedAsset): AssetRef => ({
  id: a.id,
  kind: a.kind,
  name: a.name,
  folderId: a.folderId,
  source: a.source,
  storage: a.storage,
  captureId: a.captureId,
  width: a.width,
  height: a.height,
  durationSec: a.durationSec,
  hasAudio: a.hasAudio
})
