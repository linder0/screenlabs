import type { LoadedAsset, ZoomRegionDoc } from '@shared/types'
import { cutRange, moveClip, MIN_CLIP_LEN } from '@/engine/edits'
import type { Sequence } from '@/engine/sequence'
import type { AiOp } from '@/util/useAi'
import { clamp, mainOf, parseZoomGid, type EditorDoc } from './model'

/** Pure reducer applying AI ops to the editor doc; returns notes for the chat.
 * Clip-level ops target the main track (the agent edits the primary cut). */
export function reduceAiOps(
  doc: EditorDoc,
  ops: AiOp[],
  sequence: Sequence,
  assetsById: Map<string, LoadedAsset>
): { doc: EditorDoc; notes: string[] } {
  const mainClips = mainOf(doc.tracks).clips
  let clips = mainClips
  let style = doc.style
  const notes: string[] = []

  for (const op of ops) {
    switch (op.op) {
      case 'setStyle': {
        style = { ...style, ...op.patch }
        notes.push(`Updated style: ${Object.keys(op.patch).join(', ')}`)
        break
      }
      case 'cutRange': {
        clips = cutRange(clips, op.start, op.end)
        notes.push(`Cut ${op.start.toFixed(1)}s–${op.end.toFixed(1)}s`)
        break
      }
      case 'addZoom': {
        const hit = sequence.clipAt(op.start)
        if (!hit) break
        const zoom: ZoomRegionDoc = {
          id: `ai-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          start: hit.sourceT,
          end: Math.min(hit.clip.doc.outSec, hit.sourceT + Math.max(0.4, op.end - op.start)),
          zoom: clamp(op.zoom ?? 2, 1.1, 4),
          cx: clamp(op.cx ?? 0.5, 0, 1),
          cy: clamp(op.cy ?? 0.5, 0, 1),
          auto: false
        }
        clips = clips.map((c) => (c.id === hit.clip.doc.id ? { ...c, zooms: [...c.zooms, zoom] } : c))
        notes.push(`Added a ${zoom.zoom.toFixed(1)}× zoom at ${op.start.toFixed(1)}s`)
        break
      }
      case 'removeZoom': {
        const [clipId, zoomId] = parseZoomGid(op.id)
        clips = clips.map((c) =>
          c.id === clipId ? { ...c, zooms: c.zooms.filter((z) => z.id !== zoomId) } : c
        )
        notes.push('Removed a zoom')
        break
      }
      case 'setClipVolume': {
        clips = clips.map((c) => (c.id === op.clipId ? { ...c, volume: clamp(op.volume, 0, 1) } : c))
        notes.push(`Set clip volume to ${Math.round(clamp(op.volume, 0, 1) * 100)}%`)
        break
      }
      case 'moveClip': {
        clips = moveClip(clips, op.clipId, op.toIndex)
        notes.push('Reordered clips')
        break
      }
      case 'removeClip': {
        clips = clips.filter((c) => c.id !== op.clipId)
        notes.push('Removed a clip')
        break
      }
      case 'trimClip': {
        clips = clips.map((c) => {
          if (c.id !== op.clipId) return c
          const asset = c.assetId ? assetsById.get(c.assetId) : undefined
          const max = asset && asset.durationSec > 0 ? asset.durationSec : 600
          const inSec = op.inSec != null ? clamp(op.inSec, 0, c.outSec - MIN_CLIP_LEN) : c.inSec
          const outSec = op.outSec != null ? clamp(op.outSec, inSec + MIN_CLIP_LEN, max) : c.outSec
          return { ...c, inSec, outSec }
        })
        notes.push('Trimmed a clip')
        break
      }
    }
  }

  if (clips === mainClips && style === doc.style) return { doc, notes }
  const tracks = doc.tracks.map((t) => (t.kind === 'main' ? { ...t, clips } : t))
  return { doc: { style, tracks }, notes }
}
