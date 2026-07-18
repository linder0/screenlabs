import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssetKind,
  AssetRef,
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
import { fillBackground } from '@/engine/backgrounds'
import {
  drawOverlays,
  drawScene,
  drawSourceCropEditor,
  overlayRect,
  type OverlayDraw,
  type WebcamOverlay
} from '@/engine/compositor'
import { isFullSourceCrop, normalizeSourceCrop } from '@/engine/crop'
import {
  clipDuration,
  clipOffsets,
  cutRange,
  moveClip,
  moveClipOnTrack,
  MIN_CLIP_LEN,
  splitTrackAt,
  trimClipOnTrack,
  trackAcceptsKind
} from '@/engine/edits'
import { exportMp4 } from '@/engine/exporter'
import { canvasPointToVideo, computeCardLayout } from '@/engine/layout'
import {
  analyzeAsset,
  buildSequence,
  DEFAULT_OVERLAY_TRANSFORM,
  type AssetAnalysis,
  type Sequence
} from '@/engine/sequence'
import { outputDimensions, styleFromDoc, type StyleSettings, type ZoomRegion } from '@/engine/types'
import { formatTime } from '@/util/format'
import { useAi, type AiOp } from '@/util/useAi'
import { useHistory } from '@/util/useHistory'
import { useMediaPool } from '@/util/useMediaPool'
import { ScissorsIcon, TrashIcon } from '@/components/icons'
import { Button, Modal, ProgressBar, RangeInput, Spinner } from '@/ui'
import EditorHeader from './EditorHeader'
import FilePreview from './FilePreview'
import Inspector, { InspectorTabs, type TabId } from './inspector/Inspector'
import MediaPanel from './MediaPanel'
import PreviewToolbar from './PreviewToolbar'
import Timeline, { type TimelineTrack } from './timeline/Timeline'
import type { TimelineClip } from './timeline/ClipsLane'

/** Preview renders at a capped size; export always uses full output resolution. */
const PREVIEW_MAX_W = 1400
const PREVIEW_MAX_H = 760
/** The preview column never gives up more than this to the side panels. */
const PREVIEW_MIN_COL_W = 460
const TIMELINE_MIN_HEIGHT = 160
/** Overlay rows are 40px tall with a 6px gap between timeline rows. */
const TIMELINE_OVERLAY_ROW_HEIGHT = 46
/** Default clip length for still images dropped on the timeline. */
const IMAGE_CLIP_SEC = 4

type ExportState = { phase: 'idle' } | { phase: 'running'; progress: number } | { phase: 'done'; path: string }

/** The undoable editor document: everything a user edit can change. */
interface EditorDoc {
  style: StyleSettings
  tracks: TrackDoc[]
}

const newClipId = (): string => `clip-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`
const newTrackId = (): string => `track-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`

const mainOf = (tracks: TrackDoc[]): TrackDoc => tracks.find((t) => t.kind === 'main') ?? tracks[0]

const allClips = (tracks: TrackDoc[]): ClipDoc[] => tracks.flatMap((t) => t.clips)

/** Zooms are addressed globally as clipId::zoomId (split clips share zoom ids). */
const zoomGid = (clipId: string, zoomId: string): string => `${clipId}::${zoomId}`
const parseZoomGid = (g: string): [string, string] => {
  const i = g.indexOf('::')
  return [g.slice(0, i), g.slice(i + 2)]
}

const toRef = (a: LoadedAsset): AssetRef => ({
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

const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v))

export default function EditScreen({
  project,
  onBack
}: {
  project: ProjectMeta
  onBack: () => void
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const previewHostRef = useRef<HTMLDivElement>(null)
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 })
  const [previewCursor, setPreviewCursor] = useState('default')
  // When paused, the canvas only needs redrawing after a change (scrub, seek,
  // style edit) — this flag avoids burning a full-res redraw every frame at idle.
  const dirtyRef = useRef(true)
  const [playing, setPlaying] = useState(false)
  const playingRef = useRef(false)
  const [time, setTime] = useState(0)
  const timeRef = useRef(0)
  // Wall-clock base for image clips (they have no media clock to follow).
  const wallBaseRef = useRef<{ wall: number; t: number } | null>(null)
  const [exportState, setExportState] = useState<ExportState>({ phase: 'idle' })
  const [previewMode, setPreviewMode] = useState<'project' | 'file'>('project')
  const previewModeRef = useRef(previewMode)
  previewModeRef.current = previewMode
  const [focusedAssetId, setFocusedAssetId] = useState<string | null>(null)
  const [selectedZoomId, setSelectedZoomId] = useState<string | null>(null)
  const [selectedClipId, setSelectedClipId] = useState<string | null>(null)
  const selectedClipIdRef = useRef<string | null>(null)
  selectedClipIdRef.current = selectedClipId
  const [cropModeClipId, setCropModeClipId] = useState<string | null>(null)
  const cropModeClipIdRef = useRef<string | null>(null)
  cropModeClipIdRef.current = cropModeClipId
  const [screenCropMode, setScreenCropMode] = useState(false)
  const screenCropModeRef = useRef(false)
  screenCropModeRef.current = screenCropMode
  const screenCropDraftRef = useRef<SourceCrop | null>(null)
  const [inspectorTab, setInspectorTab] = useState<TabId>('background')
  const [timelineZoom, setTimelineZoom] = useState(1)
  const [mediaPanelWidth, setMediaPanelWidth] = useState(260)
  const mediaPanelWidthRef = useRef(mediaPanelWidth)
  mediaPanelWidthRef.current = mediaPanelWidth
  const [inspectorWidth, setInspectorWidth] = useState(420)
  const inspectorWidthRef = useRef(inspectorWidth)
  inspectorWidthRef.current = inspectorWidth
  const [timelineHeight, setTimelineHeight] = useState(220)
  const timelineContentHeightRef = useRef(TIMELINE_MIN_HEIGHT)

  // Both side panels are independently resizable. Pointer capture keeps the
  // drag active while crossing the preview canvas.
  const resizeRef = useRef<{ panel: 'left' | 'right'; startX: number; startW: number } | null>(null)
  const startPanelResize = useCallback(
    (panel: 'left' | 'right', e: React.PointerEvent<HTMLDivElement>): void => {
      e.preventDefault()
      resizeRef.current = {
        panel,
        startX: e.clientX,
        startW: panel === 'left' ? mediaPanelWidthRef.current : inspectorWidthRef.current
      }
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'col-resize'
    },
    []
  )
  const onPanelResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    const r = resizeRef.current
    if (!r) return
    const delta = e.clientX - r.startX
    // Neither panel may push the preview column below its minimum width.
    const budget = window.innerWidth - PREVIEW_MIN_COL_W
    if (r.panel === 'left') {
      setMediaPanelWidth(clamp(r.startW + delta, 220, Math.min(440, budget - inspectorWidthRef.current)))
    } else {
      setInspectorWidth(clamp(r.startW - delta, 320, Math.min(720, budget - mediaPanelWidthRef.current)))
    }
  }, [])
  const endPanelResize = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!resizeRef.current) return
    resizeRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Capture may already be gone; ignore.
    }
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])

  // When the window shrinks, squeeze the side panels back down so the preview
  // column never collapses and the toolbar/canvas never overlap the panels.
  useEffect(() => {
    const fit = (): void => {
      const budget = window.innerWidth - PREVIEW_MIN_COL_W
      setInspectorWidth((w) => clamp(w, 320, Math.max(320, budget - mediaPanelWidthRef.current)))
      setMediaPanelWidth((w) => clamp(w, 220, Math.max(220, budget - inspectorWidthRef.current)))
    }
    fit()
    window.addEventListener('resize', fit)
    return () => window.removeEventListener('resize', fit)
  }, [])

  const timelineResizeRef = useRef<{ startY: number; startH: number } | null>(null)
  const startTimelineResize = useCallback(
    (e: React.PointerEvent<HTMLDivElement>): void => {
      e.preventDefault()
      timelineResizeRef.current = { startY: e.clientY, startH: timelineHeight }
      e.currentTarget.setPointerCapture(e.pointerId)
      document.body.style.userSelect = 'none'
      document.body.style.cursor = 'row-resize'
    },
    [timelineHeight]
  )
  const onTimelineResizeMove = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    const r = timelineResizeRef.current
    if (!r) return
    const viewportMax = Math.max(TIMELINE_MIN_HEIGHT, window.innerHeight - 260)
    const maxHeight = Math.min(viewportMax, timelineContentHeightRef.current)
    setTimelineHeight(clamp(r.startH + (r.startY - e.clientY), TIMELINE_MIN_HEIGHT, maxHeight))
  }, [])
  const endTimelineResize = useCallback((e: React.PointerEvent<HTMLDivElement>): void => {
    if (!timelineResizeRef.current) return
    timelineResizeRef.current = null
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Capture may already be gone; ignore.
    }
    document.body.style.userSelect = ''
    document.body.style.cursor = ''
  }, [])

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
  const timelineContentHeight =
    TIMELINE_MIN_HEIGHT + tracks.filter((track) => track.kind === 'overlay').length * TIMELINE_OVERLAY_ROW_HEIGHT
  timelineContentHeightRef.current = timelineContentHeight
  useEffect(() => {
    setTimelineHeight((current) => Math.min(current, timelineContentHeight))
  }, [timelineContentHeight])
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

  const setPlayingBoth = useCallback((p: boolean): void => {
    playingRef.current = p
    setPlaying(p)
  }, [])

  /** Route audio and seek/park every pooled element for global time t.
   * Both the main clip and any active overlay clips get synced elements. */
  const syncToTime = useCallback(
    (t: number, andPlay: boolean): void => {
      const seq = sequenceRef.current
      const hit = seq.clipAt(t)
      // assetId -> playback intent at t. Main wins if an asset appears twice.
      const active = new Map<string, { sourceT: number; volume: number; muted: boolean; isMain: boolean }>()
      for (const { overlay, sourceT } of seq.overlaysAt(t)) {
        active.set(overlay.asset.id, {
          sourceT,
          volume: clamp(overlay.doc.volume ?? 1, 0, 1),
          muted: overlay.track.muted || !overlay.asset.hasAudio,
          isMain: false
        })
      }
      if (hit) {
        active.set(hit.clip.asset.id, {
          sourceT: hit.sourceT,
          volume: clamp(hit.clip.doc.volume ?? 1, 0, 1),
          muted: !hit.clip.asset.hasAudio || styleRef.current.muteSystem || seq.mainMuted,
          isMain: true
        })
      }

      for (const pooled of pool.all()) {
        const intent = active.get(pooled.asset.id)
        if (!intent) {
          for (const el of [pooled.video, pooled.mic, pooled.camera]) {
            if (el && !el.paused) el.pause()
          }
          continue
        }
        if (pooled.video) {
          pooled.video.muted = intent.muted
          pooled.video.volume = intent.volume
        }
        if (pooled.mic) {
          pooled.mic.muted = !intent.isMain || styleRef.current.muteMic || seq.mainMuted
          pooled.mic.volume = intent.volume
        }
        // Companion tracks only follow the main clip.
        const els = intent.isMain ? [pooled.video, pooled.mic, pooled.camera] : [pooled.video]
        for (const el of els) {
          if (!el) continue
          if (Math.abs(el.currentTime - intent.sourceT) > 0.05) {
            try {
              el.currentTime = intent.sourceT
            } catch {
              // Not seekable yet; the seeked handler will redraw once it is.
            }
          }
          if (andPlay) void el.play().catch(() => {})
        }
        if (!intent.isMain && !andPlay) {
          for (const el of [pooled.mic, pooled.camera]) {
            if (el && !el.paused) el.pause()
          }
        }
      }

      // No main media clock at t (image clip, or past the main track's end):
      // playback advances on the wall clock instead.
      wallBaseRef.current = andPlay && (!hit || !pool.get(hit.clip.asset.id)?.video)
        ? { wall: performance.now(), t }
        : null
      dirtyRef.current = true
    },
    [pool]
  )

  const scrub = useCallback(
    (t: number): void => {
      const clamped = clamp(t, 0, sequenceRef.current.durationSec)
      timeRef.current = clamped
      setTime(clamped)
      syncToTime(clamped, playingRef.current)
    },
    [syncToTime]
  )

  const togglePlay = useCallback((): void => {
    if (sequenceRef.current.durationSec <= 0) return
    if (playingRef.current) {
      setPlayingBoth(false)
      syncToTime(timeRef.current, false)
      return
    }
    let t = timeRef.current
    if (t >= sequenceRef.current.durationSec - 0.05) t = 0
    timeRef.current = t
    setTime(t)
    setPlayingBoth(true)
    syncToTime(t, true)
  }, [setPlayingBoth, syncToTime])

  // Render loop: advance global time from the active clip's media clock (or
  // wall clock for images), hop across clip boundaries, and draw dirty frames.
  useEffect(() => {
    let raf = 0
    const drawFrame = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void => {
      const t = clamp(timeRef.current, 0, sequence.durationSec)
      const hit = sequence.mainHidden ? null : sequence.clipAt(t)
      const pooled = hit ? pool.get(hit.clip.asset.id) : undefined
      const ready = hit ? pool.readyIds.has(hit.clip.asset.id) : false
      const source = ready ? (pooled?.video ?? pooled?.image) : undefined

      // Overlay-track clips active at t (kept seeked while paused).
      const overlayDraws: OverlayDraw[] = []
      const theme = getComputedStyle(document.documentElement)
      const selectionColor = theme.getPropertyValue('--color-fg').trim() || '#f2f2ec'
      const selectionHandleOutline = theme.getPropertyValue('--color-bg').trim() || '#0a0a09'
      for (const { overlay, sourceT } of sequence.overlaysAt(t)) {
        const oPooled = pool.get(overlay.asset.id)
        if (!oPooled || !pool.readyIds.has(overlay.asset.id)) continue
        const oSource = oPooled.video ?? oPooled.image
        if (!oSource) continue
        if (oPooled.video && !playingRef.current && Math.abs(oPooled.video.currentTime - sourceT) > 0.1) {
          try {
            oPooled.video.currentTime = sourceT
          } catch {
            // Not seekable yet.
          }
        }
        overlayDraws.push({
          source: oSource,
          sourceWidth: overlay.asset.width,
          sourceHeight: overlay.asset.height,
          ...overlay.transform,
          selected: overlay.doc.id === selectedClipIdRef.current,
          cropEditing: overlay.doc.id === cropModeClipIdRef.current,
          selectionColor,
          selectionHandleOutline
        })
      }

      if (!hit || !source) {
        fillBackground(ctx, canvas.width, canvas.height, styleRef.current.background)
        drawOverlays(ctx, overlayDraws, canvas.width, canvas.height)
        return
      }
      if (screenCropModeRef.current) {
        const crop = normalizeSourceCrop(screenCropDraftRef.current ?? styleRef.current.crop)
        const cropEditorStyle = { ...styleRef.current, crop: undefined }
        const cropEditorFrame = {
          ...sequence.evaluate(t),
          camera: { cx: 0.5, cy: 0.5, zoom: 1 },
          cursor: { x: 0.5, y: 0.5, visible: false, pressed: false },
          ripples: []
        }
        drawScene(
          ctx,
          source,
          cropEditorFrame,
          cropEditorStyle,
          canvas.width,
          canvas.height,
          hit.clip.asset.width,
          hit.clip.asset.height
        )
        const layout = computeCardLayout({
          style: cropEditorStyle,
          camera: cropEditorFrame.camera,
          canvasWidth: canvas.width,
          canvasHeight: canvas.height,
          videoWidth: hit.clip.asset.width,
          videoHeight: hit.clip.asset.height
        })
        drawSourceCropEditor(
          ctx,
          layout,
          crop,
          canvas.width,
          canvas.height,
          selectionColor,
          selectionHandleOutline
        )
        return
      }
      let webcam: WebcamOverlay | null = null
      if (styleRef.current.webcamEnabled && pooled?.camera) {
        const cam = pooled.camera
        if (!playingRef.current && Math.abs(cam.currentTime - hit.sourceT) > 0.1) {
          try {
            cam.currentTime = hit.sourceT
          } catch {
            // Not seekable yet.
          }
        }
        if (cam.readyState >= 2 && cam.videoWidth > 0) {
          webcam = { source: cam, sourceWidth: cam.videoWidth, sourceHeight: cam.videoHeight }
        }
      }
      drawScene(
        ctx,
        source,
        sequence.evaluate(t),
        styleRef.current,
        canvas.width,
        canvas.height,
        hit.clip.asset.width,
        hit.clip.asset.height,
        webcam,
        overlayDraws
      )
    }

    const loop = (): void => {
      const canvas = canvasRef.current
      const ctx = canvas?.getContext('2d')
      if (playingRef.current) {
        const hit = sequence.clipAt(timeRef.current)
        if (!hit) {
          // Past the main track's end: overlays may extend further, so keep
          // advancing on the wall clock until the sequence truly ends.
          if (wallBaseRef.current && timeRef.current < sequence.durationSec - 1 / 120) {
            timeRef.current = Math.min(
              sequence.durationSec,
              (performance.now() - wallBaseRef.current.wall) / 1000 + wallBaseRef.current.t
            )
            setTime(timeRef.current)
          } else {
            timeRef.current = Math.min(timeRef.current, sequence.durationSec)
            setPlayingBoth(false)
            syncToTime(timeRef.current, false)
            setTime(timeRef.current)
          }
        } else {
          const pooled = pool.get(hit.clip.asset.id)
          let localT: number
          if (pooled?.video) {
            // While a seek is in flight, currentTime still reports the old
            // position — using it would falsely trip the boundary check.
            localT = pooled.video.seeking
              ? hit.localT
              : pooled.video.currentTime - hit.clip.doc.inSec
          } else if (wallBaseRef.current) {
            localT = (performance.now() - wallBaseRef.current.wall) / 1000 + wallBaseRef.current.t - hit.clip.offsetSec
          } else {
            localT = hit.localT
          }
          const ended = pooled?.video?.ended ?? false
          if ((localT >= hit.clip.durationSec - 1 / 120 && !pooled?.video?.seeking) || ended) {
            const idx = sequence.clips.indexOf(hit.clip)
            const next = sequence.clips[idx + 1]
            if (next) {
              timeRef.current = next.offsetSec + 0.0001
              syncToTime(timeRef.current, true)
            } else if (sequence.durationSec > hit.clip.offsetSec + hit.clip.durationSec + 1 / 60) {
              // Overlays extend past the last main clip; continue on wall clock.
              timeRef.current = hit.clip.offsetSec + hit.clip.durationSec + 0.0001
              syncToTime(timeRef.current, true)
            } else {
              timeRef.current = sequence.durationSec
              setPlayingBoth(false)
              syncToTime(timeRef.current, false)
            }
          } else {
            timeRef.current = hit.clip.offsetSec + Math.max(0, localT)
          }
          setTime(timeRef.current)
        }
        dirtyRef.current = true
      }
      if (canvas && ctx && dirtyRef.current) {
        drawFrame(ctx, canvas)
        dirtyRef.current = false
      }
      raf = requestAnimationFrame(loop)
    }
    dirtyRef.current = true
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [sequence, style, pool, pool.readyIds, mediaReady, setPlayingBoth, syncToTime])

  // Re-route audio when mutes/volumes/tracks change mid-session.
  useEffect(() => {
    syncToTime(timeRef.current, playingRef.current)
  }, [style.muteMic, style.muteSystem, tracks, syncToTime])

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

  const removeSelectedClip = useCallback((): void => {
    setSelectedClipId((id) => {
      if (id) updateTracks((ts) => ts.map((t) => ({ ...t, clips: t.clips.filter((c) => c.id !== id) })))
      return null
    })
  }, [updateTracks])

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
      setSelectedClipId((currentId) => {
        if (!currentId) return null
        const clip = allClips(docRef.current.tracks).find((item) => item.id === currentId)
        return clip && deleted.has(clip.assetId) ? null : currentId
      })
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

  useEffect(() => {
    const onPaste = (e: ClipboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA') return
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

  useEffect(() => {
    const host = previewHostRef.current
    if (!host) return
    const updateBounds = (width: number, height: number): void => {
      setPreviewBounds((current) =>
        current.width === width && current.height === height ? current : { width, height }
      )
    }
    updateBounds(host.clientWidth, host.clientHeight)
    const observer = new ResizeObserver(([entry]) => {
      updateBounds(entry.contentRect.width, entry.contentRect.height)
    })
    observer.observe(host)
    return () => observer.disconnect()
  }, [])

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
        removeSelectedClip()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, runHistoryAction, splitAtPlayhead, removeSelectedClip])

  // Main-screen crop editing always shows the full source and manipulates a
  // normalized selection rectangle, so previously cropped pixels remain easy
  // to restore without changing the output destructively.
  const beginScreenCropDrag = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current
    const hit = sequenceRef.current.clipAt(timeRef.current)
    if (!canvas || !hit || e.button !== 0) return
    e.preventDefault()

    const bounds = canvas.getBoundingClientRect()
    const px = ((e.clientX - bounds.left) / bounds.width) * canvas.width
    const py = ((e.clientY - bounds.top) / bounds.height) * canvas.height
    const crop = normalizeSourceCrop(styleRef.current.crop)
    const cropEditorStyle = { ...styleRef.current, crop: undefined }
    const layout = computeCardLayout({
      style: cropEditorStyle,
      camera: { cx: 0.5, cy: 0.5, zoom: 1 },
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      videoWidth: hit.clip.asset.width,
      videoHeight: hit.clip.asset.height
    })
    const r = {
      x: layout.cardX + crop.x * layout.cardW,
      y: layout.cardY + crop.y * layout.cardH,
      w: crop.width * layout.cardW,
      h: crop.height * layout.cardH
    }
    const handleRadius = 10 * (canvas.width / Math.max(1, bounds.width))
    const nearLeft = Math.abs(px - r.x) <= handleRadius && py >= r.y - handleRadius && py <= r.y + r.h + handleRadius
    const nearRight =
      Math.abs(px - (r.x + r.w)) <= handleRadius && py >= r.y - handleRadius && py <= r.y + r.h + handleRadius
    const nearTop = Math.abs(py - r.y) <= handleRadius && px >= r.x - handleRadius && px <= r.x + r.w + handleRadius
    const nearBottom =
      Math.abs(py - (r.y + r.h)) <= handleRadius && px >= r.x - handleRadius && px <= r.x + r.w + handleRadius
    const inside = px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
    const moving = inside && !nearLeft && !nearRight && !nearTop && !nearBottom
    if (!moving && !nearLeft && !nearRight && !nearTop && !nearBottom) return

    const [startNx, startNy] = canvasPointToVideo(
      layout,
      hit.clip.asset.width,
      hit.clip.asset.height,
      px,
      py
    )
    const minWidth = Math.max(0.01, (24 * (canvas.width / Math.max(1, bounds.width))) / layout.cardW)
    const minHeight = Math.max(0.01, (24 * (canvas.height / Math.max(1, bounds.height))) / layout.cardH)
    let finalCrop = crop
    let changed = false
    const point = (ev: PointerEvent): [number, number] => {
      const x = ((ev.clientX - bounds.left) / bounds.width) * canvas.width
      const y = ((ev.clientY - bounds.top) / bounds.height) * canvas.height
      const [nx, ny] = canvasPointToVideo(layout, hit.clip.asset.width, hit.clip.asset.height, x, y)
      return [clamp(nx, 0, 1), clamp(ny, 0, 1)]
    }
    const onMove = (ev: PointerEvent): void => {
      const [nx, ny] = point(ev)
      if (moving) {
        finalCrop = {
          ...crop,
          x: clamp(crop.x + nx - startNx, 0, 1 - crop.width),
          y: clamp(crop.y + ny - startNy, 0, 1 - crop.height)
        }
      } else {
        const rightEdge = crop.x + crop.width
        const bottomEdge = crop.y + crop.height
        const left = nearLeft ? clamp(nx, 0, rightEdge - minWidth) : crop.x
        const right = nearRight ? clamp(nx, crop.x + minWidth, 1) : rightEdge
        const top = nearTop ? clamp(ny, 0, bottomEdge - minHeight) : crop.y
        const bottom = nearBottom ? clamp(ny, crop.y + minHeight, 1) : bottomEdge
        finalCrop = normalizeSourceCrop({ x: left, y: top, width: right - left, height: bottom - top })
      }
      changed = true
      screenCropDraftRef.current = finalCrop
      dirtyRef.current = true
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      screenCropDraftRef.current = null
      if (changed) {
        setStyle({ ...styleRef.current, crop: isFullSourceCrop(finalCrop) ? undefined : finalCrop })
      }
      dirtyRef.current = true
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
  }

  // Figma-style direct manipulation for visible overlay clips: click to select,
  // drag the body to move, drag corners to resize, and (in crop mode) drag any
  // edge/corner to crop non-destructively.
  const beginOverlayDrag = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (screenCropModeRef.current) {
      beginScreenCropDrag(e)
      return
    }
    const canvas = canvasRef.current
    if (!canvas || e.button !== 0 || selectedZoomIdRef.current) return
    const rect = canvas.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height
    const active = sequenceRef.current.overlaysAt(timeRef.current).map((hit) => hit.overlay)
    const handleRadius = 10 * (canvas.width / Math.max(1, rect.width))
    const rectFor = (overlay: (typeof active)[number]) =>
      overlayRect(
        { ...overlay.transform, sourceWidth: overlay.asset.width, sourceHeight: overlay.asset.height },
        canvas.width,
        canvas.height
      )
    const contains = (r: { x: number; y: number; w: number; h: number }, pad = 0): boolean =>
      px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad

    const selected = active.find((overlay) => overlay.doc.id === selectedClipIdRef.current)
    const overlay =
      selected && contains(rectFor(selected), handleRadius)
        ? selected
        : [...active].reverse().find((candidate) => contains(rectFor(candidate)))
    if (!overlay) {
      setSelectedClipId(null)
      setCropModeClipId(null)
      return
    }

    if (overlay.doc.id !== selectedClipIdRef.current) {
      setSelectedClipId(overlay.doc.id)
      setSelectedZoomId(null)
      setCropModeClipId(null)
    }

    const r = rectFor(overlay)
    e.preventDefault()
    const clipId = overlay.doc.id
    const cropEditing = cropModeClipIdRef.current === clipId && overlay.asset.kind === 'image'
    const nearLeft = Math.abs(px - r.x) <= handleRadius && py >= r.y - handleRadius && py <= r.y + r.h + handleRadius
    const nearRight =
      Math.abs(px - (r.x + r.w)) <= handleRadius && py >= r.y - handleRadius && py <= r.y + r.h + handleRadius
    const nearTop = Math.abs(py - r.y) <= handleRadius && px >= r.x - handleRadius && px <= r.x + r.w + handleRadius
    const nearBottom =
      Math.abs(py - (r.y + r.h)) <= handleRadius && px >= r.x - handleRadius && px <= r.x + r.w + handleRadius
    const cornerX = nearLeft ? -1 : nearRight ? 1 : 0
    const cornerY = nearTop ? -1 : nearBottom ? 1 : 0
    const resizing = !cropEditing && (cornerX !== 0 || cornerY !== 0)
    const cropping = cropEditing && (nearLeft || nearRight || nearTop || nearBottom)
    if (!contains(r) && !resizing && !cropping) return

    const startTransform = overlay.transform
    const startCrop = startTransform.crop ?? { x: 0, y: 0, width: 1, height: 1 }
    const point = (ev: PointerEvent): { x: number; y: number } => ({
      x: ((ev.clientX - rect.left) / rect.width) * canvas.width,
      y: ((ev.clientY - rect.top) / rect.height) * canvas.height
    })
    const onMove = (ev: PointerEvent): void => {
      const p = point(ev)
      if (cropping) {
        const minSize = 20 * (canvas.width / Math.max(1, rect.width))
        const left = nearLeft ? clamp(p.x, r.x, r.x + r.w - minSize) : r.x
        const right = nearRight ? clamp(p.x, r.x + minSize, r.x + r.w) : r.x + r.w
        const top = nearTop ? clamp(p.y, r.y, r.y + r.h - minSize) : r.y
        const bottom = nearBottom ? clamp(p.y, r.y + minSize, r.y + r.h) : r.y + r.h
        const crop = {
          x: startCrop.x + ((left - r.x) / r.w) * startCrop.width,
          y: startCrop.y + ((top - r.y) / r.h) * startCrop.height,
          width: ((right - left) / r.w) * startCrop.width,
          height: ((bottom - top) / r.h) * startCrop.height
        }
        patchClipAnywhere(clipId, (c) => ({
          ...c,
          transform: {
            ...(c.transform ?? DEFAULT_OVERLAY_TRANSFORM),
            cx: clamp((left + right) / 2 / canvas.width, 0, 1),
            cy: clamp((top + bottom) / 2 / canvas.height, 0, 1),
            scale: (bottom - top) / canvas.height,
            crop
          }
        }))
      } else if (resizing) {
        const aspect = r.w / Math.max(1, r.h)
        const minSize = 20 * (canvas.width / Math.max(1, rect.width))
        const startWidthScale = startTransform.widthScale ?? 1
        let nextH: number
        let nextW: number
        let nextWidthScale = startWidthScale
        let nextCx = r.x + r.w / 2
        let nextCy = r.y + r.h / 2
        if (cornerX !== 0 && cornerY !== 0) {
          const anchorX = cornerX < 0 ? r.x + r.w : r.x
          const anchorY = cornerY < 0 ? r.y + r.h : r.y
          const rawW = Math.abs(p.x - anchorX)
          const rawH = Math.abs(p.y - anchorY)
          nextH = Math.max(minSize, rawW / Math.max(0.01, aspect), rawH)
          nextW = nextH * aspect
          nextCx = anchorX + cornerX * nextW / 2
          nextCy = anchorY + cornerY * nextH / 2
        } else if (cornerX !== 0) {
          const anchorX = cornerX < 0 ? r.x + r.w : r.x
          nextW = Math.max(minSize, Math.abs(p.x - anchorX))
          nextH = r.h
          nextWidthScale = clamp(startWidthScale * (nextW / Math.max(1, r.w)), 0.05, 20)
          nextCx = anchorX + cornerX * nextW / 2
        } else {
          const anchorY = cornerY < 0 ? r.y + r.h : r.y
          nextH = Math.max(minSize, Math.abs(p.y - anchorY))
          nextW = r.w
          nextWidthScale = clamp(startWidthScale * (r.h / nextH), 0.05, 20)
          nextCy = anchorY + cornerY * nextH / 2
        }
        patchClipAnywhere(clipId, (c) => ({
          ...c,
          transform: {
            ...(c.transform ?? DEFAULT_OVERLAY_TRANSFORM),
            cx: clamp(nextCx / canvas.width, 0, 1),
            cy: clamp(nextCy / canvas.height, 0, 1),
            scale: nextH / canvas.height,
            widthScale: nextWidthScale
          }
        }))
      } else {
        const dx = (p.x - px) / canvas.width
        const dy = (p.y - py) / canvas.height
        patchClipAnywhere(clipId, (c) => ({
          ...c,
          transform: {
            ...(c.transform ?? DEFAULT_OVERLAY_TRANSFORM),
            cx: clamp(startTransform.cx + dx, 0, 1),
            cy: clamp(startTransform.cy + dy, 0, 1)
          }
        }))
      }
      dirtyRef.current = true
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const toggleOverlayCrop = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (selectedZoomId || screenCropModeRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const px = ((e.clientX - rect.left) / rect.width) * canvas.width
    const py = ((e.clientY - rect.top) / rect.height) * canvas.height
    const hit = [...sequenceRef.current.overlaysAt(timeRef.current)]
      .reverse()
      .find(({ overlay }) => {
        const r = overlayRect(
          { ...overlay.transform, sourceWidth: overlay.asset.width, sourceHeight: overlay.asset.height },
          canvas.width,
          canvas.height
        )
        return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
      })
    if (!hit || hit.overlay.asset.kind !== 'image') return
    e.preventDefault()
    setSelectedClipId(hit.overlay.doc.id)
    setSelectedZoomId(null)
    setCropModeClipId((current) => (current === hit.overlay.doc.id ? null : hit.overlay.doc.id))
    dirtyRef.current = true
  }

  const updateOverlayCursor = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    if (screenCropModeRef.current) {
      const canvas = canvasRef.current
      const hit = sequenceRef.current.clipAt(timeRef.current)
      if (!canvas || !hit) {
        setPreviewCursor('default')
        return
      }
      const bounds = canvas.getBoundingClientRect()
      const px = ((e.clientX - bounds.left) / bounds.width) * canvas.width
      const py = ((e.clientY - bounds.top) / bounds.height) * canvas.height
      const crop = normalizeSourceCrop(screenCropDraftRef.current ?? styleRef.current.crop)
      const layout = computeCardLayout({
        style: { ...styleRef.current, crop: undefined },
        camera: { cx: 0.5, cy: 0.5, zoom: 1 },
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        videoWidth: hit.clip.asset.width,
        videoHeight: hit.clip.asset.height
      })
      const r = {
        x: layout.cardX + crop.x * layout.cardW,
        y: layout.cardY + crop.y * layout.cardH,
        w: crop.width * layout.cardW,
        h: crop.height * layout.cardH
      }
      const radius = 10 * (canvas.width / Math.max(1, bounds.width))
      const nearLeft = Math.abs(px - r.x) <= radius && py >= r.y - radius && py <= r.y + r.h + radius
      const nearRight =
        Math.abs(px - (r.x + r.w)) <= radius && py >= r.y - radius && py <= r.y + r.h + radius
      const nearTop = Math.abs(py - r.y) <= radius && px >= r.x - radius && px <= r.x + r.w + radius
      const nearBottom =
        Math.abs(py - (r.y + r.h)) <= radius && px >= r.x - radius && px <= r.x + r.w + radius
      let next = 'default'
      if ((nearLeft && nearTop) || (nearRight && nearBottom)) next = 'nwse-resize'
      else if ((nearRight && nearTop) || (nearLeft && nearBottom)) next = 'nesw-resize'
      else if (nearLeft || nearRight) next = 'ew-resize'
      else if (nearTop || nearBottom) next = 'ns-resize'
      else if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) next = 'move'
      setPreviewCursor((current) => (current === next ? current : next))
      return
    }
    if (selectedZoomIdRef.current) {
      setPreviewCursor('crosshair')
      return
    }
    const canvas = canvasRef.current
    if (!canvas) return
    const bounds = canvas.getBoundingClientRect()
    const px = ((e.clientX - bounds.left) / bounds.width) * canvas.width
    const py = ((e.clientY - bounds.top) / bounds.height) * canvas.height
    const active = sequenceRef.current.overlaysAt(timeRef.current).map((hit) => hit.overlay)
    const selected = active.find((overlay) => overlay.doc.id === selectedClipIdRef.current)
    let next = 'default'
    if (selected) {
      const r = overlayRect(
        { ...selected.transform, sourceWidth: selected.asset.width, sourceHeight: selected.asset.height },
        canvas.width,
        canvas.height
      )
      const radius = 10 * (canvas.width / Math.max(1, bounds.width))
      const nearLeft = Math.abs(px - r.x) <= radius && py >= r.y - radius && py <= r.y + r.h + radius
      const nearRight =
        Math.abs(px - (r.x + r.w)) <= radius && py >= r.y - radius && py <= r.y + r.h + radius
      const nearTop = Math.abs(py - r.y) <= radius && px >= r.x - radius && px <= r.x + r.w + radius
      const nearBottom =
        Math.abs(py - (r.y + r.h)) <= radius && px >= r.x - radius && px <= r.x + r.w + radius
      if ((nearLeft && nearTop) || (nearRight && nearBottom)) next = 'nwse-resize'
      else if ((nearRight && nearTop) || (nearLeft && nearBottom)) next = 'nesw-resize'
      else if (nearLeft || nearRight) next = 'ew-resize'
      else if (nearTop || nearBottom) next = 'ns-resize'
      else if (px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h) next = 'move'
    }
    if (next === 'default') {
      const overUnselected = [...active].reverse().some((overlay) => {
        const r = overlayRect(
          { ...overlay.transform, sourceWidth: overlay.asset.width, sourceHeight: overlay.asset.height },
          canvas.width,
          canvas.height
        )
        return px >= r.x && px <= r.x + r.w && py >= r.y && py <= r.y + r.h
      })
      if (overUnselected) next = 'pointer'
    }
    setPreviewCursor((current) => (current === next ? current : next))
  }

  // Click the preview to retarget the selected zoom: map the clicked canvas
  // pixel back through the current frame's card layout to normalized video
  // coordinates (the inverse of what the compositor draws).
  const retargetFromCanvas = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (!selectedZoomId) return
    const canvas = canvasRef.current
    const hit = sequenceRef.current.clipAt(timeRef.current)
    if (!canvas || !hit) return
    const rect = canvas.getBoundingClientRect()
    const bx = ((e.clientX - rect.left) / rect.width) * canvas.width
    const by = ((e.clientY - rect.top) / rect.height) * canvas.height
    const cam = sequenceRef.current.evaluate(timeRef.current).camera
    const layout = computeCardLayout({
      style,
      camera: cam,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      videoWidth: hit.clip.asset.width,
      videoHeight: hit.clip.asset.height
    })
    const [sourceX, sourceY] = canvasPointToVideo(
      layout,
      hit.clip.asset.width,
      hit.clip.asset.height,
      bx,
      by
    )
    const nx = clamp(sourceX, layout.crop.x, layout.crop.x + layout.crop.width)
    const ny = clamp(sourceY, layout.crop.y, layout.crop.y + layout.crop.height)
    updateZoom(selectedZoomId, { cx: nx, cy: ny })
    dirtyRef.current = true
  }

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

  const previewScale = Math.min(1, PREVIEW_MAX_W / output.width, PREVIEW_MAX_H / output.height)
  const maxPreviewW = Math.round(output.width * previewScale)
  const widthConstrainedScale =
    previewBounds.width > 0 ? Math.min(previewScale, previewBounds.width / output.width) : previewScale
  // Growing the timeline should visibly shrink the preview even when its width,
  // rather than its height, was the original fitting constraint.
  const timelineAdjustedScale = Math.max(
    1 / output.height,
    widthConstrainedScale - (timelineHeight - TIMELINE_MIN_HEIGHT) / output.height
  )
  const availableScale =
    previewBounds.width > 0 && previewBounds.height > 0
      ? Math.min(timelineAdjustedScale, previewBounds.height / output.height)
      : timelineAdjustedScale
  const displayW = Math.max(1, Math.floor(output.width * availableScale))
  const displayH = Math.max(1, Math.floor(output.height * availableScale))
  // Backing-store size: render at Retina density so the preview isn't soft,
  // but never larger than the actual output resolution (no wasted pixels).
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
  const canvasW = Math.min(output.width, Math.round(maxPreviewW * dpr))
  const canvasH = Math.round((canvasW * output.height) / output.width)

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
        onOpenFolder={() => window.recorder.revealRecording(project.folder)}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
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

          <main
            aria-label="Preview"
            className={`flex min-w-0 flex-col px-editor-gap pt-editor-gap ${
              previewMode === 'project'
                ? 'pb-[calc(3.5rem+var(--spacing-editor-edge))]'
                : 'pb-editor-gap'
            }`}
          >
            <PreviewToolbar
              mode={previewMode}
              fileName={focusedAsset?.name ?? null}
              onModeChange={changePreviewMode}
              aspect={style.aspect}
              onAspectChange={(a) => setStyle({ ...style, aspect: a })}
              cropActive={screenCropMode}
              cropApplied={!isFullSourceCrop(style.crop)}
              onToggleCrop={toggleScreenCrop}
              onResetCrop={resetScreenCrop}
            />
            <div
              ref={previewHostRef}
              className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden"
            >
              <canvas
                ref={canvasRef}
                width={canvasW}
                height={canvasH}
                className="max-h-full max-w-full object-contain"
                style={{
                  width: `${displayW}px`,
                  height: `${displayH}px`,
                  visibility: previewMode === 'project' && mediaReady ? 'visible' : 'hidden',
                  pointerEvents: previewMode === 'project' ? 'auto' : 'none',
                  cursor: !screenCropMode && selectedZoomId ? 'crosshair' : previewCursor
                }}
                onClick={retargetFromCanvas}
                onPointerDown={beginOverlayDrag}
                onPointerMove={updateOverlayCursor}
                onPointerLeave={() =>
                  setPreviewCursor(!screenCropModeRef.current && selectedZoomIdRef.current ? 'crosshair' : 'default')
                }
                onDoubleClick={toggleOverlayCrop}
              />
              {previewMode === 'file' && focusedAsset && <FilePreview asset={focusedAsset} />}
              {previewMode === 'project' && selectedZoomId && mediaReady && (
                <div className="pointer-events-none absolute bottom-3 left-1/2 z-[4] -translate-x-1/2 rounded-full border border-border bg-black/70 px-3 py-[5px] text-[11px] text-white">
                  Click to set this zoom&rsquo;s target
                </div>
              )}
              {previewMode === 'project' && !mediaReady && !pool.error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
                  <Spinner />
                  <p className="max-w-[340px] leading-normal">Preparing your project…</p>
                </div>
              )}
              {previewMode === 'project' && pool.error && (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
                  <div className="text-[30px] text-danger">⚠</div>
                  <p className="max-w-[340px] leading-normal">{pool.error}</p>
                  <div className="flex items-center gap-2.5">
                    <Button variant="primary" onClick={pool.retry}>
                      Try again
                    </Button>
                    <Button variant="ghost" onClick={onBack}>
                      Back to home
                    </Button>
                  </div>
                </div>
              )}
            </div>
            {previewMode === 'project' && (
              <div
                className="absolute z-30 flex -translate-x-1/2 items-center gap-editor-gap overflow-x-auto rounded-xl border border-border bg-panel/95 p-1.5 shadow-menu backdrop-blur-xl"
                style={{
                  bottom: `calc(${timelineHeight}px + var(--spacing-editor-gutter) + var(--spacing-editor-edge))`,
                  left: `calc(50% + ${(mediaPanelWidth - inspectorWidth) / 2}px)`,
                  maxWidth: `calc(100% - ${mediaPanelWidth + inspectorWidth}px - var(--spacing-editor-edge) - var(--spacing-editor-edge) - var(--spacing-editor-gutter) - var(--spacing-editor-gutter))`
                }}
              >
                <Button size="icon" onClick={() => scrub(0)} disabled={!mediaReady} title="Jump to start">
                  ⏮
                </Button>
                <Button size="icon" onClick={togglePlay} disabled={!mediaReady || sequence.durationSec <= 0}>
                  {playing ? '⏸' : '▶'}
                </Button>
                <Button size="icon" onClick={() => scrub(sequence.durationSec)} disabled={!mediaReady} title="Jump to end">
                  ⏭
                </Button>
                <span className="flex-shrink-0 text-[12px] text-fg-dim tabular-nums">
                  {formatTime(time)} / {formatTime(sequence.durationSec)}
                </span>
                <div className="mx-1 h-[18px] w-px bg-border" />
                <Button size="icon" onClick={splitAtPlayhead} disabled={!mediaReady} title="Split clip at playhead (S)">
                  <ScissorsIcon size={14} />
                </Button>
                <Button
                  size="icon"
                  onClick={removeSelectedClip}
                  disabled={!selectedClipId}
                  title="Delete selected clip (⌫)"
                >
                  <TrashIcon size={14} />
                </Button>
              </div>
            )}
          </main>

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

        <div
          role="separator"
          aria-label="Resize timeline"
          aria-orientation="horizontal"
          className="group relative z-20 h-editor-gutter flex-none cursor-row-resize touch-none"
          onPointerDown={startTimelineResize}
          onPointerMove={onTimelineResizeMove}
          onPointerUp={endTimelineResize}
          onPointerCancel={endTimelineResize}
          title="Drag to resize timeline"
        >
          <div className="absolute inset-x-0 bottom-0 h-px bg-border transition-colors group-hover:bg-accent" />
        </div>

        <div
          className="relative flex min-h-0 flex-none flex-col overflow-y-auto"
          style={{ height: `${timelineHeight}px` }}
        >
          <div className="absolute top-0 right-0 z-20 flex h-[22px] items-center gap-editor-gap rounded-bl-lg bg-bg/95 px-editor-edge">
            <label
              htmlFor="timeline-zoom"
              className="text-[10px] tracking-[0.08em] whitespace-nowrap text-fg-dim uppercase"
            >
              Zoom
            </label>
            <RangeInput
              id="timeline-zoom"
              aria-label="Timeline zoom"
              className="w-[100px]"
              min={1}
              max={30}
              step={0.5}
              value={timelineZoom}
              onChange={setTimelineZoom}
            />
          </div>
          <Timeline
            duration={sequence.durationSec}
            currentTime={time}
            playing={playing}
            onSeek={scrub}
            zoom={timelineZoom}
            ready={mediaReady}
            tracks={timelineTracks}
            selectedClipId={selectedClipId}
            onSelectClip={(id) => {
              setSelectedClipId(id)
              if (id) setSelectedZoomId(null)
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
        </div>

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

// --- Helpers -----------------------------------------------------------------

/** Fill in dimensions/duration/audio for a freshly imported asset. */
async function probeAsset(asset: LoadedAsset): Promise<LoadedAsset> {
  if (asset.kind === 'image') {
    if (asset.width > 0) return asset
    const img = new Image()
    img.src = asset.url
    await img.decode()
    return { ...asset, width: img.naturalWidth, height: img.naturalHeight }
  }
  if (asset.width > 0 && asset.durationSec > 0) return asset
  const video = document.createElement('video')
  video.src = asset.url
  video.preload = 'metadata'
  await new Promise<void>((resolve, reject) => {
    video.onloadedmetadata = () => resolve()
    video.onerror = () => reject(new Error(`Could not read ${asset.name}`))
  })
  const width = video.videoWidth
  const height = video.videoHeight
  const durationSec = Number.isFinite(video.duration) ? video.duration : 0
  video.removeAttribute('src')
  video.load()
  // Audio detection: try decoding the container's audio track.
  let hasAudio = false
  try {
    const bytes = await (await fetch(asset.url)).arrayBuffer()
    const ctx = new AudioContext()
    try {
      await ctx.decodeAudioData(bytes)
      hasAudio = true
    } finally {
      void ctx.close()
    }
  } catch {
    hasAudio = false
  }
  return { ...asset, width, height, durationSec, hasAudio }
}

/** Pure reducer applying AI ops to the editor doc; returns notes for the chat.
 * Clip-level ops target the main track (the agent edits the primary cut). */
function reduceAiOps(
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
          const asset = assetsById.get(c.assetId)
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
