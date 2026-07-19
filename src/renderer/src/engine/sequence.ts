import type { ClipDoc, LoadedAsset, OverlayTransform, TextContent, TrackDoc } from '@shared/types'
import { analyzeEvents, type AttentionSegment } from './analyzer'
import { planCameraFromRegions, type CameraPlan } from './camera'
import { buildCursorTrack, type CursorTrack } from './cursor'
import { buildKeystrokeTrack, type KeystrokeTrack } from './keystrokes'
import type { SceneFrame, ZoomRegion } from './types'

/**
 * The multi-track project engine. The main track lays clips end-to-end and
 * drives the camera/cursor via evaluate(t); overlay tracks free-position clips
 * that composite above the scene. Everything stays late-bound: the sequence is
 * a pure function of (track docs, assets, per-asset analysis).
 */

export const DEFAULT_OVERLAY_TRANSFORM: OverlayTransform = { cx: 0.5, cy: 0.5, scale: 0.35 }

/** Zoom-independent analysis of a recording asset (expensive; memoize per asset). */
export interface AssetAnalysis {
  segments: AttentionSegment[]
  cursor: CursorTrack
  keystrokes: KeystrokeTrack
}

export function analyzeAsset(asset: LoadedAsset): AssetAnalysis | null {
  if (asset.kind !== 'recording' || asset.events.length === 0) return null
  return {
    segments: analyzeEvents(asset.events, asset.durationSec),
    cursor: buildCursorTrack(asset.events, asset.durationSec),
    keystrokes: buildKeystrokeTrack(asset.events)
  }
}

export interface ClipRuntime {
  doc: ClipDoc
  asset: LoadedAsset
  /** Global start time of the clip on the timeline. */
  offsetSec: number
  /** Trimmed length (outSec - inSec). */
  durationSec: number
  camera: CameraPlan
  cursor: CursorTrack | null
  keystrokes: KeystrokeTrack | null
}

export interface ClipHit {
  clip: ClipRuntime
  /** Seconds into the clip (0..durationSec). */
  localT: number
  /** Seconds within the source asset (inSec + localT). */
  sourceT: number
}

/** A free-positioned clip on an overlay track. Either a media element (with an
 * `asset`) or a text element (with `text` and no asset). */
export interface OverlayRuntime {
  doc: ClipDoc
  /** Media source. Undefined for text overlays. */
  asset?: LoadedAsset
  /** Text content. Present only for text overlays. */
  text?: TextContent
  track: TrackDoc
  offsetSec: number
  durationSec: number
  transform: OverlayTransform
}

export interface OverlayHit {
  overlay: OverlayRuntime
  /** Seconds within the source asset. */
  sourceT: number
}

export interface Sequence {
  durationSec: number
  /** Main-track clips (rippled end-to-end). */
  clips: ClipRuntime[]
  /** Overlay-track clips (visible tracks only, in track order). */
  overlays: OverlayRuntime[]
  mainHidden: boolean
  mainMuted: boolean
  clipAt(t: number): ClipHit | null
  clipById(id: string): ClipRuntime | null
  /** Overlays active at t (hidden tracks excluded). */
  overlaysAt(t: number): OverlayHit[]
  evaluate(t: number): SceneFrame
}

const EMPTY_FRAME: SceneFrame = {
  camera: { cx: 0.5, cy: 0.5, zoom: 1 },
  cursor: { x: 0.5, y: 0.5, visible: false, pressed: false },
  ripples: [],
  keystrokes: null
}

/** Zoom regions relevant to a clip's trimmed window (kept in source time). */
function clipZooms(clip: ClipDoc): ZoomRegion[] {
  return clip.zooms
    .filter((z) => z.end > clip.inSec && z.start < clip.outSec)
    .map((z) => ({
      ...z,
      start: Math.max(z.start, clip.inSec),
      end: Math.min(z.end, clip.outSec)
    }))
}

export function buildSequence(
  tracks: TrackDoc[],
  assetsById: Map<string, LoadedAsset>,
  analyses: Map<string, AssetAnalysis | null>
): Sequence {
  const main = tracks.find((t) => t.kind === 'main') ?? tracks[0]
  const runtimes: ClipRuntime[] = []
  let offset = 0
  for (const doc of main?.clips ?? []) {
    const asset = doc.assetId ? assetsById.get(doc.assetId) : undefined
    if (!asset) continue
    const durationSec = Math.max(0, doc.outSec - doc.inSec)
    if (durationSec <= 0) continue
    runtimes.push({
      doc,
      asset,
      offsetSec: offset,
      durationSec,
      // The camera plans over source time; outSec bounds the zoom-out check.
      camera: planCameraFromRegions(clipZooms(doc), doc.outSec),
      cursor: analyses.get(asset.id)?.cursor ?? null,
      keystrokes: analyses.get(asset.id)?.keystrokes ?? null
    })
    offset += durationSec
  }

  const overlays: OverlayRuntime[] = []
  for (const track of tracks) {
    if (track.kind !== 'overlay') continue
    for (const doc of track.clips) {
      const clipDur = Math.max(0, doc.outSec - doc.inSec)
      if (clipDur <= 0) continue
      if (doc.text != null) {
        // Text overlay: no media asset; content drives the draw.
        overlays.push({
          doc,
          text: doc.text,
          track,
          offsetSec: Math.max(0, doc.offsetSec ?? 0),
          durationSec: clipDur,
          transform: doc.transform ?? DEFAULT_OVERLAY_TRANSFORM
        })
        continue
      }
      const asset = doc.assetId ? assetsById.get(doc.assetId) : undefined
      if (!asset) continue
      overlays.push({
        doc,
        asset,
        track,
        offsetSec: Math.max(0, doc.offsetSec ?? 0),
        durationSec: clipDur,
        transform: doc.transform ?? DEFAULT_OVERLAY_TRANSFORM
      })
    }
  }

  // The main track drives the timeline, but overlays may extend past its end.
  const durationSec = Math.max(
    offset,
    ...overlays.map((o) => o.offsetSec + o.durationSec),
    0
  )

  const mainEndSec = offset

  const clipAt = (t: number): ClipHit | null => {
    if (runtimes.length === 0) return null
    // Past the main track's end (overlays may extend further) there is no scene.
    if (t > mainEndSec + 0.001) return null
    const clamped = Math.min(Math.max(t, 0), mainEndSec)
    for (let i = runtimes.length - 1; i >= 0; i--) {
      const clip = runtimes[i]
      if (clamped >= clip.offsetSec || i === 0) {
        const localT = Math.min(Math.max(clamped - clip.offsetSec, 0), clip.durationSec)
        return { clip, localT, sourceT: clip.doc.inSec + localT }
      }
    }
    return null
  }

  const overlaysAt = (t: number): OverlayHit[] =>
    overlays
      .filter((o) => !o.track.hidden && t >= o.offsetSec && t < o.offsetSec + o.durationSec)
      .map((o) => ({ overlay: o, sourceT: o.doc.inSec + (t - o.offsetSec) }))

  return {
    durationSec,
    clips: runtimes,
    overlays,
    mainHidden: main?.hidden ?? false,
    mainMuted: main?.muted ?? false,
    clipAt,
    clipById: (id) => runtimes.find((c) => c.doc.id === id) ?? null,
    overlaysAt,
    evaluate(t: number): SceneFrame {
      const hit = clipAt(t)
      if (!hit) return EMPTY_FRAME
      const { clip, sourceT } = hit
      const camera = clip.camera.evaluate(sourceT)
      const keystrokes = clip.keystrokes?.at(sourceT) ?? null
      if (!clip.cursor || !clip.cursor.hasData) {
        return {
          camera,
          cursor: { x: 0.5, y: 0.5, visible: false, pressed: false },
          ripples: [],
          keystrokes
        }
      }
      const pos = clip.cursor.position(sourceT)
      return {
        camera,
        cursor: { x: pos.x, y: pos.y, visible: true, pressed: clip.cursor.pressed(sourceT) },
        ripples: clip.cursor.ripples(sourceT),
        keystrokes
      }
    }
  }
}
