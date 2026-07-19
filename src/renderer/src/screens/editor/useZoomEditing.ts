import { useCallback, useMemo, useRef, type Dispatch, type RefObject, type SetStateAction } from 'react'
import type { ClipDoc, ZoomRegionDoc } from '@shared/types'
import { segmentsToRegions, zoomLevelForIntensity } from '@/engine/camera'
import type { AssetAnalysis, Sequence } from '@/engine/sequence'
import type { StyleSettings, ZoomRegion } from '@/engine/types'
import { parseZoomGid, zoomGid } from './model'

export interface ZoomEditingDeps {
  sequence: Sequence
  sequenceRef: RefObject<Sequence>
  styleRef: RefObject<StyleSettings>
  analyses: Map<string, AssetAnalysis | null>
  updateClips: (fn: (clips: ClipDoc[]) => ClipDoc[]) => void
  setSelectedZoomId: Dispatch<SetStateAction<string | null>>
}

export interface ZoomEditing {
  /** Zoom regions mapped from per-clip source time into global timeline time. */
  globalZooms: ZoomRegion[]
  globalZoomsRef: RefObject<ZoomRegion[]>
  updateZoom: (g: string, patch: Partial<ZoomRegion>) => void
  addZoom: (globalStart: number) => void
  removeZoom: (g: string) => void
  redetectZooms: () => void
}

/**
 * Zoom-region editing: the timeline/inspector address zooms in global time, but
 * they persist in each clip's source time so they survive splits/trims. This
 * hook owns that mapping plus add/remove/redetect.
 */
export function useZoomEditing(deps: ZoomEditingDeps): ZoomEditing {
  const { sequence, sequenceRef, styleRef, analyses, updateClips, setSelectedZoomId } = deps

  const globalZooms = useMemo<ZoomRegion[]>(
    () =>
      sequence.clips.flatMap((rt) =>
        rt.doc.zooms
          .filter((z) => z.end > rt.doc.inSec && z.start < rt.doc.outSec)
          .map((z) => ({
            id: zoomGid(rt.doc.id, z.id),
            start: rt.offsetSec + Math.max(0, z.start - rt.doc.inSec),
            end: rt.offsetSec + Math.min(rt.durationSec, z.end - rt.doc.inSec),
            zoom: z.zoom,
            cx: z.cx,
            cy: z.cy,
            auto: z.auto
          }))
      ),
    [sequence]
  )
  const globalZoomsRef = useRef(globalZooms)
  globalZoomsRef.current = globalZooms

  const updateZoom = useCallback(
    (g: string, patch: Partial<ZoomRegion>): void => {
      const [clipId, zoomId] = parseZoomGid(g)
      const rt = sequenceRef.current.clipById(clipId)
      if (!rt) return
      const src: Partial<ZoomRegionDoc> = {}
      if (patch.zoom != null) src.zoom = patch.zoom
      if (patch.cx != null) src.cx = patch.cx
      if (patch.cy != null) src.cy = patch.cy
      if (patch.start != null) src.start = Math.max(0, rt.doc.inSec + (patch.start - rt.offsetSec))
      if (patch.end != null) src.end = Math.min(rt.doc.outSec, rt.doc.inSec + (patch.end - rt.offsetSec))
      updateClips((cs) =>
        cs.map((c) =>
          c.id === clipId ? { ...c, zooms: c.zooms.map((z) => (z.id === zoomId ? { ...z, ...src } : z)) } : c
        )
      )
    },
    [sequenceRef, updateClips]
  )

  const addZoom = useCallback(
    (globalStart: number): void => {
      const hit = sequenceRef.current.clipAt(globalStart)
      if (!hit) return
      const dur = Math.min(2, Math.max(0.6, hit.clip.durationSec * 0.3))
      const start = hit.sourceT
      const end = Math.min(hit.clip.doc.outSec, start + dur)
      if (end - start < 0.2) return
      const id = `manual-${Date.now()}`
      const zoom = zoomLevelForIntensity(styleRef.current.zoomIntensity)
      updateClips((cs) =>
        cs.map((c) =>
          c.id === hit.clip.doc.id
            ? { ...c, zooms: [...c.zooms, { id, start, end, zoom, cx: 0.5, cy: 0.5, auto: false }] }
            : c
        )
      )
      setSelectedZoomId(zoomGid(hit.clip.doc.id, id))
    },
    [sequenceRef, styleRef, updateClips, setSelectedZoomId]
  )

  const removeZoom = useCallback(
    (g: string): void => {
      const [clipId, zoomId] = parseZoomGid(g)
      updateClips((cs) =>
        cs.map((c) => (c.id === clipId ? { ...c, zooms: c.zooms.filter((z) => z.id !== zoomId) } : c))
      )
      setSelectedZoomId((cur) => (cur === g ? null : cur))
    },
    [updateClips, setSelectedZoomId]
  )

  const redetectZooms = useCallback((): void => {
    updateClips((cs) =>
      cs.map((c) => {
        const analysis = c.assetId ? analyses.get(c.assetId) : undefined
        if (!analysis) return c
        return { ...c, zooms: segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity) }
      })
    )
    setSelectedZoomId(null)
  }, [updateClips, analyses, styleRef, setSelectedZoomId])

  return { globalZooms, globalZoomsRef, updateZoom, addZoom, removeZoom, redetectZooms }
}
