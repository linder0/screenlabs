import type { AssetKind, ClipDoc, TrackDoc } from '@shared/types'
import { clipDuration, clipModuleType, insertClipsAt, type ModuleType } from './edits'
import { DEFAULT_OVERLAY_TRANSFORM } from './sequence'

/**
 * Timeline-clip clipboard model and the pure planning behind copy / cut /
 * paste / duplicate. All functions are side-effect free: id generation and
 * "current time" are injected so the same logic is unit-testable and the React
 * layer stays a thin wrapper.
 */

/** One copied clip, with enough context to paste it back meaningfully. */
export interface CopiedClipEntry {
  clip: ClipDoc
  trackKind: 'main' | 'overlay'
  trackId: string
  /** Global timeline start at copy time, for preserving relative placement. */
  globalStart: number
}

/** Copied-clips payload stored on the OS clipboard (custom format), so copying
 * anything else anywhere naturally invalidates it. */
export interface ClipClipboardPayload {
  clips: CopiedClipEntry[]
}

/** The result of planning a paste/duplicate: the next track list plus the ids
 * that should become the new selection. */
export interface ClipPlan {
  tracks: TrackDoc[]
  selectedIds: string[]
}

export interface ClipboardEnv {
  /** Kind of an asset by id (missing = unknown asset, skip it). */
  kindOf: (assetId: string) => AssetKind | undefined
  newClipId: () => string
  newTrackId: () => string
}

const overlaps = (spans: { start: number; end: number }[], start: number, end: number): boolean =>
  spans.some((s) => start < s.end && s.start < end)

/**
 * Collect the selected clips into a clipboard payload. `mainStartOf` resolves a
 * main-track clip's global start (which ripples, so it isn't stored on the doc);
 * overlay clips carry their own `offsetSec`. Returns null when nothing matched.
 */
export function collectClips(
  tracks: TrackDoc[],
  selectedIds: Iterable<string>,
  mainStartOf: (clipId: string) => number
): ClipClipboardPayload | null {
  const ids = new Set(selectedIds)
  if (ids.size === 0) return null
  const entries: CopiedClipEntry[] = []
  for (const track of tracks) {
    for (const clip of track.clips) {
      if (!ids.has(clip.id)) continue
      const globalStart = track.kind === 'overlay' ? clip.offsetSec ?? 0 : mainStartOf(clip.id)
      entries.push({ clip, trackKind: track.kind, trackId: track.id, globalStart })
    }
  }
  return entries.length > 0 ? { clips: entries } : null
}

/**
 * Plan a paste at global time `now`. Main-track clips insert as one contiguous
 * run (rippling the rest later); overlay clips keep their offsets relative to
 * the earliest copied clip and never stack on occupied space — they spill to
 * the next compatible overlay track with room, creating tracks as needed.
 * `null` means the payload has no clips this project can place (caller should
 * still treat the paste as consumed).
 */
export function planPaste(
  tracks: TrackDoc[],
  payload: ClipClipboardPayload,
  now: number,
  env: ClipboardEnv
): ClipPlan | null {
  const moduleOfClip = (clip: ClipDoc): ModuleType | undefined => clipModuleType(clip, env.kindOf)

  const entries = (payload.clips ?? []).filter((entry) => entry?.clip && moduleOfClip(entry.clip))
  if (entries.length === 0) return null

  const anchor = Math.min(...entries.map((entry) => entry.globalStart))
  const selectedIds: string[] = []

  // Main-track clips: one run at the playhead, in their original order,
  // dropping free-positioning fields.
  const mainRun = entries
    .filter((entry) => entry.trackKind === 'main')
    .sort((a, b) => a.globalStart - b.globalStart)
    .map(({ clip }) => {
      const { offsetSec: _o, transform: _t, ...rest } = clip
      void _o
      void _t
      const id = env.newClipId()
      selectedIds.push(id)
      return { ...rest, id }
    })

  // Occupied time ranges per existing overlay track, including clips placed
  // earlier in this same paste.
  const occupied = new Map<string, { start: number; end: number }[]>()
  for (const track of tracks) {
    if (track.kind !== 'overlay') continue
    occupied.set(
      track.id,
      track.clips.map((c) => {
        const start = c.offsetSec ?? 0
        return { start, end: start + clipDuration(c) }
      })
    )
  }
  const acceptsOn = (track: TrackDoc, mod: ModuleType): boolean =>
    track.kind === 'overlay' &&
    !track.locked &&
    track.clips
      .map(moduleOfClip)
      .filter((m): m is ModuleType => Boolean(m))
      .every((m) => m === mod)

  const placements: { trackId: string; clip: ClipDoc }[] = []
  const newTrackSlots: { track: TrackDoc; spans: { start: number; end: number }[]; mods: ModuleType[] }[] = []
  for (const entry of entries) {
    if (entry.trackKind !== 'overlay') continue
    const mod = moduleOfClip(entry.clip)!
    const id = env.newClipId()
    selectedIds.push(id)
    const start = Math.max(0, now + (entry.globalStart - anchor))
    const end = start + clipDuration(entry.clip)
    const clip: ClipDoc = {
      ...entry.clip,
      id,
      offsetSec: start,
      transform: entry.clip.transform ?? { ...DEFAULT_OVERLAY_TRANSFORM }
    }
    // Original track first, then the other overlay tracks in doc order.
    const target = [
      ...tracks.filter((track) => track.id === entry.trackId),
      ...tracks.filter((track) => track.id !== entry.trackId)
    ].find((track) => acceptsOn(track, mod) && !overlaps(occupied.get(track.id) ?? [], start, end))
    if (target) {
      placements.push({ trackId: target.id, clip })
      occupied.get(target.id)!.push({ start, end })
      continue
    }
    // No existing track has room: reuse a track created earlier in this paste
    // when possible, otherwise add another.
    let slot = newTrackSlots.find((s) => s.mods.every((m) => m === mod) && !overlaps(s.spans, start, end))
    if (!slot) {
      slot = {
        track: {
          id: env.newTrackId(),
          name: `Overlay ${tracks.filter((track) => track.kind === 'overlay').length + newTrackSlots.length + 1}`,
          kind: 'overlay',
          hidden: false,
          muted: false,
          locked: false,
          clips: []
        },
        spans: [],
        mods: []
      }
      newTrackSlots.push(slot)
    }
    slot.track = { ...slot.track, clips: [...slot.track.clips, clip] }
    slot.spans.push({ start, end })
    slot.mods.push(mod)
  }
  const newTracks = newTrackSlots.map((s) => s.track)

  const nextTracks = tracks.map((track) => {
    if (track.kind === 'main' && mainRun.length > 0) {
      return { ...track, clips: insertClipsAt(track.clips, mainRun, now) }
    }
    const added = placements.filter((p) => p.trackId === track.id).map((p) => p.clip)
    return added.length > 0 ? { ...track, clips: [...track.clips, ...added] } : track
  })
  return {
    tracks: newTracks.length > 0 ? [...nextTracks, ...newTracks] : nextTracks,
    selectedIds
  }
}

/**
 * Plan an in-place duplicate: main-track copies land right after their
 * originals; overlay copies start where their originals end. `null` means
 * nothing eligible was selected.
 */
export function planDuplicate(
  tracks: TrackDoc[],
  selectedIds: Iterable<string>,
  env: Pick<ClipboardEnv, 'newClipId'>
): ClipPlan | null {
  const ids = new Set(selectedIds)
  if (ids.size === 0) return null
  const copyIds = new Map<string, string>()
  for (const track of tracks) {
    if (track.locked) continue
    for (const clip of track.clips) {
      if (ids.has(clip.id)) copyIds.set(clip.id, env.newClipId())
    }
  }
  if (copyIds.size === 0) return null
  const nextTracks = tracks.map((track) => {
    if (!track.clips.some((c) => copyIds.has(c.id))) return track
    const clips: ClipDoc[] = []
    for (const clip of track.clips) {
      clips.push(clip)
      const copyId = copyIds.get(clip.id)
      if (!copyId) continue
      clips.push(
        track.kind === 'overlay'
          ? { ...clip, id: copyId, offsetSec: (clip.offsetSec ?? 0) + clipDuration(clip) }
          : { ...clip, id: copyId }
      )
    }
    return { ...track, clips }
  })
  return { tracks: nextTracks, selectedIds: [...copyIds.values()] }
}
