import type { AssetKind, ClipDoc, TrackDoc } from '@shared/types'
import { newClipId } from './ids'

/**
 * Pure timeline-editing operations over the persisted clip list. All times are
 * global timeline seconds; clips are laid end-to-end so a clip's global span is
 * derived from the durations of the clips before it. Zoom regions live in
 * source time, so they survive splits and trims unchanged.
 */

export const MIN_CLIP_LEN = 0.2

/** The compatibility group a clip belongs to. Clips may only share a track
 * with clips of the same module type. */
export type ModuleType = 'video' | 'image' | 'text' | 'audio'

export const moduleType = (kind: AssetKind): ModuleType =>
  kind === 'image' ? 'image' : kind === 'audio' ? 'audio' : 'video'

/** A clip is a text element (asset-less overlay) iff it carries text content. */
export const isTextClip = (clip: ClipDoc): boolean => clip.text != null

/** The compatibility group of a clip: text elements are their own module;
 * media clips resolve via their asset kind (undefined = unknown asset). Used to
 * keep different mediums (media / text / audio) on their own tracks. */
export function clipModuleType(
  clip: ClipDoc,
  assetKind: (assetId: string) => AssetKind | undefined
): ModuleType | undefined {
  if (isTextClip(clip)) return 'text'
  if (!clip.assetId) return undefined
  const kind = assetKind(clip.assetId)
  return kind ? moduleType(kind) : undefined
}

/** Whether a track holding clips of `existing` modules accepts `module`. Empty
 * tracks (all-undefined) accept anything; otherwise the module must match. */
export function trackAcceptsModule(existing: (ModuleType | undefined)[], module: ModuleType): boolean {
  return existing.every((m) => m == null || m === module)
}

/** Whether a track holding `existing` clip kinds accepts a clip of `kind`.
 * Empty tracks accept anything; non-empty ones require a matching module type. */
export function trackAcceptsKind(existing: AssetKind[], kind: AssetKind): boolean {
  return existing.every((k) => moduleType(k) === moduleType(kind))
}

export const clipDuration = (c: ClipDoc): number => Math.max(0, c.outSec - c.inSec)

export const totalDuration = (clips: ClipDoc[]): number =>
  clips.reduce((sum, c) => sum + clipDuration(c), 0)

/** Global start offset of each clip, index-aligned with the input. */
export function clipOffsets(clips: ClipDoc[]): number[] {
  const offsets: number[] = []
  let acc = 0
  for (const c of clips) {
    offsets.push(acc)
    acc += clipDuration(c)
  }
  return offsets
}

/** Split the clip containing global time t into two clips at that point. */
export function splitAt(clips: ClipDoc[], t: number): ClipDoc[] {
  const offsets = clipOffsets(clips)
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]
    const local = t - offsets[i]
    if (local > MIN_CLIP_LEN && local < clipDuration(clip) - MIN_CLIP_LEN) {
      const splitSource = clip.inSec + local
      const left: ClipDoc = { ...clip, outSec: splitSource }
      const right: ClipDoc = { ...clip, id: newClipId(), inSec: splitSource }
      return [...clips.slice(0, i), left, right, ...clips.slice(i + 1)]
    }
  }
  return clips
}

/** Split a free-positioned clip at global time `t`. When clips overlap,
 * `clipId` identifies which one receives the edit. */
export function splitFreeAt(clips: ClipDoc[], t: number, clipId?: string): ClipDoc[] {
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]
    if (clipId && clip.id !== clipId) continue
    const offset = clip.offsetSec ?? 0
    const local = t - offset
    if (local > MIN_CLIP_LEN && local < clipDuration(clip) - MIN_CLIP_LEN) {
      const splitSource = clip.inSec + local
      const left: ClipDoc = { ...clip, outSec: splitSource }
      const right: ClipDoc = { ...clip, id: newClipId(), inSec: splitSource, offsetSec: t }
      return [...clips.slice(0, i), left, right, ...clips.slice(i + 1)]
    }
  }
  return clips
}

/** Apply the same split intent to either a ripple or free-positioned track. */
export function splitTrackAt(track: TrackDoc, t: number, clipId?: string): TrackDoc {
  const clips = track.kind === 'main' ? splitAt(track.clips, t) : splitFreeAt(track.clips, t, clipId)
  return clips === track.clips ? track : { ...track, clips }
}

/** Insert clips at global time `t` on a ripple track: the timeline is split
 * at `t` (when it falls mid-clip), then the clips land as a contiguous run at
 * the boundary nearest `t`, pushing everything after them later
 * (paste-insert semantics). */
export function insertClipsAt(clips: ClipDoc[], inserted: ClipDoc[], t: number): ClipDoc[] {
  if (inserted.length === 0) return clips
  const split = splitAt(clips, t)
  const bounds = [...clipOffsets(split), totalDuration(split)]
  let index = 0
  for (let i = 1; i < bounds.length; i++) {
    if (Math.abs(bounds[i] - t) < Math.abs(bounds[index] - t)) index = i
  }
  const next = [...split]
  next.splice(index, 0, ...inserted)
  return next
}

/** Single-clip convenience over `insertClipsAt`. */
export function insertClipAt(clips: ClipDoc[], clip: ClipDoc, t: number): ClipDoc[] {
  return insertClipsAt(clips, [clip], t)
}

/** Remove the global time range [start, end] from the timeline. */
export function cutRange(clips: ClipDoc[], start: number, end: number): ClipDoc[] {
  if (end - start <= 0.01) return clips
  const offsets = clipOffsets(clips)
  const out: ClipDoc[] = []
  for (let i = 0; i < clips.length; i++) {
    const clip = clips[i]
    const gStart = offsets[i]
    const gEnd = gStart + clipDuration(clip)
    if (gEnd <= start || gStart >= end) {
      out.push(clip)
      continue
    }
    // Leading piece survives the cut.
    if (start > gStart + MIN_CLIP_LEN) {
      out.push({ ...clip, outSec: clip.inSec + (start - gStart) })
    }
    // Trailing piece survives the cut.
    if (end < gEnd - MIN_CLIP_LEN) {
      out.push({ ...clip, id: newClipId(), inSec: clip.inSec + (end - gStart) })
    }
  }
  return out
}

export function removeClip(clips: ClipDoc[], id: string): ClipDoc[] {
  return clips.filter((c) => c.id !== id)
}

export function moveClip(clips: ClipDoc[], id: string, toIndex: number): ClipDoc[] {
  const from = clips.findIndex((c) => c.id === id)
  if (from < 0) return clips
  const target = Math.min(Math.max(toIndex, 0), clips.length - 1)
  if (target === from) return clips
  const next = [...clips]
  const [clip] = next.splice(from, 1)
  next.splice(target, 0, clip)
  return next
}

/** Move a clip to a global start time. Ripple tracks resolve that time to an
 * insertion index; free-positioned tracks persist it directly. */
export function moveClipOnTrack(track: TrackDoc, id: string, offsetSec: number): TrackDoc {
  if (track.kind === 'overlay') {
    let changed = false
    const clips = track.clips.map((clip) => {
      if (clip.id !== id) return clip
      const nextOffset = Math.max(0, offsetSec)
      if ((clip.offsetSec ?? 0) === nextOffset) return clip
      changed = true
      return { ...clip, offsetSec: nextOffset }
    })
    return changed ? { ...track, clips } : track
  }

  const clip = track.clips.find((item) => item.id === id)
  if (!clip) return track
  const center = Math.max(0, offsetSec) + clipDuration(clip) / 2
  const offsets = clipOffsets(track.clips)
  const toIndex = track.clips.filter(
    (item, index) => item.id !== id && offsets[index] + clipDuration(item) / 2 < center
  ).length
  const clips = moveClip(track.clips, id, toIndex)
  return clips === track.clips ? track : { ...track, clips }
}

/** Apply an absolute source-time trim to either track layout. Trimming the
 * in-edge of a free clip also moves its global start so surviving frames stay
 * fixed on the timeline. */
export function trimClipOnTrack(
  track: TrackDoc,
  id: string,
  edge: 'in' | 'out',
  value: number,
  assetDurationSec: number
): TrackDoc {
  let changed = false
  const clips = track.clips.map((clip) => {
    if (clip.id !== id) return clip
    if (edge === 'in') {
      const inSec = Math.min(Math.max(value, 0), clip.outSec - MIN_CLIP_LEN)
      if (inSec === clip.inSec) return clip
      changed = true
      return track.kind === 'overlay'
        ? { ...clip, inSec, offsetSec: Math.max(0, (clip.offsetSec ?? 0) + (inSec - clip.inSec)) }
        : { ...clip, inSec }
    }
    const max = assetDurationSec > 0 ? assetDurationSec : 600
    const outSec = Math.min(Math.max(value, clip.inSec + MIN_CLIP_LEN), max)
    if (outSec === clip.outSec) return clip
    changed = true
    return { ...clip, outSec }
  })
  return changed ? { ...track, clips } : track
}
