import type { AssetRef, ClipDoc, LoadedAsset, TrackDoc } from '@shared/types'
import type { StyleSettings } from '@/engine/types'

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

export const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export const newClipId = (): string => `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
export const newTrackId = (): string => `track-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

export const mainOf = (tracks: TrackDoc[]): TrackDoc => tracks.find((t) => t.kind === 'main') ?? tracks[0]

export const allClips = (tracks: TrackDoc[]): ClipDoc[] => tracks.flatMap((t) => t.clips)

/** Zooms are addressed globally as clipId::zoomId (split clips share zoom ids). */
export const zoomGid = (clipId: string, zoomId: string): string => `${clipId}::${zoomId}`
export const parseZoomGid = (g: string): [string, string] => {
  const i = g.indexOf('::')
  return [g.slice(0, i), g.slice(i + 2)]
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
