import { useCallback, useEffect, useRef, useState, type MutableRefObject, type RefObject } from 'react'
import type { SourceCrop, TrackDoc } from '@shared/types'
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
import type { Sequence } from '@/engine/sequence'
import type { StyleSettings } from '@/engine/types'
import type { useMediaPool } from '@/util/useMediaPool'
import { clamp } from './model'

type MediaPool = ReturnType<typeof useMediaPool>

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
  screenCropDraftRef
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
          selected: selectedClipIdsRef.current?.includes(overlay.doc.id) ?? false,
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
