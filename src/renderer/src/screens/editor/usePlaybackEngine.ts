import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { LoadedAsset, SourceCrop, TrackDoc } from '@shared/types'
import { fillBackground } from '@/engine/backgrounds'
import {
  drawOverlays,
  drawScene,
  drawSourceCropEditor,
  type OverlayDraw,
  type WebcamOverlay
} from '@/engine/compositor'
import { normalizeSourceCrop } from '@/engine/crop'
import { computeCardLayout } from '@/engine/layout'
import { overlayDraw, overlayMediaAsset, type MediaFrame } from '@/engine/overlaySources'
import type { Sequence } from '@/engine/sequence'
import { gridCellPx, type SnapGuide } from '@/engine/snap'
import type { StyleSettings } from '@/engine/types'
import type { useMediaPool } from '@/util/useMediaPool'
import { clamp } from './model'

type MediaPool = ReturnType<typeof useMediaPool>

/** Editor-only preview grid + active alignment guides (never drawn on export). */
function drawGridAndGuides(
  ctx: CanvasRenderingContext2D,
  canvasWidth: number,
  canvasHeight: number,
  gridEnabled: boolean,
  guides: SnapGuide[]
): void {
  const refScale = canvasHeight / 1080
  if (gridEnabled) {
    const cell = gridCellPx(canvasWidth)
    if (cell > 1) {
      ctx.save()
      ctx.strokeStyle = 'rgba(255,255,255,0.12)'
      ctx.lineWidth = Math.max(1, refScale)
      for (let x = cell; x < canvasWidth - 0.5; x += cell) {
        ctx.beginPath()
        ctx.moveTo(x, 0)
        ctx.lineTo(x, canvasHeight)
        ctx.stroke()
      }
      for (let y = cell; y < canvasHeight - 0.5; y += cell) {
        ctx.beginPath()
        ctx.moveTo(0, y)
        ctx.lineTo(canvasWidth, y)
        ctx.stroke()
      }
      ctx.restore()
    }
  }
  if (guides.length > 0) {
    ctx.save()
    ctx.strokeStyle = 'rgba(56, 189, 248, 0.95)'
    ctx.lineWidth = Math.max(1, 1.5 * refScale)
    for (const g of guides) {
      ctx.beginPath()
      if (g.axis === 'x') {
        ctx.moveTo(g.pos, 0)
        ctx.lineTo(g.pos, canvasHeight)
      } else {
        ctx.moveTo(0, g.pos)
        ctx.lineTo(canvasWidth, g.pos)
      }
      ctx.stroke()
    }
    ctx.restore()
  }
}

export interface PlaybackEngineDeps {
  sequence: Sequence
  sequenceRef: RefObject<Sequence>
  pool: MediaPool
  mediaReady: boolean
  style: StyleSettings
  tracks: TrackDoc[]
  styleRef: RefObject<StyleSettings>
  canvasRef: RefObject<HTMLCanvasElement | null>
  /** Marks the canvas dirty; owned by the shell (written from many edit sites). */
  dirtyRef: MutableRefObject<boolean>
  // Preview-state refs read by the frame compositor.
  selectedClipIdsRef: RefObject<string[]>
  cropModeClipIdRef: RefObject<string | null>
  screenCropModeRef: RefObject<boolean>
  screenCropDraftRef: RefObject<SourceCrop | null>
  /** Preview grid toggle (editor-only draw + snap targets). */
  gridEnabledRef?: RefObject<boolean>
  /** Active alignment guides to draw during a drag (editor-only). */
  snapGuidesRef?: RefObject<SnapGuide[]>
  /** Live program-output canvas: when active, every frame is ALSO composited
   * clean (no selection/grid/crop chrome) into this canvas for captureStream. */
  liveProgramCanvasRef?: RefObject<HTMLCanvasElement | null>
  liveActiveRef?: RefObject<boolean>
}

export interface PlaybackEngine {
  playing: boolean
  time: number
  timeRef: MutableRefObject<number>
  playingRef: MutableRefObject<boolean>
  setPlaying: (p: boolean) => void
  /** Route audio and seek/park every pooled element for global time t. */
  syncToTime: (t: number, andPlay: boolean) => void
  scrub: (t: number) => void
  togglePlay: () => void
  /** Pause (if playing) then seek — precise arrow-key parking. */
  stepTo: (t: number) => void
  /** Jump to the previous/next edit point (clip or overlay edge). */
  seekToEdge: (dir: 1 | -1) => void
}

/**
 * The preview playback engine: owns the play/time clock, drives audio routing
 * across the media pool, and runs the requestAnimationFrame loop that advances
 * time and composites each frame. The frame compositor reads live preview state
 * (selection, crop mode) through refs the shell passes in, so selection outlines
 * and crop editors stay in sync without restarting the loop.
 */
export function usePlaybackEngine({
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
  liveProgramCanvasRef,
  liveActiveRef
}: PlaybackEngineDeps): PlaybackEngine {
  const [playing, setPlaying] = useState(false)
  const playingRef = useRef(false)
  const [time, setTime] = useState(0)
  const timeRef = useRef(0)
  // Wall-clock base for image clips (they have no media clock to follow).
  const wallBaseRef = useRef<{ wall: number; t: number } | null>(null)

  const setPlayingBoth = useCallback((p: boolean): void => {
    playingRef.current = p
    setPlaying(p)
  }, [])

  const syncToTime = useCallback(
    (t: number, andPlay: boolean): void => {
      const seq = sequenceRef.current
      const hit = seq.clipAt(t)
      // assetId -> playback intent at t. Main wins if an asset appears twice.
      const active = new Map<string, { sourceT: number; volume: number; muted: boolean; isMain: boolean }>()
      for (const { overlay, sourceT } of seq.overlaysAt(t)) {
        if (!overlay.asset) continue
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
          for (const el of [pooled.video, pooled.audio, pooled.mic, pooled.camera]) {
            if (el && !el.paused) el.pause()
          }
          continue
        }
        if (pooled.video) {
          pooled.video.muted = intent.muted
          pooled.video.volume = intent.volume
        }
        if (pooled.audio) {
          pooled.audio.muted = intent.muted
          pooled.audio.volume = intent.volume
        }
        if (pooled.mic) {
          pooled.mic.muted = !intent.isMain || styleRef.current.muteMic || seq.mainMuted
          pooled.mic.volume = intent.volume
        }
        // Companion tracks only follow the main clip; audio-only assets carry
        // their own primary clock.
        const els = intent.isMain ? [pooled.video, pooled.mic, pooled.camera] : [pooled.video, pooled.audio]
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
    [pool, sequenceRef, styleRef, dirtyRef]
  )

  const scrub = useCallback(
    (t: number): void => {
      const clamped = clamp(t, 0, sequenceRef.current.durationSec)
      timeRef.current = clamped
      setTime(clamped)
      syncToTime(clamped, playingRef.current)
    },
    [syncToTime, sequenceRef]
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
  }, [setPlayingBoth, syncToTime, sequenceRef])

  const stepTo = useCallback(
    (t: number): void => {
      if (playingRef.current) setPlayingBoth(false)
      scrub(t)
    },
    [setPlayingBoth, scrub]
  )

  const seekToEdge = useCallback(
    (dir: 1 | -1): void => {
      const seq = sequenceRef.current
      const edges = new Set<number>([0, seq.durationSec])
      for (const c of seq.clips) {
        edges.add(c.offsetSec)
        edges.add(c.offsetSec + c.durationSec)
      }
      for (const o of seq.overlays) {
        edges.add(o.offsetSec)
        edges.add(o.offsetSec + o.durationSec)
      }
      const t = timeRef.current
      const eps = 1e-3
      const sorted = [...edges].sort((a, b) => a - b)
      const target = dir > 0 ? sorted.find((x) => x > t + eps) : [...sorted].reverse().find((x) => x < t - eps)
      if (target != null) scrub(target)
    },
    [scrub, sequenceRef]
  )

  // Render loop: advance global time from the active clip's media clock (or
  // wall clock for images), hop across clip boundaries, and draw dirty frames.
  useEffect(() => {
    let raf = 0
    /**
     * Composite the scene at the playhead into any canvas. `chrome` selects the
     * editor pass (selection outlines, crop editor, grid/guides); the clean
     * pass is what export parity and the live program output see.
     */
    const composeScene = (
      ctx: CanvasRenderingContext2D,
      canvasWidth: number,
      canvasHeight: number,
      chrome: boolean
    ): void => {
      const t = clamp(timeRef.current, 0, sequence.durationSec)
      const hit = sequence.mainHidden ? null : sequence.clipAt(t)
      const pooled = hit ? pool.get(hit.clip.asset.id) : undefined
      const ready = hit ? pool.readyIds.has(hit.clip.asset.id) : false
      const source = ready ? (pooled?.video ?? pooled?.image) : undefined

      // Overlay-track clips active at t (kept seeked while paused). The media
      // pool resolves frames; the per-medium draw mapping lives in overlayDraw.
      const overlayDraws: OverlayDraw[] = []
      const theme = getComputedStyle(document.documentElement)
      const selectionColor = theme.getPropertyValue('--color-fg').trim() || '#f2f2ec'
      const selectionHandleOutline = theme.getPropertyValue('--color-bg').trim() || '#0a0a09'
      const pooledFrame = (asset: LoadedAsset, sourceT: number): MediaFrame | null => {
        const pooledAsset = pool.get(asset.id)
        if (!pooledAsset || !pool.readyIds.has(asset.id)) return null
        const frameSource = pooledAsset.video ?? pooledAsset.image
        if (!frameSource) return null
        if (pooledAsset.video && !playingRef.current && Math.abs(pooledAsset.video.currentTime - sourceT) > 0.1) {
          try {
            pooledAsset.video.currentTime = sourceT
          } catch {
            // Not seekable yet.
          }
        }
        return { source: frameSource, width: asset.width, height: asset.height }
      }
      for (const { overlay, sourceT } of sequence.overlaysAt(t)) {
        const mediaAsset = overlayMediaAsset(overlay)
        const draw = overlayDraw(
          overlay,
          mediaAsset ? pooledFrame(mediaAsset, sourceT) : null,
          chrome
            ? {
                selected: selectedClipIdsRef.current?.includes(overlay.doc.id) ?? false,
                cropEditing: overlay.doc.id === cropModeClipIdRef.current,
                selectionColor,
                selectionHandleOutline
              }
            : undefined
        )
        if (draw) overlayDraws.push(draw)
      }

      if (!hit || !source) {
        fillBackground(ctx, canvasWidth, canvasHeight, styleRef.current.background)
        drawOverlays(ctx, overlayDraws, canvasWidth, canvasHeight)
        if (chrome) {
          drawGridAndGuides(ctx, canvasWidth, canvasHeight, gridEnabledRef?.current ?? false, snapGuidesRef?.current ?? [])
        }
        return
      }
      if (chrome && screenCropModeRef.current) {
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
          canvasWidth,
          canvasHeight,
          hit.clip.asset.width,
          hit.clip.asset.height
        )
        const layout = computeCardLayout({
          style: cropEditorStyle,
          camera: cropEditorFrame.camera,
          canvasWidth,
          canvasHeight,
          videoWidth: hit.clip.asset.width,
          videoHeight: hit.clip.asset.height
        })
        drawSourceCropEditor(ctx, layout, crop, canvasWidth, canvasHeight, selectionColor, selectionHandleOutline)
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
        canvasWidth,
        canvasHeight,
        hit.clip.asset.width,
        hit.clip.asset.height,
        webcam,
        overlayDraws
      )
      if (chrome) {
        drawGridAndGuides(ctx, canvasWidth, canvasHeight, gridEnabledRef?.current ?? false, snapGuidesRef?.current ?? [])
      }
    }

    /** Editor preview (with chrome) plus, when live, the clean program frame. */
    const drawFrame = (ctx: CanvasRenderingContext2D, canvas: HTMLCanvasElement): void => {
      composeScene(ctx, canvas.width, canvas.height, true)
      const program = liveProgramCanvasRef?.current
      if (liveActiveRef?.current && program) {
        const programCtx = program.getContext('2d')
        if (programCtx) composeScene(programCtx, program.width, program.height, false)
      }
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
      // Audio-only overlays (voiceovers) have no video clock and can begin
      // between clip boundaries, so syncToTime alone may never start them.
      // Reconcile their playback against the playhead every frame.
      const activeAudio = new Set<string>()
      for (const { overlay, sourceT } of sequence.overlaysAt(timeRef.current)) {
        if (!overlay.asset) continue
        const audio = pool.get(overlay.asset.id)?.audio
        if (!audio) continue
        activeAudio.add(overlay.asset.id)
        if (playingRef.current) {
          if (Math.abs(audio.currentTime - sourceT) > 0.25) {
            try {
              audio.currentTime = sourceT
            } catch {
              // Not seekable yet.
            }
          }
          if (audio.paused) void audio.play().catch(() => {})
        } else if (!audio.paused) {
          audio.pause()
        }
      }
      for (const pooled of pool.all()) {
        if (pooled.audio && !pooled.audio.paused && !activeAudio.has(pooled.asset.id)) pooled.audio.pause()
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
  }, [
    sequence,
    style,
    pool,
    pool.readyIds,
    mediaReady,
    setPlayingBoth,
    syncToTime,
    canvasRef,
    dirtyRef,
    styleRef,
    selectedClipIdsRef,
    cropModeClipIdRef,
    screenCropModeRef,
    screenCropDraftRef
  ])

  // Re-route audio when mutes/volumes/tracks change mid-session.
  useEffect(() => {
    syncToTime(timeRef.current, playingRef.current)
  }, [style.muteMic, style.muteSystem, tracks, syncToTime])

  return {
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
  }
}
