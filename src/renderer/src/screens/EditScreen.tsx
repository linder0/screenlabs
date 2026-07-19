import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type {
  AssetKind,
  ClipDoc,
  LoadedAsset,
  MediaFolder,
  ProjectDoc,
  ProjectMeta,
  SourceCrop,
  TrackDoc
} from '@shared/types'
import { segmentsToRegions } from '@/engine/camera'
import { isFullSourceCrop } from '@/engine/crop'
import {
  clipDuration,
  clipModuleType,
  clipOffsets,
  cutRange,
  moveClipOnTrack,
  splitTrackAt,
  trimClipOnTrack,
  trackAcceptsModule,
  type ModuleType
} from '@/engine/edits'
import { DEFAULT_TEXT_FONT } from '@/engine/compositor'
import { exportMp4 } from '@/engine/exporter'
import {
  analyzeAsset,
  buildSequence,
  DEFAULT_OVERLAY_TRANSFORM,
  type AssetAnalysis,
  type Sequence
} from '@/engine/sequence'
import { outputDimensions, styleFromDoc, type StyleSettings } from '@/engine/types'
import type { SnapGuide } from '@/engine/snap'
import { pathsFromFileList } from '@/util/files'
import { useAi, type AiOp } from '@/util/useAi'
import { useHistory } from '@/util/useHistory'
import { useMediaPool } from '@/util/useMediaPool'
import { Button, Modal, ProgressBar } from '@/ui'
import EditorHeader from './EditorHeader'
import Inspector, { InspectorTabs, type TabId } from './inspector/Inspector'
import MediaPanel from './MediaPanel'
import { type TimelineTrack } from './timeline/Timeline'
import { reduceAiOps } from './editor/aiOps'
import PreviewPane from './editor/PreviewPane'
import TimelinePane from './editor/TimelinePane'
import {
  allClips,
  clamp,
  IMAGE_CLIP_SEC,
  mainOf,
  newClipId,
  newTrackId,
  toRef,
  toTimelineTracks,
  type EditorDoc,
  type ExportState
} from './editor/model'
import { probeAsset } from './editor/probeAsset'
import { useCanvasInteractions } from './editor/useCanvasInteractions'
import { useClipClipboard } from './editor/useClipClipboard'
import LiveMonitor from './editor/LiveMonitor'
import { type TextPreset } from './editor/textPresets'
import { useLiveOutput } from './editor/useLiveOutput'
import { useVoiceover, type VoiceoverCapture } from './editor/useVoiceover'
import { useEditorHotkeys } from './editor/useEditorHotkeys'
import { usePanelLayout } from './editor/usePanelLayout'
import { usePlaybackEngine } from './editor/usePlaybackEngine'
import { useProjectMedia } from './editor/useProjectMedia'
import { useZoomEditing } from './editor/useZoomEditing'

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
  // The text element currently being inline-edited on the preview canvas.
  const [editingTextId, setEditingTextId] = useState<string | null>(null)
  // Preview alignment grid (also feeds snapping) + active snap guides for drawing.
  const [gridEnabled, setGridEnabled] = useState(false)
  const gridEnabledRef = useRef(false)
  gridEnabledRef.current = gridEnabled
  const snapGuidesRef = useRef<SnapGuide[]>([])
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
          const asset = c.assetId ? byId.get(c.assetId) : undefined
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
  /** Asset-kind resolver shared by all module-compatibility checks. */
  const kindOf = useCallback((id: string): AssetKind | undefined => assetsById.get(id)?.kind, [assetsById])
  const sequence = useMemo(() => buildSequence(tracks, assetsById, analyses), [tracks, assetsById, analyses])
  const sequenceRef = useRef<Sequence>(sequence)
  sequenceRef.current = sequence

  const pool = useMediaPool(assets, () => {
    dirtyRef.current = true
  })
  const mediaReady = allClips(tracks).every((c) => c.assetId == null || pool.readyIds.has(c.assetId))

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

  // --- Output geometry ---------------------------------------------------------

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

  // --- Live program output ------------------------------------------------------
  // A clean (chrome-free) frame is composited into the live program canvas each
  // draw; captureStream turns it into the realtime sink livestream outputs
  // consume. The floating LiveMonitor plays it back for verification.
  const live = useLiveOutput(exportOutput.width, exportOutput.height)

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
    screenCropDraftRef,
    gridEnabledRef,
    snapGuidesRef,
    liveProgramCanvasRef: live.programCanvasRef,
    liveActiveRef: live.liveActiveRef
  })

  // --- Zoom editing (global time <-> per-clip source time) --------------------

  const { globalZooms, globalZoomsRef, updateZoom, addZoom, removeZoom, redetectZooms } = useZoomEditing({
    sequence,
    sequenceRef,
    styleRef,
    analyses,
    updateClips,
    setSelectedZoomId
  })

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

  // Place an audio-only asset (voiceover) on a dedicated overlay track at a
  // global time — reusing an existing audio track when one exists so takes stack
  // on the same lane instead of spawning a track each time.
  const addAudioClip = useCallback(
    (asset: LoadedAsset, atSec: number): void => {
      const clip: ClipDoc = {
        id: newClipId(),
        assetId: asset.id,
        inSec: 0,
        outSec: asset.durationSec > 0 ? asset.durationSec : 1,
        volume: 1,
        zooms: [],
        offsetSec: Math.max(0, atSec)
      }
      updateTracks((ts) => {
        // Reuse an existing audio-only overlay track (the shared one-medium-per-
        // track rule); voiceover takes then stack on the same lane.
        const audioTrack = ts.find(
          (t) =>
            t.kind === 'overlay' &&
            !t.locked &&
            t.clips.length > 0 &&
            trackAcceptsModule(
              t.clips.map((c) => clipModuleType(c, kindOf)),
              'audio'
            )
        )
        if (audioTrack) {
          return ts.map((t) => (t.id === audioTrack.id ? { ...t, clips: [...t.clips, clip] } : t))
        }
        // Number per medium: only existing audio tracks count toward the name.
        const audioCount = ts.filter(
          (t) =>
            t.kind === 'overlay' &&
            t.clips.map((c) => clipModuleType(c, kindOf)).find(Boolean) === 'audio'
        ).length
        const track: TrackDoc = {
          id: newTrackId(),
          name: `Voiceover ${audioCount + 1}`,
          kind: 'overlay',
          hidden: false,
          muted: false,
          locked: false,
          clips: [clip]
        }
        return [...ts, track]
      })
      setSelectedClipId(clip.id)
    },
    [updateTracks, kindOf]
  )

  /** Add a media asset to the timeline: audio lands on its own track; everything
   * else appends to the main track. Used by the media panel's "+" action. */
  const addAssetToTimeline = useCallback(
    (assetId: string): void => {
      const asset = assetsById.get(assetId)
      if (!asset) return
      if (asset.kind === 'audio') addAudioClip(asset, timeRef.current)
      else insertAssetClip(assetId)
    },
    [assetsById, addAudioClip, insertAssetClip, timeRef]
  )

  const handleVoiceoverCapture = useCallback(
    async (capture: VoiceoverCapture): Promise<void> => {
      const saved = await window.projects.saveAudioCapture(project.folder, capture.buffer)
      if (!saved) {
        alert('Could not save the voiceover.')
        return
      }
      let asset = saved
      try {
        asset = await probeAsset(saved)
      } catch {
        // Metadata probe failed; fall back to the recorded wall-clock length.
      }
      if (!(asset.durationSec > 0)) asset = { ...asset, durationSec: Math.max(0.2, capture.durationSec) }
      setAssets((prev) => (prev.some((a) => a.id === asset.id) ? prev : [...prev, asset]))
      addAudioClip(asset, capture.startAtSec)
    },
    [project.folder, addAudioClip]
  )

  const voiceover = useVoiceover(handleVoiceoverCapture)

  const startVoiceover = useCallback((): void => {
    setPlayingBoth(false)
    void voiceover.start(timeRef.current)
  }, [voiceover, setPlayingBoth, timeRef])

  useEffect(() => {
    if (voiceover.error) alert(voiceover.error)
  }, [voiceover.error])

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
          const assetDur = clip.assetId ? (assetsById.get(clip.assetId)?.durationSec ?? 0) : 0
          return trimClipOnTrack(track, clipId, edge, value, assetDur)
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

  const { pasteClipsAtPlayhead } = useClipClipboard({
    assetsById,
    docRef,
    selectedClipIdsRef,
    sequenceRef,
    timeRef,
    updateTracks,
    setSelectedClipIds,
    removeSelectedClips
  })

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

  // Append an overlay clip to a track that already holds its module (media /
  // text / audio), creating a dedicated track when none is compatible. This
  // keeps different mediums on their own tracks.
  const addOverlayClip = useCallback(
    (clip: ClipDoc, preferTrackId?: string): void => {
      const mod = clipModuleType(clip, kindOf)
      const moduleOk = (t: TrackDoc): boolean =>
        mod ? trackAcceptsModule(t.clips.map((c) => clipModuleType(c, kindOf)), mod) : true
      updateTracks((ts) => {
        const overlays = ts.filter((t) => t.kind === 'overlay')
        const preferred = preferTrackId
          ? overlays.find((t) => t.id === preferTrackId && !t.locked && moduleOk(t))
          : undefined
        const compatible = preferred ?? (mod ? overlays.find((t) => !t.locked && moduleOk(t)) : overlays[overlays.length - 1])
        if (compatible) {
          return ts.map((t) => (t.id === compatible.id ? { ...t, clips: [...t.clips, clip] } : t))
        }
        // Number new tracks per medium ("Text 1", "Voiceover 2"), not by the
        // total overlay count — a first text track should never read "Text 4".
        const label: Record<ModuleType, string> = { text: 'Text', audio: 'Voiceover', image: 'Overlay', video: 'Overlay' }
        const newLabel = mod ? label[mod] : 'Overlay'
        const labelOf = (t: TrackDoc): string | null => {
          const m = t.clips.map((c) => clipModuleType(c, kindOf)).find(Boolean)
          return m ? label[m] : null
        }
        const sameLabelCount = overlays.filter((t) => labelOf(t) === newLabel).length
        const name = `${newLabel} ${sameLabelCount + 1}`
        return [
          ...ts,
          { id: newTrackId(), name, kind: 'overlay', hidden: false, muted: false, locked: false, clips: [clip] }
        ]
      })
    },
    [updateTracks, kindOf]
  )

  // Insert a new text element at the playhead (optionally styled/placed by a
  // preset), select it, open the Element inspector, and enter inline editing.
  const addTextOverlay = useCallback(
    (preset?: TextPreset): void => {
      const id = newClipId()
      const clip: ClipDoc = {
        id,
        inSec: 0,
        outSec: IMAGE_CLIP_SEC,
        volume: 1,
        zooms: [],
        offsetSec: Math.max(0, timeRef.current),
        transform: { ...DEFAULT_OVERLAY_TRANSFORM, ...preset?.transform },
        text: preset
          ? { ...preset.text }
          : {
              text: 'Text',
              fontFamily: DEFAULT_TEXT_FONT,
              fontSizeRel: 0.08,
              color: '#ffffff',
              align: 'center'
            }
      }
      addOverlayClip(clip)
      setSelectedClipId(id)
      setSelectedZoomId(null)
      setInspectorTab('element')
      setEditingTextId(id)
      dirtyRef.current = true
    },
    [addOverlayClip, setSelectedClipId, setSelectedZoomId, timeRef]
  )

  // Place a media asset as an overlay element at the playhead.
  const overlayAssetAtPlayhead = useCallback(
    (asset: LoadedAsset): void => {
      const base = makeClip(asset)
      const clip: ClipDoc = {
        ...base,
        zooms: [],
        offsetSec: Math.max(0, timeRef.current),
        transform: { ...DEFAULT_OVERLAY_TRANSFORM }
      }
      addOverlayClip(clip)
      setSelectedClipId(clip.id)
      setSelectedZoomId(null)
      setInspectorTab('element')
      dirtyRef.current = true
    },
    [addOverlayClip, makeClip, setSelectedClipId, setSelectedZoomId, timeRef]
  )

  const imageInputRef = useRef<HTMLInputElement>(null)

  // "Add image": overlay the focused image/video if one is selected, otherwise
  // fall back to the first suitable asset, otherwise open a file picker.
  const addImageOverlay = useCallback((): void => {
    const focused = focusedAssetId ? assets.find((a) => a.id === focusedAssetId) : undefined
    const pick =
      focused && (focused.kind === 'image' || focused.kind === 'video')
        ? focused
        : assets.find((a) => a.kind === 'image') ?? assets.find((a) => a.kind === 'video')
    if (pick) {
      overlayAssetAtPlayhead(pick)
      return
    }
    imageInputRef.current?.click()
  }, [assets, focusedAssetId, overlayAssetAtPlayhead])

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
        // Keep mediums on their own tracks: a clip may only join a track whose
        // clips share its module (media / text / audio). Text and audio never
        // belong on the main ripple track.
        const mod = clipModuleType(clip, kindOf)
        if (!mod) return ts
        if (target.kind === 'main' && (mod === 'text' || mod === 'audio')) return ts
        if (!trackAcceptsModule(target.clips.map((c) => clipModuleType(c, kindOf)), mod)) return ts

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
    [updateTracks, kindOf]
  )

  // --- Track-aware clip editing ---------------------------------------------------

  const dropAssetOnTrack = useCallback(
    (trackId: string, assetId: string, atSec: number): void => {
      const asset = assetsById.get(assetId)
      if (!asset) return
      // Audio-only assets never belong on a ripple/video lane — always route them
      // to their dedicated audio track at the drop time.
      if (asset.kind === 'audio') {
        addAudioClip(asset, atSec)
        return
      }
      const base = makeClip(asset)
      const target = tracks.find((t) => t.id === trackId)
      if (target?.kind === 'overlay') {
        // Route media to a module-compatible overlay track (never mix mediums).
        const clip: ClipDoc = {
          ...base,
          zooms: [],
          offsetSec: Math.max(0, atSec),
          transform: { ...DEFAULT_OVERLAY_TRANSFORM }
        }
        addOverlayClip(clip, trackId)
        setSelectedClipId(clip.id)
        return
      }
      updateTracks((ts) =>
        ts.map((track) => {
          if (track.id !== trackId || track.locked || track.kind !== 'main') return track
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
    [assetsById, makeClip, updateTracks, addAudioClip, addOverlayClip, tracks]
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

  const { importPaths, importForOverlay, renameAsset, deleteAssets } = useProjectMedia({
    project,
    assets,
    mediaFolders,
    pool,
    docRef,
    styleRef,
    dirtyRef,
    updateClips,
    updateTracks,
    setAssets,
    setPlayingBoth,
    setSelectedClipIds,
    setFocusedAssetId,
    pasteClipsAtPlayhead
  })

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
  useEditorHotkeys({
    undo,
    redo,
    togglePlay,
    splitAtPlayhead,
    removeSelectedClips,
    stepTo,
    seekToEdge,
    setPlayingBoth,
    setPreviewFullscreen,
    setScreenCropMode,
    setCropModeClipId,
    setPreviewCursor,
    previewFullscreenRef,
    previewModeRef,
    screenCropModeRef,
    cropModeClipIdRef,
    selectedZoomIdRef,
    sequenceRef,
    timeRef,
    playingRef,
    screenCropDraftRef,
    dirtyRef
  })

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
      updateZoom,
      onEditTextClip: setEditingTextId,
      gridEnabledRef,
      snapGuidesRef
    })

  // --- Derived view state ------------------------------------------------------------

  const timelineTracks = useMemo<TimelineTrack[]>(
    () => toTimelineTracks(sequence, tracks, assetsById),
    [sequence, tracks, assetsById]
  )

  const selectedClip = allClips(tracks).find((c) => c.id === selectedClipId) ?? null
  const focusedAsset = assets.find((asset) => asset.id === focusedAssetId) ?? null
  const hasWebcam = sequence.clips.some((c) => Boolean(c.asset.cameraUrl))

  // Selecting an overlay element (text or media with a transform) reveals the
  // Element inspector so its properties are one click away.
  useEffect(() => {
    if (selectedClip && (selectedClip.text != null || selectedClip.transform != null)) {
      setInspectorTab('element')
    }
    // Only react to which clip is selected, not to edits of that clip.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedClipId])

  // Inline text-edit target: the text element being edited on the preview canvas.
  const editingClip = editingTextId ? allClips(tracks).find((c) => c.id === editingTextId) : null
  const textEdit =
    editingClip && editingClip.text && editingClip.transform
      ? {
          clipId: editingClip.id,
          text: editingClip.text,
          cx: editingClip.transform.cx,
          cy: editingClip.transform.cy
        }
      : null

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
        const paths = pathsFromFileList(files)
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
        liveActive={live.active}
        onToggleLive={() => {
          live.toggle()
          // First program frame: force a compose even while paused/idle.
          dirtyRef.current = true
        }}
      />
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        {live.stream && <LiveMonitor stream={live.stream} onClose={live.stop} />}
        <div
          className="grid min-h-0 flex-1 overflow-hidden"
          style={{
            gridTemplateColumns: `${mediaPanelWidth}px var(--spacing-editor-gutter) minmax(0, 1fr) var(--spacing-editor-gutter) ${inspectorWidth}px`
          }}
        >
          <aside aria-label="Media panel" className="flex min-h-0 min-w-0 flex-col overflow-hidden bg-bg">
            <MediaPanel
              assets={assets}
              onAdd={addAssetToTimeline}
              onAddTextPreset={addTextOverlay}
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
            onAddText={() => addTextOverlay()}
            onAddImage={addImageOverlay}
            gridEnabled={gridEnabled}
            onToggleGrid={() => setGridEnabled((v) => !v)}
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
            textEdit={textEdit}
            onTextInput={(value) => {
              if (!editingTextId) return
              patchClipAnywhere(editingTextId, (c) => (c.text ? { ...c, text: { ...c.text, text: value } } : c))
              dirtyRef.current = true
            }}
            onTextEditCommit={() => setEditingTextId(null)}
          />
          <input
            ref={imageInputRef}
            type="file"
            accept="image/*,video/*"
            multiple
            className="hidden"
            onChange={(e) => {
              const paths = pathsFromFileList(Array.from(e.target.files ?? []))
              e.target.value = ''
              if (paths.length === 0) return
              void importForOverlay(paths).then((imported) => {
                imported.forEach((asset) => overlayAssetAtPlayhead(asset))
              })
            }}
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
              onPatchClip={patchClipAnywhere}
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
          onRecordClip={() => window.recorder.newRecording()}
          voiceoverRecording={voiceover.recording}
          voiceoverElapsed={voiceover.elapsed}
          onStartVoiceover={startVoiceover}
          onStopVoiceover={() => void voiceover.stop()}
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
