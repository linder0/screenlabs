import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssetKind,
  ClipDoc,
  LoadedAsset,
  MediaFolder,
  ProjectDoc,
  ProjectMeta,
  RecordingMeta,
  SourceCrop,
  TrackDoc,
  ZoomRegionDoc
} from '@shared/types'
import { segmentsToRegions, zoomLevelForIntensity } from '@/engine/camera'
import { isFullSourceCrop } from '@/engine/crop'
import {
  clipDuration,
  clipOffsets,
  cutRange,
  moveClipOnTrack,
  splitTrackAt,
  trimClipOnTrack,
  trackAcceptsKind
} from '@/engine/edits'
import { exportMp4 } from '@/engine/exporter'
import {
  analyzeAsset,
  buildSequence,
  DEFAULT_OVERLAY_TRANSFORM,
  type AssetAnalysis,
  type Sequence
} from '@/engine/sequence'
import { outputDimensions, styleFromDoc, type StyleSettings, type ZoomRegion } from '@/engine/types'
import { useAi, type AiOp } from '@/util/useAi'
import { useHistory } from '@/util/useHistory'
import { useMediaPool } from '@/util/useMediaPool'
import { Button, Modal, ProgressBar } from '@/ui'
import EditorHeader from './EditorHeader'
import Inspector, { InspectorTabs, type TabId } from './inspector/Inspector'
import MediaPanel from './MediaPanel'
import { type TimelineTrack } from './timeline/Timeline'
import type { TimelineClip } from './timeline/ClipsLane'
import {
  collectClips,
  planDuplicate,
  planPaste,
  type ClipClipboardPayload
} from '@/engine/clipboard'
import { reduceAiOps } from './editor/aiOps'
import { probeAsset } from './editor/probeAsset'
import PreviewPane from './editor/PreviewPane'
import TimelinePane from './editor/TimelinePane'
import {
  allClips,
  clamp,
  FRAME_STEP_SEC,
  IMAGE_CLIP_SEC,
  mainOf,
  newClipId,
  newTrackId,
  parseZoomGid,
  toRef,
  zoomGid,
  type EditorDoc,
  type ExportState
} from './editor/model'
import { useCanvasInteractions } from './editor/useCanvasInteractions'
import { usePanelLayout } from './editor/usePanelLayout'
import { usePlaybackEngine } from './editor/usePlaybackEngine'

export default function EditScreen({
  project,
  onBack
}: {
  project: ProjectMeta
  onBack: () => void
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewHostRef = useRef<HTMLDivElement>(null)
  const [previewCursor, setPreviewCursor] = useState('default')
  // When paused, the canvas only needs redrawing after a change (scrub, seek,
  // style edit) — this flag avoids burning a full-res redraw every frame at idle.
  const dirtyRef = useRef(true)
  const [exportState, setExportState] = useState<ExportState>({ phase: 'idle' })
  const [previewMode, setPreviewMode] = useState<'project' | 'file'>('project')
  const previewModeRef = useRef(previewMode)
  previewModeRef.current = previewMode
  const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null)
  const [selectedZoomId, setSelectedZoomId] = useState<string | null>(null)
  // Clip selection supports multiple clips (shift/⌘-click, marquee). The last
  // entry is the "primary" clip driving single-clip UI (inspector, split).
  const [selectedClipIds, setSelectedClipIds] = useState<string[]>([])
  const selectedClipIdsRef = useRef<string[]>([])
  selectedClipIdsRef.current = selectedClipIds
  const selectedClipId = selectedClipIds.length > 0 ? selectedClipIds[selectedClipIds.length - 1] : null
  const selectedClipIdRef = useRef<string | null>(null)
  selectedClipIdRef.current = selectedClipId
  /** Single-select convenience used by most existing call sites. */
  const setSelectedClipId = useCallback((id: string | null): void => setSelectedClipIds(id ? [id] : []), [])
  const [cropModeClipId, setCropModeClipId] = useState<string | null>(null)
  const cropModeClipIdRef = useRef<string | null>(null)
  cropModeClipIdRef.current = cropModeClipId
  const [screenCropMode, setScreenCropMode] = useState(false)
  const screenCropModeRef = useRef(false)
  screenCropModeRef.current = screenCropMode
  const screenCropDraftRef = useRef<SourceCrop | null>(null)
  const [inspectorTab, setInspectorTab] = useState<TabId>('background')
  // Fullscreen preview: the canvas expands to cover the whole editor window
  // (over the panels + timeline). Exited via Esc or the on-canvas control.
  const [previewFullscreen, setPreviewFullscreen] = useState(false)
  const previewFullscreenRef = useRef(previewFullscreen)
  previewFullscreenRef.current = previewFullscreen
  const [timelineZoom, setTimelineZoom] = useState(1)
  const {
    mediaPanelWidth,
    inspectorWidth,
    timelineHeight,
    startPanelResize,
    onPanelResizeMove,
    endPanelResize,
    startTimelineResize,
    onTimelineResizeMove,
    endTimelineResize
  } = usePanelLayout()

  // Assets live outside the undo history (they're additive); the persisted doc
  // is recomposed from them on every save.
  const [assets, setAssets] = useState<LoadedAsset[]>(project.assets)
  const [mediaFolders, setMediaFolders] = useState<MediaFolder[]>(project.doc.mediaFolders ?? [])

  // Seed auto-zooms once per recording clip on the main track, then persist
  // the seeded flag. Documents are normalized to a track list by the loader.
  const initialDoc = useMemo<EditorDoc>(() => {
    const style = styleFromDoc(project.doc.style)
    const byId = new Map(project.assets.map((a) => [a.id, a] as const))
    const tracks: TrackDoc[] = (
      project.doc.tracks ?? [
        {
          id: 'track-main',
          name: 'Main',
          kind: 'main',
          hidden: false,
          muted: false,
          locked: false,
          clips: project.doc.clips
        }
      ]
    ).map((track) => {
      if (track.kind !== 'main') return track
      return {
        ...track,
        clips: track.clips.map((c) => {
          if (c.seeded) return c
          const asset = byId.get(c.assetId)
          const analysis = asset ? analyzeAsset(asset) : null
          const zooms = analysis ? segmentsToRegions(analysis.segments, style.zoomIntensity) : c.zooms
          return { ...c, zooms, seeded: true }
        })
      }
    })
    return { style, tracks }
  }, [project])

  const { present: doc, update: updateDoc, undo, redo, canUndo, canRedo } = useHistory<EditorDoc>(initialDoc)
  const { style, tracks } = doc
  const docRef = useRef(doc)
  docRef.current = doc
  const styleRef = useRef(style)
  styleRef.current = style
  const setStyle = useCallback((s: StyleSettings): void => updateDoc((d) => ({ ...d, style: s })), [updateDoc])
  const updateTracks = useCallback(
    (fn: (tracks: TrackDoc[]) => TrackDoc[]): void => updateDoc((d) => ({ ...d, tracks: fn(d.tracks) })),
    [updateDoc]
  )
  /** Edit the main track's clip list (splits, trims, ripple ops). */
  const updateClips = useCallback(
    (fn: (clips: ClipDoc[]) => ClipDoc[]): void =>
      updateTracks((ts) => ts.map((t) => (t.kind === 'main' ? { ...t, clips: fn(t.clips) } : t))),
    [updateTracks]
  )
  /** Patch one clip wherever it lives (main or overlay tracks). */
  const patchClipAnywhere = useCallback(
    (clipId: string, fn: (c: ClipDoc) => ClipDoc): void =>
      updateTracks((ts) =>
        ts.map((t) =>
          t.clips.some((c) => c.id === clipId)
            ? { ...t, clips: t.clips.map((c) => (c.id === clipId ? fn(c) : c)) }
            : t
        )
      ),
    [updateTracks]
  )

  // Expensive per-asset analysis, cached by asset identity.
  const analysisCacheRef = useRef(new WeakMap<LoadedAsset, AssetAnalysis | null>())
  const analyses = useMemo(() => {
    const m = new Map<string, AssetAnalysis | null>()
    for (const a of assets) {
      if (!analysisCacheRef.current.has(a)) analysisCacheRef.current.set(a, analyzeAsset(a))
      m.set(a.id, analysisCacheRef.current.get(a) ?? null)
    }
    return m
  }, [assets])

  const assetsById = useMemo(() => new Map(assets.map((a) => [a.id, a] as const)), [assets])
  const sequence = useMemo(() => buildSequence(tracks, assetsById, analyses), [tracks, assetsById, analyses])
  const sequenceRef = useRef<Sequence>(sequence)
  sequenceRef.current = sequence

  const pool = useMediaPool(assets, () => {
    dirtyRef.current = true
  })
  const mediaReady = allClips(tracks).every((c) => pool.readyIds.has(c.assetId))

  // Autosave the project document (debounced).
  useEffect(() => {
    const handle = setTimeout(() => {
      const persisted: ProjectDoc = {
        ...project.doc,
        style: doc.style as unknown as Record<string, unknown>,
        assets: assets.map(toRef),
        mediaFolders,
        tracks: doc.tracks,
        // Legacy mirror of the main track, for older builds.
        clips: mainOf(doc.tracks).clips
      }
      void window.projects.save(project.folder, persisted).catch((err) => console.error('save failed', err))
    }, 500)
    return () => clearTimeout(handle)
  }, [doc, assets, mediaFolders, project])

  // Publish this project's media to the top-of-screen notch HUD. Cleared on
  // unmount (back to home / window close) so the notch reflects reality.
  useEffect(() => {
    window.notch.update({
      folder: project.folder,
      name: project.doc.name,
      files: assets.map((a) => ({
        id: a.id,
        name: a.name,
        kind: a.kind,
        durationSec: a.durationSec,
        posterUrl: a.posterUrl ?? null
      }))
    })
  }, [assets, project.folder, project.doc.name])

  useEffect(() => () => window.notch.update(null), [])

  // --- Playback --------------------------------------------------------------
  // The clock, audio routing, and rAF render loop live in usePlaybackEngine;
  // the frame compositor reads preview state (selection, crop) via the refs
  // passed in below.
  const {
    playing,
    time,
    timeRef,
    playingRef,
    setPlaying: setPlayingBoth,
    syncToTime,
    scrub,
    togglePlay,
    stepTo,
    seekToEdge
  } = usePlaybackEngine({
    sequence,
    sequenceRef,
    pool,
    mediaReady,
    style,
    tracks,
    styleRef,
    canvasRef,
    dirtyRef,
    selectedClipIdsRef,
    cropModeClipIdRef,
    screenCropModeRef,
    screenCropDraftRef
  })

  // --- Zoom editing (global time <-> per-clip source time) --------------------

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
    [updateClips]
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
    [updateClips]
  )

  const removeZoom = useCallback(
    (g: string): void => {
      const [clipId, zoomId] = parseZoomGid(g)
      updateClips((cs) =>
        cs.map((c) => (c.id === clipId ? { ...c, zooms: c.zooms.filter((z) => z.id !== zoomId) } : c))
      )
      setSelectedZoomId((cur) => (cur === g ? null : cur))
    },
    [updateClips]
  )

  const redetectZooms = useCallback((): void => {
    updateClips((cs) =>
      cs.map((c) => {
        const analysis = analyses.get(c.assetId)
        if (!analysis) return c
        return { ...c, zooms: segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity) }
      })
    )
    setSelectedZoomId(null)
  }, [updateClips, analyses])

  // --- Clip editing -----------------------------------------------------------

  const makeClip = useCallback(
    (asset: LoadedAsset): ClipDoc => {
      const analysis = analyses.get(asset.id) ?? analyzeAsset(asset)
      return {
        id: newClipId(),
        assetId: asset.id,
        inSec: 0,
        outSec: asset.durationSec > 0 ? asset.durationSec : IMAGE_CLIP_SEC,
        volume: 1,
        zooms: analysis ? segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity) : [],
        seeded: true
      }
    },
    [analyses]
  )

  const insertAssetClip = useCallback(
    (assetId: string, index?: number): void => {
      const asset = assetsById.get(assetId)
      if (!asset) return
      const clip = makeClip(asset)
      updateClips((cs) => {
        const next = [...cs]
        next.splice(index == null ? next.length : clamp(index, 0, next.length), 0, clip)
        return next
      })
      setSelectedClipId(clip.id)
    },
    [assetsById, makeClip, updateClips]
  )

  const moveClipWithinTrack = useCallback(
    (trackId: string, clipId: string, offsetSec: number): void => {
      updateTracks((ts) => ts.map((track) => (track.id === trackId ? moveClipOnTrack(track, clipId, offsetSec) : track)))
    },
    [updateTracks]
  )

  const trimClipEdge = useCallback(
    (trackId: string, clipId: string, edge: 'in' | 'out', value: number): void => {
      updateTracks((ts) =>
        ts.map((track) => {
          if (track.id !== trackId) return track
          const clip = track.clips.find((item) => item.id === clipId)
          if (!clip) return track
          return trimClipOnTrack(track, clipId, edge, value, assetsById.get(clip.assetId)?.durationSec ?? 0)
        })
      )
    },
    [updateTracks, assetsById]
  )

  const splitAtPlayhead = useCallback((): void => {
    updateTracks((ts) => {
      const selectedId = selectedClipIdRef.current
      const selectedTrack = selectedId ? ts.find((track) => track.clips.some((clip) => clip.id === selectedId)) : null
      const target = selectedTrack ?? ts.find((track) => track.kind === 'main')
      if (!target || target.locked) return ts
      return ts.map((track) =>
        track.id === target.id
          ? splitTrackAt(track, timeRef.current, track.kind === 'overlay' ? (selectedId ?? undefined) : undefined)
          : track
      )
    })
  }, [updateTracks])

  const removeSelectedClips = useCallback((): void => {
    const ids = new Set(selectedClipIdsRef.current)
    if (ids.size === 0) return
    updateTracks((ts) => ts.map((t) => ({ ...t, clips: t.clips.filter((c) => !ids.has(c.id)) })))
    setSelectedClipIds([])
  }, [updateTracks])

  // --- Clip clipboard (copy / cut / paste / duplicate) -------------------------
  // The placement/collision logic is pure and lives in engine/clipboard.ts;
  // these handlers are thin wrappers that feed it the live doc and id factories.

  const clipboardEnv = useMemo(
    () => ({ kindOf: (assetId: string) => assetsById.get(assetId)?.kind, newClipId, newTrackId }),
    [assetsById]
  )

  /** Copy the selected clips onto the clipboard. Returns whether any copied. */
  const copySelectedClips = useCallback((): boolean => {
    const payload = collectClips(
      docRef.current.tracks,
      selectedClipIdsRef.current,
      (clipId) => sequenceRef.current.clipById(clipId)?.offsetSec ?? 0
    )
    if (!payload) return false
    window.clipClipboard.write(JSON.stringify(payload))
    return true
  }, [])

  const cutSelectedClips = useCallback((): void => {
    if (copySelectedClips()) removeSelectedClips()
  }, [copySelectedClips, removeSelectedClips])

  /** Paste copied clips at the playhead. Returns false when the clipboard holds
   * no clip payload (so the caller can fall back to media import); returns true
   * even for a foreign-project payload we can't place, to consume the paste. */
  const pasteClipsAtPlayhead = useCallback((): boolean => {
    const raw = window.clipClipboard.read()
    if (!raw) return false
    let payload: ClipClipboardPayload
    try {
      payload = JSON.parse(raw) as ClipClipboardPayload
    } catch {
      return false
    }
    const plan = planPaste(docRef.current.tracks, payload, timeRef.current, clipboardEnv)
    if (plan) {
      updateTracks(() => plan.tracks)
      setSelectedClipIds(plan.selectedIds)
    }
    return true
  }, [clipboardEnv, updateTracks])

  const duplicateSelectedClips = useCallback((): void => {
    const plan = planDuplicate(docRef.current.tracks, selectedClipIdsRef.current, { newClipId })
    if (!plan) return
    updateTracks(() => plan.tracks)
    setSelectedClipIds(plan.selectedIds)
  }, [updateTracks])

  /** Edit-menu Cut/Copy/Duplicate. Text fields (and live text selections) keep
   * native behavior, mirroring how undo/redo route through runHistoryAction. */
  const runClipboardAction = useCallback(
    (action: 'cut' | 'copy' | 'duplicate'): void => {
      const active = document.activeElement
      const isTextEditor =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      const selection = window.getSelection()
      const hasTextSelection = selection != null && !selection.isCollapsed
      if (action !== 'duplicate' && (isTextEditor || hasTextSelection)) {
        document.execCommand(action)
        return
      }
      if (isTextEditor) return
      if (action === 'copy') copySelectedClips()
      else if (action === 'cut') cutSelectedClips()
      else duplicateSelectedClips()
    },
    [copySelectedClips, cutSelectedClips, duplicateSelectedClips]
  )
  useEffect(() => window.editorEvents.onClipboardRequested(runClipboardAction), [runClipboardAction])

  // --- Track management ---------------------------------------------------------

  const toggleTrack = useCallback(
    (trackId: string, field: 'hidden' | 'muted' | 'locked'): void => {
      updateTracks((ts) => ts.map((t) => (t.id === trackId ? { ...t, [field]: !t[field] } : t)))
    },
    [updateTracks]
  )

  const addOverlayTrack = useCallback((): void => {
    updateTracks((ts) => {
      const n = ts.filter((t) => t.kind === 'overlay').length + 1
      return [
        ...ts,
        { id: newTrackId(), name: `Overlay ${n}`, kind: 'overlay', hidden: false, muted: false, locked: false, clips: [] }
      ]
    })
  }, [updateTracks])

  const removeOverlayTrack = useCallback(
    (trackId: string): void => {
      updateTracks((ts) => ts.filter((t) => t.id !== trackId || t.kind === 'main'))
    },
    [updateTracks]
  )

  const reorderOverlayTrack = useCallback(
    (trackId: string, targetTrackId: string, position: 'before' | 'after'): void => {
      updateTracks((ts) => {
        // The document stores overlays from back to front, while the timeline
        // displays them from top to bottom (front to back).
        const visibleOrder = ts.filter((t) => t.kind === 'overlay').reverse()
        const from = visibleOrder.findIndex((t) => t.id === trackId)
        if (from < 0 || !visibleOrder.some((t) => t.id === targetTrackId)) return ts
        const [moved] = visibleOrder.splice(from, 1)
        const target = visibleOrder.findIndex((t) => t.id === targetTrackId)
        visibleOrder.splice(position === 'before' ? target : target + 1, 0, moved)

        const storedOrder = visibleOrder.reverse()
        let overlayIndex = 0
        const next = ts.map((track) => (track.kind === 'overlay' ? storedOrder[overlayIndex++] : track))
        return next.every((track, i) => track === ts[i]) ? ts : next
      })
    },
    [updateTracks]
  )

  /** Drag a clip from one track onto another (same module type only). */
  const moveClipToTrack = useCallback(
    (clipId: string, targetTrackId: string, atSec: number): void => {
      updateTracks((ts) => {
        const src = ts.find((t) => t.clips.some((c) => c.id === clipId))
        const target = ts.find((t) => t.id === targetTrackId)
        if (!src || !target || src.id === targetTrackId) return ts
        const clip = src.clips.find((c) => c.id === clipId)!
        const kind = assetsById.get(clip.assetId)?.kind
        if (!kind) return ts
        const targetKinds = target.clips
          .map((c) => assetsById.get(c.assetId)?.kind)
          .filter((k): k is AssetKind => Boolean(k))
        if (!trackAcceptsKind(targetKinds, kind)) return ts

        let moved: ClipDoc
        if (target.kind === 'overlay') {
          moved = { ...clip, offsetSec: Math.max(0, atSec), transform: clip.transform ?? { ...DEFAULT_OVERLAY_TRANSFORM } }
        } else {
          // The main track ripples: drop free-positioning fields.
          const { offsetSec: _o, transform: _t, ...rest } = clip
          void _o
          void _t
          moved = rest
        }

        return ts.map((t) => {
          if (t.id === src.id) return { ...t, clips: t.clips.filter((c) => c.id !== clipId) }
          if (t.id !== targetTrackId) return t
          if (t.kind === 'overlay') return { ...t, clips: [...t.clips, moved] }
          // Main track: insert at the index matching the drop time.
          const offsets = clipOffsets(t.clips)
          let idx = t.clips.length
          for (let i = 0; i < t.clips.length; i++) {
            if (offsets[i] + clipDuration(t.clips[i]) / 2 >= atSec) {
              idx = i
              break
            }
          }
          const next = [...t.clips]
          next.splice(idx, 0, moved)
          return { ...t, clips: next }
        })
      })
      setSelectedClipId(clipId)
    },
    [updateTracks, assetsById]
  )

  // --- Track-aware clip editing ---------------------------------------------------

  const dropAssetOnTrack = useCallback(
    (trackId: string, assetId: string, atSec: number): void => {
      const asset = assetsById.get(assetId)
      if (!asset) return
      const base = makeClip(asset)
      updateTracks((ts) =>
        ts.map((track) => {
          if (track.id !== trackId || track.locked) return track
          if (track.kind === 'overlay') {
            const clip: ClipDoc = {
              ...base,
              zooms: [],
              offsetSec: Math.max(0, atSec),
              transform: { ...DEFAULT_OVERLAY_TRANSFORM }
            }
            return { ...track, clips: [...track.clips, clip] }
          }
          const offsets = clipOffsets(track.clips)
          let index = track.clips.length
          for (let i = 0; i < track.clips.length; i++) {
            if (offsets[i] + clipDuration(track.clips[i]) / 2 >= atSec) {
              index = i
              break
            }
          }
          const clips = [...track.clips]
          clips.splice(index, 0, base)
          return { ...track, clips }
        })
      )
      setSelectedClipId(base.id)
    },
    [assetsById, makeClip, updateTracks]
  )

  const cutRangesOp = useCallback(
    (spans: { start: number; end: number }[]): void => {
      updateClips((cs) =>
        [...spans].sort((a, b) => b.start - a.start).reduce((acc, s) => cutRange(acc, s.start, s.end), cs)
      )
    },
    [updateClips]
  )

  // --- Media import (supapaste) ------------------------------------------------

  const addLoadedAssets = useCallback(
    async (loaded: LoadedAsset[], appendClips = true): Promise<void> => {
      const probed: LoadedAsset[] = []
      for (const a of loaded) {
        try {
          probed.push(await probeAsset(a))
        } catch (err) {
          console.error('probe failed', a.source, err)
        }
      }
      if (probed.length === 0) return
      setAssets((prev) => [...prev, ...probed])
      if (appendClips) {
        const newClips = probed.map((a) => ({
          id: newClipId(),
          assetId: a.id,
          inSec: 0,
          outSec: a.durationSec > 0 ? a.durationSec : IMAGE_CLIP_SEC,
          volume: 1,
          zooms: [],
          seeded: true
        }))
        updateClips((cs) => [...cs, ...newClips])
      }
    },
    [updateClips]
  )

  const renameAsset = useCallback((assetId: string, name: string): void => {
    const trimmed = name.trim()
    if (!trimmed) return
    setAssets((prev) => prev.map((a) => (a.id === assetId ? { ...a, name: trimmed } : a)))
  }, [])

  const deleteAssets = useCallback(
    async (assetIds: string[]): Promise<string[]> => {
      if (assetIds.length === 0) return []

      // Flush the latest renderer state first so the main process validates
      // against current assets, including media imported moments ago.
      const current = docRef.current
      await window.projects.save(project.folder, {
        ...project.doc,
        style: current.style as unknown as Record<string, unknown>,
        assets: assets.map(toRef),
        mediaFolders,
        tracks: current.tracks,
        clips: mainOf(current.tracks).clips
      })
      const result = await window.projects.deleteAssets(project.folder, assetIds)
      if (result.deletedIds.length === 0) return []

      const deleted = new Set(result.deletedIds)
      setPlayingBoth(false)
      for (const pooled of pool.all()) {
        if (!deleted.has(pooled.asset.id)) continue
        for (const element of [pooled.video, pooled.mic, pooled.camera]) element?.pause()
      }
      setAssets((previous) => previous.filter((asset) => !deleted.has(asset.id)))
      updateTracks((previous) =>
        previous.map((track) => ({
          ...track,
          clips: track.clips.filter((clip) => !deleted.has(clip.assetId))
        }))
      )
      setSelectedClipIds((current) =>
        current.filter((id) => {
          const clip = allClips(docRef.current.tracks).find((item) => item.id === id)
          return !(clip && deleted.has(clip.assetId))
        })
      )
      setFocusedAssetId((currentId) => (currentId && deleted.has(currentId) ? null : currentId))
      dirtyRef.current = true
      return result.deletedIds
    },
    [assets, mediaFolders, pool, project, setPlayingBoth, updateTracks]
  )

  const importPaths = useCallback(
    async (paths: string[]): Promise<void> => {
      const loaded = await window.projects.importFiles(project.folder, paths)
      await addLoadedAssets(loaded)
    },
    [project.folder, addLoadedAssets]
  )

  const importClipboard = useCallback(async (): Promise<void> => {
    const loaded = await window.projects.importClipboard(project.folder)
    await addLoadedAssets(loaded)
  }, [project.folder, addLoadedAssets])

  const importPathsRef = useRef(importPaths)
  importPathsRef.current = importPaths
  const importClipboardRef = useRef(importClipboard)
  importClipboardRef.current = importClipboard
  const pasteClipsRef = useRef(pasteClipsAtPlayhead)
  pasteClipsRef.current = pasteClipsAtPlayhead

  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      // Copied timeline clips take precedence; copying anything else since
      // will have replaced the custom clipboard format, so this reads false.
      if (pasteClipsRef.current()) {
        e.preventDefault()
        return
      }
      const files = Array.from(e.clipboardData?.files ?? [])
      const paths = files
        .map((f) => {
          try {
            return window.media.getFilePath(f)
          } catch {
            return ''
          }
        })
        .filter(Boolean)
      if (paths.length > 0) {
        e.preventDefault()
        void importPathsRef.current(paths)
        return
      }
      void importClipboardRef.current()
    }
    window.addEventListener('paste', onPaste)
    const offGlobal = window.projects.onPasteMedia(() => void importClipboardRef.current())
    // Files dropped on the notch pill are forwarded here to import into the
    // open project (the notch has no access to this window's in-memory doc).
    const offNotchDrop = window.editorEvents.onImportFiles((paths) => {
      if (paths.length > 0) void importPathsRef.current(paths)
    })
    return () => {
      window.removeEventListener('paste', onPaste)
      offGlobal()
      offNotchDrop()
    }
  }, [])

  // A recording finished while this project is open: append it as a clip.
  useEffect(
    () =>
      window.editorEvents.onRecordingLoaded((meta) => {
        void (async () => {
          const asset = await window.projects.loadRecordingAsset(project.folder, (meta as RecordingMeta).folder)
          if (!asset) return
          setAssets((prev) => (prev.some((a) => a.source === asset.source) ? prev : [...prev, asset]))
          const analysis = analyzeAsset(asset)
          const zooms = analysis ? segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity) : []
          updateClips((cs) => [
            ...cs,
            {
              id: newClipId(),
              assetId: asset.id,
              inSec: 0,
              outSec: asset.durationSec,
              volume: 1,
              zooms,
              seeded: true
            }
          ])
        })()
      }),
    [project.folder, updateClips]
  )

  // --- AI ----------------------------------------------------------------------

  const applyAiOps = useCallback(
    (ops: AiOp[]): string[] => {
      const { doc: next, notes } = reduceAiOps(docRef.current, ops, sequenceRef.current, assetsById)
      if (next !== docRef.current) updateDoc(next)
      return notes
    },
    [updateDoc, assetsById]
  )

  const ai = useAi({
    projectFolder: project.folder,
    getSequence: () => sequenceRef.current,
    getStyle: () => styleRef.current,
    getSummary: () =>
      JSON.stringify({
        durationSec: Number(sequenceRef.current.durationSec.toFixed(2)),
        style: styleRef.current,
        clips: sequenceRef.current.clips.map((c, i) => ({
          id: c.doc.id,
          index: i,
          name: c.asset.name,
          kind: c.asset.kind,
          globalStart: Number(c.offsetSec.toFixed(2)),
          globalEnd: Number((c.offsetSec + c.durationSec).toFixed(2)),
          sourceIn: Number(c.doc.inSec.toFixed(2)),
          sourceOut: Number(c.doc.outSec.toFixed(2)),
          volume: c.doc.volume ?? 1
        })),
        zooms: globalZoomsRef.current.map((z) => ({
          id: z.id,
          start: Number(z.start.toFixed(2)),
          end: Number(z.end.toFixed(2)),
          zoom: z.zoom,
          cx: z.cx,
          cy: z.cy
        }))
      }),
    applyOps: applyAiOps,
    cutRanges: cutRangesOp
  })

  // --- Export --------------------------------------------------------------------

  const firstAsset = sequence.clips[0]?.asset
  const exportOutput = useMemo(
    () => outputDimensions(style.aspect, firstAsset?.width || 1920, firstAsset?.height || 1080, style.crop),
    [style.aspect, style.crop, firstAsset]
  )
  const output = useMemo(
    () =>
      screenCropMode
        ? outputDimensions(style.aspect, firstAsset?.width || 1920, firstAsset?.height || 1080)
        : exportOutput,
    [screenCropMode, style.aspect, firstAsset, exportOutput]
  )

  const startExport = async (): Promise<void> => {
    setPlayingBoth(false)
    syncToTime(timeRef.current, false)
    setExportState({ phase: 'running', progress: 0 })
    try {
      const buffer = await exportMp4({
        sequence: sequenceRef.current,
        style,
        outputWidth: exportOutput.width,
        outputHeight: exportOutput.height,
        onProgress: (p) => setExportState({ phase: 'running', progress: p })
      })
      const path = await window.recorder.saveExport(buffer, `${project.doc.name.replace(/[^\w\s-]/g, '') || 'export'}.mp4`)
      setExportState(path ? { phase: 'done', path } : { phase: 'idle' })
    } catch (err) {
      alert(`Export failed: ${err instanceof Error ? err.message : err}`)
      setExportState({ phase: 'idle' })
    }
  }

  const startExportRef = useRef(startExport)
  startExportRef.current = startExport
  useEffect(() => window.editorEvents.onExportRequested(() => void startExportRef.current()), [])

  // --- Keyboard -------------------------------------------------------------------

  const selectedZoomIdRef = useRef(selectedZoomId)
  selectedZoomIdRef.current = selectedZoomId
  const runHistoryAction = useCallback(
    (action: 'undo' | 'redo'): void => {
      const active = document.activeElement
      const isTextEditor =
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        (active instanceof HTMLElement && active.isContentEditable)
      if (isTextEditor) {
        document.execCommand(action)
        return
      }
      if (action === 'undo') undo()
      else redo()
    },
    [undo, redo]
  )
  useEffect(() => window.editorEvents.onHistoryRequested(runHistoryAction), [runHistoryAction])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
      if (e.key === 'Escape' && previewFullscreenRef.current) {
        e.preventDefault()
        setPreviewFullscreen(false)
        return
      }
      if (previewModeRef.current === 'file') return
      if (e.key === 'Escape' && screenCropModeRef.current) {
        e.preventDefault()
        screenCropDraftRef.current = null
        setScreenCropMode(false)
        setPreviewCursor('default')
        dirtyRef.current = true
      } else if (e.key === 'Escape' && cropModeClipIdRef.current) {
        e.preventDefault()
        setCropModeClipId(null)
        dirtyRef.current = true
      } else if (e.code === 'Space') {
        e.preventDefault()
        // A focused button (transport, zoom, split…) also activates on Space,
        // firing its own click — that second toggle would cancel this one out
        // into a no-op. Drop its focus so only playback toggles.
        const active = document.activeElement
        if (active instanceof HTMLElement && active.tagName === 'BUTTON') active.blur()
        togglePlay()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        runHistoryAction(e.shiftKey ? 'redo' : 'undo')
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'y') {
        e.preventDefault()
        runHistoryAction('redo')
      } else if (e.key.toLowerCase() === 's' && !e.metaKey && !e.ctrlKey) {
        splitAtPlayhead()
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && !selectedZoomIdRef.current) {
        removeSelectedClips()
      } else if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
        e.preventDefault()
        const dir = e.key === 'ArrowRight' ? 1 : -1
        // ⌘←/→ jump to the timeline ends; ⇧ steps a full second; plain arrows
        // step one frame.
        if (e.metaKey || e.ctrlKey) stepTo(dir < 0 ? 0 : sequenceRef.current.durationSec)
        else stepTo(timeRef.current + dir * (e.shiftKey ? 1 : FRAME_STEP_SEC))
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        // Previous/next edit point (clip or overlay edge), as in the big NLEs.
        e.preventDefault()
        if (playingRef.current) setPlayingBoth(false)
        seekToEdge(e.key === 'ArrowDown' ? 1 : -1)
      } else if (e.key === 'Home') {
        e.preventDefault()
        stepTo(0)
      } else if (e.key === 'End') {
        e.preventDefault()
        stepTo(sequenceRef.current.durationSec)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, runHistoryAction, splitAtPlayhead, removeSelectedClips, stepTo, seekToEdge, setPlayingBoth])

  // Direct-manipulation pointer handlers for the preview canvas (overlay
  // move/resize/crop, screen crop editor, hover cursor, zoom retarget) live in
  // useCanvasInteractions; they read live preview state via the refs/values below.
  const { beginOverlayDrag, toggleOverlayCrop, updateOverlayCursor, retargetFromCanvas } =
    useCanvasInteractions({
      canvasRef,
      sequenceRef,
      timeRef,
      styleRef,
      screenCropModeRef,
      screenCropDraftRef,
      selectedZoomIdRef,
      selectedClipIdRef,
      cropModeClipIdRef,
      dirtyRef,
      selectedZoomId,
      style,
      setStyle,
      setSelectedClipId,
      setCropModeClipId,
      setSelectedZoomId,
      setPreviewCursor,
      patchClipAnywhere,
      updateZoom
    })

  // --- Derived view state ------------------------------------------------------------

  const timelineTracks = useMemo<TimelineTrack[]>(() => {
    const clipView = (doc: ClipDoc, offsetSec: number, durationSec: number): TimelineClip | null => {
      const asset = assetsById.get(doc.assetId)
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
  }, [sequence, tracks, assetsById])

  const selectedClip = allClips(tracks).find((c) => c.id === selectedClipId) ?? null
  const focusedAsset = assets.find((asset) => asset.id === focusedAssetId) ?? null
  const hasWebcam = sequence.clips.some((c) => Boolean(c.asset.cameraUrl))

  useEffect(() => {
    if (focusedAssetId && !assets.some((asset) => asset.id === focusedAssetId)) {
      setFocusedAssetId(null)
      setPreviewMode('project')
    }
  }, [assets, focusedAssetId])

  // Redraw when selection changes (overlay outlines live on the canvas).
  useEffect(() => {
    if (cropModeClipId && cropModeClipId !== selectedClipId) setCropModeClipId(null)
    dirtyRef.current = true
  }, [selectedClipId, cropModeClipId])

  const toggleScreenCrop = (): void => {
    screenCropDraftRef.current = null
    const entering = !screenCropMode
    if (entering) {
      setPlayingBoth(false)
      syncToTime(timeRef.current, false)
      setSelectedZoomId(null)
      setSelectedClipId(null)
      setCropModeClipId(null)
    }
    setScreenCropMode(entering)
    setPreviewCursor('default')
    dirtyRef.current = true
  }

  const resetScreenCrop = (): void => {
    screenCropDraftRef.current = null
    setStyle({ ...styleRef.current, crop: undefined })
    dirtyRef.current = true
  }

  const changePreviewMode = (mode: 'project' | 'file'): void => {
    if (mode === 'file' && !focusedAsset) return
    if (mode === 'file' && playingRef.current) {
      setPlayingBoth(false)
      syncToTime(timeRef.current, false)
    }
    setPreviewMode(mode)
  }

  const focusAsset = (assetId: string | null): void => {
    setFocusedAssetId(assetId)
    if (!assetId) {
      setPreviewMode('project')
      return
    }
    if (playingRef.current) {
      setPlayingBoth(false)
      syncToTime(timeRef.current, false)
    }
    setPreviewMode('file')
  }

  return (
    <div
      className="flex min-h-0 flex-1 flex-col"
      onDragOver={(e) => {
        if (e.dataTransfer.types.includes('Files')) e.preventDefault()
      }}
      onDrop={(e) => {
        const files = Array.from(e.dataTransfer.files)
        const paths = files
          .map((f) => {
            try {
              return window.media.getFilePath(f)
            } catch {
              return ''
            }
          })
          .filter(Boolean)
        if (paths.length > 0) {
          e.preventDefault()
          void importPaths(paths)
        }
      }}
    >
      <EditorHeader
        title={project.doc.name}
        onBack={onBack}
        onExport={() => void startExport()}
        exportDisabled={exportState.phase === 'running' || !mediaReady || sequence.durationSec <= 0}
      />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div
          className="grid min-h-0 flex-1 overflow-hidden"
          style={{
            gridTemplateColumns: `${mediaPanelWidth}px var(--spacing-editor-gutter) minmax(0, 1fr) var(--spacing-editor-gutter) ${inspectorWidth}px`
          }}
        >
          <aside aria-label="Media panel" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg">
            <MediaPanel
              assets={assets}
              onAdd={(assetId) => insertAssetClip(assetId)}
              onImportPaths={(paths) => void importPaths(paths)}
              onRename={renameAsset}
              onFocusAsset={focusAsset}
              folders={mediaFolders}
              onAssetsChange={setAssets}
              onFoldersChange={setMediaFolders}
              onDeleteAssets={deleteAssets}
            />
          </aside>

          <div
            role="separator"
            aria-label="Resize media panel"
            aria-orientation="vertical"
            className="group relative z-10 min-h-0 cursor-col-resize touch-none"
            onPointerDown={(e) => startPanelResize('left', e)}
            onPointerMove={onPanelResizeMove}
            onPointerUp={endPanelResize}
            onPointerCancel={endPanelResize}
            title="Drag to resize media panel"
          >
            <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-accent" />
          </div>

          <PreviewPane
            previewMode={previewMode}
            onModeChange={changePreviewMode}
            focusedAsset={focusedAsset}
            aspect={style.aspect}
            onAspectChange={(a) => setStyle({ ...style, aspect: a })}
            cropActive={screenCropMode}
            cropApplied={!isFullSourceCrop(style.crop)}
            onToggleCrop={toggleScreenCrop}
            onResetCrop={resetScreenCrop}
            previewHostRef={previewHostRef}
            canvasRef={canvasRef}
            previewFullscreen={previewFullscreen}
            setPreviewFullscreen={setPreviewFullscreen}
            output={output}
            mediaReady={mediaReady}
            poolError={pool.error}
            onRetry={pool.retry}
            onBack={onBack}
            selectedZoomId={selectedZoomId}
            screenCropMode={screenCropMode}
            previewCursor={previewCursor}
            setPreviewCursor={setPreviewCursor}
            screenCropModeRef={screenCropModeRef}
            selectedZoomIdRef={selectedZoomIdRef}
            dirtyRef={dirtyRef}
            onCanvasClick={retargetFromCanvas}
            onCanvasPointerDown={beginOverlayDrag}
            onCanvasPointerMove={updateOverlayCursor}
            onCanvasDoubleClick={toggleOverlayCrop}
            scrub={scrub}
            togglePlay={togglePlay}
            playing={playing}
            time={time}
            durationSec={sequence.durationSec}
          />

          <div
            role="separator"
            aria-label="Resize inspector panel"
            aria-orientation="vertical"
            className="group relative z-10 min-h-0 cursor-col-resize touch-none"
            onPointerDown={(e) => startPanelResize('right', e)}
            onPointerMove={onPanelResizeMove}
            onPointerUp={endPanelResize}
            onPointerCancel={endPanelResize}
            title="Drag to resize inspector panel"
          >
            <div className="absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-border transition-colors group-hover:bg-accent" />
          </div>

          <aside aria-label="Inspector panel" className="flex min-h-0 min-w-0 flex-row overflow-hidden bg-bg">
            <InspectorTabs
              tab={inspectorTab}
              onTab={setInspectorTab}
              className="mt-editor-gap mb-editor-edge ml-0.5 flex-shrink-0"
            />
            <Inspector
              tab={inspectorTab}
              style={style}
              onChange={setStyle}
              duration={sequence.durationSec}
              currentTime={time}
              onSeek={scrub}
              zooms={globalZooms}
              selectedZoomId={selectedZoomId}
              onSelectZoom={setSelectedZoomId}
              onUpdateZoom={updateZoom}
              onRemoveZoom={removeZoom}
              onRedetectZooms={redetectZooms}
              selectedClip={selectedClip}
              onSetClipVolume={(clipId, volume) => patchClipAnywhere(clipId, (c) => ({ ...c, volume }))}
              hasWebcam={hasWebcam}
              ai={ai}
            />
          </aside>
        </div>

        <TimelinePane
          height={timelineHeight}
          onStartResize={startTimelineResize}
          onResizeMove={onTimelineResizeMove}
          onEndResize={endTimelineResize}
          onSplit={splitAtPlayhead}
          canSplit={mediaReady}
          onDelete={removeSelectedClips}
          canDelete={selectedClipIds.length > 0}
          onUndo={undo}
          canUndo={canUndo}
          onRedo={redo}
          canRedo={canRedo}
          timelineZoom={timelineZoom}
          onTimelineZoom={setTimelineZoom}
          duration={sequence.durationSec}
          currentTime={time}
          playing={playing}
          onSeek={scrub}
          ready={mediaReady}
          tracks={timelineTracks}
          selectedClipIds={selectedClipIds}
          onSelectClip={(id, additive) => {
            setSelectedClipIds((current) => {
              if (!additive) return [id]
              return current.includes(id) ? current.filter((x) => x !== id) : [...current, id]
            })
            setSelectedZoomId(null)
          }}
          onSelectClips={(ids) => {
            setSelectedClipIds(ids)
            if (ids.length > 0) setSelectedZoomId(null)
          }}
          onMoveClip={moveClipWithinTrack}
          onTrimClip={trimClipEdge}
          onDropAsset={dropAssetOnTrack}
          onReparent={moveClipToTrack}
          onToggleTrack={toggleTrack}
          onAddTrack={addOverlayTrack}
          onRemoveTrack={removeOverlayTrack}
          onReorderTrack={reorderOverlayTrack}
          zooms={globalZooms}
          selectedZoomId={selectedZoomId}
          onSelectZoom={(id) => {
            setSelectedZoomId(id)
            if (id) setSelectedClipId(null)
          }}
          onChangeZoom={updateZoom}
          onAddZoom={addZoom}
          onRemoveZoom={removeZoom}
        />

        {exportState.phase === 'running' && (
          <Modal>
            <h3>Exporting…</h3>
            <ProgressBar value={exportState.progress} />
            <p>{Math.round(exportState.progress * 100)}%</p>
          </Modal>
        )}
        {exportState.phase === 'done' && (
          <Modal onClose={() => setExportState({ phase: 'idle' })}>
            <h3>Saved</h3>
            <p className="text-center text-[12px] break-all text-fg-dim">{exportState.path}</p>
            <Button variant="primary" fullWidth onClick={() => setExportState({ phase: 'idle' })}>
              Done
            </Button>
          </Modal>
        )}
      </div>
    </div>
  )
}
