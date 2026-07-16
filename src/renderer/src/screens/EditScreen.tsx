import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RecordingMeta } from '@shared/types'
import { segmentsToRegions, zoomLevelForIntensity } from '@/engine/camera'
import { drawScene } from '@/engine/compositor'
import { exportMp4 } from '@/engine/exporter'
import { computeCardLayout } from '@/engine/layout'
import { analyzeRecording, buildProject } from '@/engine/scene'
import { DEFAULT_STYLE, outputDimensions, type StyleSettings, type ZoomRegion } from '@/engine/types'
import { formatTime } from '@/util/format'
import { useHistory } from '@/util/useHistory'
import { Button, Modal, ProgressBar, Spinner } from '@/ui'
import EditorHeader from './EditorHeader'
import Inspector, { InspectorTabs, type TabId } from './inspector/Inspector'
import PreviewToolbar from './PreviewToolbar'
import Timeline from './timeline/Timeline'

/** Preview renders at a capped size; export always uses full output resolution. */
const PREVIEW_MAX_W = 1400
const PREVIEW_MAX_H = 760

type ExportState = { phase: 'idle' } | { phase: 'running'; progress: number } | { phase: 'done'; path: string }

/** The undoable editor document: everything a user edit can change. */
interface EditorDoc {
  style: StyleSettings
  zooms: ZoomRegion[]
}

export default function EditScreen({
  meta,
  onBack
}: {
  meta: RecordingMeta
  onBack: () => void
}): React.JSX.Element {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  const videoRef = useRef<HTMLVideoElement | null>(null)
  // When paused, the canvas only needs redrawing after a change (scrub, seek,
  // style edit) — this flag avoids burning a full-res redraw every frame at idle.
  const dirtyRef = useRef(true)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [exportState, setExportState] = useState<ExportState>({ phase: 'idle' })
  const [videoReady, setVideoReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)
  // Bumped to force the video element to be recreated and reloaded (manual
  // "Try again" from the error state).
  const [reloadKey, setReloadKey] = useState(0)
  const [selectedZoomId, setSelectedZoomId] = useState<string | null>(null)
  const [inspectorTab, setInspectorTab] = useState<TabId>('background')
  // Horizontal timeline zoom (1 = fit). Lives here so the control can sit in the
  // transport bar under the preview.
  const [timelineZoom, setTimelineZoom] = useState(1)

  // Style + editable zoom regions form one undoable document. Zoom regions are
  // the single source of truth for the camera path.
  const {
    present: doc,
    update: updateDoc,
    undo,
    redo,
    reset: resetDoc,
    canUndo,
    canRedo
  } = useHistory<EditorDoc>({ style: DEFAULT_STYLE, zooms: [] })
  const { style, zooms } = doc
  const setStyle = useCallback((s: StyleSettings): void => updateDoc((d) => ({ ...d, style: s })), [updateDoc])

  // Expensive, zoom-independent analysis is memoized on the recording only;
  // the (cheap) camera plan is rebuilt from the editable zoom regions.
  const analysis = useMemo(
    () => analyzeRecording(meta.events, meta.durationSec, meta.videoWidth, meta.videoHeight),
    [meta]
  )
  const project = useMemo(() => buildProject(analysis, zooms), [analysis, zooms])

  // Seed the document from auto-detection whenever a new recording loads,
  // starting a fresh undo timeline. The current style is preserved via a ref.
  const styleRef = useRef(style)
  styleRef.current = style
  useEffect(() => {
    resetDoc({
      style: styleRef.current,
      zooms: segmentsToRegions(analysis.segments, styleRef.current.zoomIntensity)
    })
    setSelectedZoomId(null)
  }, [analysis, resetDoc])

  const updateZoom = useCallback(
    (id: string, patch: Partial<ZoomRegion>): void => {
      updateDoc((d) => ({ ...d, zooms: d.zooms.map((z) => (z.id === id ? { ...z, ...patch } : z)) }))
    },
    [updateDoc]
  )

  const addZoom = useCallback(
    (start: number): void => {
      const dur = project.durationSec
      const end = Math.min(dur, start + Math.min(2, Math.max(0.6, dur * 0.15)))
      const id = `manual-${Date.now()}`
      const zoom = zoomLevelForIntensity(styleRef.current.zoomIntensity)
      updateDoc((d) => ({ ...d, zooms: [...d.zooms, { id, start, end, zoom, cx: 0.5, cy: 0.5, auto: false }] }))
      setSelectedZoomId(id)
    },
    [project.durationSec, updateDoc]
  )

  const removeZoom = useCallback(
    (id: string): void => {
      updateDoc((d) => ({ ...d, zooms: d.zooms.filter((z) => z.id !== id) }))
      setSelectedZoomId((cur) => (cur === id ? null : cur))
    },
    [updateDoc]
  )

  const redetectZooms = useCallback((): void => {
    updateDoc((d) => ({ ...d, zooms: segmentsToRegions(analysis.segments, d.style.zoomIntensity) }))
    setSelectedZoomId(null)
  }, [analysis, updateDoc])

  const output = useMemo(
    () => outputDimensions(style.aspect, meta.videoWidth, meta.videoHeight),
    [style.aspect, meta.videoWidth, meta.videoHeight]
  )

  // Human-readable title from the recording folder's timestamp (rec-<ms>).
  const title = useMemo(() => {
    const m = meta.folder.match(/rec-(\d+)/)
    const d = m ? new Date(Number(m[1])) : null
    return d ? `Recording · ${d.toLocaleString()}` : 'Recording'
  }, [meta.folder])
  const previewScale = Math.min(1, PREVIEW_MAX_W / output.width, PREVIEW_MAX_H / output.height)
  // On-screen (CSS) size of the preview.
  const cssW = Math.round(output.width * previewScale)
  const cssH = Math.round(output.height * previewScale)
  // Backing-store size: render at Retina density so the preview isn't soft,
  // but never larger than the actual output resolution (no wasted pixels).
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
  const canvasW = Math.min(output.width, Math.round(cssW * dpr))
  const canvasH = Math.round((canvasW * output.height) / output.width)

  useEffect(() => {
    // `active` guards against a discarded video element (from StrictMode's
    // double-mount or a meta change) firing an abort error / late load that
    // would clobber the state of the current one.
    let active = true
    // Transient failures are common when Electron's GPU/network service crashes
    // and restarts (especially in VMs): the file is fine, the media pipeline just
    // died mid-load. Reload a few times with backoff before surfacing an error.
    const MAX_RETRIES = 4
    let attempts = 0
    setVideoReady(false)
    setLoadError(null)
    const video = document.createElement('video')
    video.src = meta.videoUrl
    video.muted = !meta.hasAudio
    video.preload = 'auto'
    video.onloadeddata = () => {
      if (active) {
        dirtyRef.current = true
        setVideoReady(true)
      }
    }
    video.onseeked = () => {
      dirtyRef.current = true
    }
    video.onerror = () => {
      if (!active) return
      const code = video.error?.code
      // eslint-disable-next-line no-console
      console.warn(
        '[video] error code=', code,
        'message=', video.error?.message,
        'networkState=', video.networkState,
        'readyState=', video.readyState,
        'src=', video.currentSrc
      )
      // MEDIA_ERR_ABORTED (1) means we tore the element down on purpose.
      if (code === MediaError.MEDIA_ERR_ABORTED) return
      // Retry everything except an explicitly unsupported source. A crashed
      // GPU/media pipeline frequently fires `error` with a null MediaError
      // (code === undefined), so we must NOT gate retries on a specific code.
      // Back off progressively to let a restarting service recover.
      const permanent = code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
      if (!permanent && attempts < MAX_RETRIES) {
        attempts += 1
        setTimeout(() => {
          if (!active) return
          video.load()
        }, 300 * attempts)
        return
      }
      setLoadError(
        permanent
          ? 'This recording could not be decoded. It may be from an older build — try recording again.'
          : 'Could not load the recording. The video service may have crashed — try again.'
      )
    }
    videoRef.current = video
    return () => {
      active = false
      video.onerror = null
      video.onloadeddata = null
      video.onseeked = null
      video.pause()
      video.removeAttribute('src')
      video.load()
      videoRef.current = null
    }
  }, [meta.videoUrl, reloadKey])

  // Render loop: composite the scene at the video's current time. When playing
  // it runs every frame; when paused it only redraws once per change (dirty
  // flag), and only advances the `time` state while playing to avoid a 60Hz
  // re-render storm at idle. The canvas is a pure function of (t, style).
  useEffect(() => {
    if (!videoReady) return
    dirtyRef.current = true
    let raf = 0
    const loop = (): void => {
      const canvas = canvasRef.current
      const video = videoRef.current
      const ctx = canvas?.getContext('2d')
      if (canvas && video && ctx && (playing || dirtyRef.current)) {
        const t = Math.min(video.currentTime, project.durationSec)
        drawScene(ctx, video, project.evaluate(t), style, canvas.width, canvas.height, meta.videoWidth, meta.videoHeight)
        dirtyRef.current = false
        if (playing) {
          setTime(t)
          if (video.ended) setPlaying(false)
        }
      }
      raf = requestAnimationFrame(loop)
    }
    raf = requestAnimationFrame(loop)
    return () => cancelAnimationFrame(raf)
  }, [videoReady, playing, project, style, meta])

  const togglePlay = useCallback(() => {
    const video = videoRef.current
    if (!video) return
    if (video.paused) {
      if (video.ended || video.currentTime >= project.durationSec - 0.05) video.currentTime = 0
      video.play()
      setPlaying(true)
    } else {
      video.pause()
      setPlaying(false)
    }
  }, [project.durationSec])

  useEffect(() => {
    const onKey = (e: KeyboardEvent): void => {
      const tag = (e.target as HTMLElement)?.tagName
      if (e.code === 'Space' && tag !== 'INPUT') {
        e.preventDefault()
        togglePlay()
      } else if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault()
        if (e.shiftKey) redo()
        else undo()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay, undo, redo])

  const scrub = (t: number): void => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = t
    dirtyRef.current = true
    setTime(t)
  }

  // Click the preview to retarget the selected zoom: map the clicked canvas
  // pixel back through the current frame's card layout to normalized video
  // coordinates (the inverse of what the compositor draws).
  const retargetFromCanvas = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (!selectedZoomId) return
    const canvas = canvasRef.current
    const video = videoRef.current
    if (!canvas || !video) return
    const rect = canvas.getBoundingClientRect()
    const bx = ((e.clientX - rect.left) / rect.width) * canvas.width
    const by = ((e.clientY - rect.top) / rect.height) * canvas.height
    const cam = project.evaluate(Math.min(video.currentTime, project.durationSec)).camera
    const layout = computeCardLayout({
      style,
      camera: cam,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      videoWidth: meta.videoWidth,
      videoHeight: meta.videoHeight
    })
    const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))
    const nx = clamp01((bx - layout.dx) / (meta.videoWidth * layout.scale))
    const ny = clamp01((by - layout.dy) / (meta.videoHeight * layout.scale))
    updateZoom(selectedZoomId, { cx: nx, cy: ny })
  }

  const startExport = async (): Promise<void> => {
    videoRef.current?.pause()
    setPlaying(false)
    setExportState({ phase: 'running', progress: 0 })
    try {
      const buffer = await exportMp4({
        project,
        style,
        videoUrl: meta.videoUrl,
        outputWidth: output.width,
        outputHeight: output.height,
        onProgress: (p) => setExportState({ phase: 'running', progress: p })
      })
      const path = await window.recorder.saveExport(buffer, `recording-${Date.now()}.mp4`)
      setExportState(path ? { phase: 'done', path } : { phase: 'idle' })
    } catch (err) {
      alert(`Export failed: ${err instanceof Error ? err.message : err}`)
      setExportState({ phase: 'idle' })
    }
  }

  const startExportRef = useRef(startExport)
  startExportRef.current = startExport
  useEffect(() => window.editorEvents.onExportRequested(() => void startExportRef.current()), [])

  return (
    <>
      <EditorHeader
        title={title}
        onBack={onBack}
        onOpenFolder={() => window.recorder.revealRecording(meta.folder)}
        onUndo={undo}
        onRedo={redo}
        canUndo={canUndo}
        canRedo={canRedo}
        onExport={startExport}
        exportDisabled={exportState.phase === 'running' || !videoReady}
      />
      <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex min-h-0 flex-1">
      <div className="relative flex min-w-0 flex-1 flex-col p-5">
        <InspectorTabs tab={inspectorTab} onTab={setInspectorTab} className="absolute top-5 right-5 z-[3]" />
        <PreviewToolbar aspect={style.aspect} onAspectChange={(a) => setStyle({ ...style, aspect: a })} />
        <div className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden">
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            className="max-h-full max-w-full object-contain"
            style={{
              width: `${cssW}px`,
              height: `${cssH}px`,
              visibility: videoReady ? 'visible' : 'hidden',
              cursor: selectedZoomId ? 'crosshair' : 'default'
            }}
            onClick={retargetFromCanvas}
          />
          {selectedZoomId && videoReady && (
            <div className="pointer-events-none absolute bottom-3 left-1/2 z-[4] -translate-x-1/2 rounded-full border border-border bg-black/70 px-3 py-[5px] text-[11px] text-white">
              Click to set this zoom&rsquo;s target
            </div>
          )}
          {!videoReady && !loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
              <Spinner />
              <p className="max-w-[340px] leading-normal">Preparing your recording…</p>
            </div>
          )}
          {loadError && (
            <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
              <div className="text-[30px] text-danger">⚠</div>
              <p className="max-w-[340px] leading-normal">{loadError}</p>
              <div className="flex items-center gap-2.5">
                <Button variant="primary" onClick={() => setReloadKey((k) => k + 1)}>
                  Try again
                </Button>
                <Button variant="ghost" onClick={onBack}>
                  Back to home
                </Button>
              </div>
            </div>
          )}
        </div>
        <div className="relative flex flex-shrink-0 items-center justify-center gap-2.5 pt-3">
          <Button size="icon" onClick={() => scrub(0)} disabled={!videoReady} title="Jump to start">
            ⏮
          </Button>
          <Button size="icon" onClick={togglePlay} disabled={!videoReady}>
            {playing ? '⏸' : '▶'}
          </Button>
          <Button size="icon" onClick={() => scrub(project.durationSec)} disabled={!videoReady} title="Jump to end">
            ⏭
          </Button>
          <span className="flex-shrink-0 text-[12px] text-fg-dim tabular-nums">
            {formatTime(time)} / {formatTime(project.durationSec)}
          </span>
          <div className="absolute right-0 flex items-center gap-2">
            <span className="text-[10px] tracking-[0.08em] uppercase text-fg-dim">Zoom</span>
            <input
              type="range"
              className="w-[120px] accent-accent"
              min={1}
              max={30}
              step={0.5}
              value={timelineZoom}
              onChange={(e) => setTimelineZoom(Number(e.target.value))}
            />
          </div>
        </div>
      </div>

      <aside className="flex min-h-0 w-[340px] flex-shrink-0 flex-col overflow-hidden bg-bg">
        <Inspector
          tab={inspectorTab}
          style={style}
          onChange={setStyle}
          duration={project.durationSec}
          currentTime={time}
          onSeek={scrub}
          zooms={zooms}
          selectedZoomId={selectedZoomId}
          onSelectZoom={setSelectedZoomId}
          onUpdateZoom={updateZoom}
          onRemoveZoom={removeZoom}
          onRedetectZooms={redetectZooms}
        />
      </aside>
      </div>

      <div className="flex flex-shrink-0 flex-col gap-3 px-5 pb-5">
        <Timeline
          duration={project.durationSec}
          currentTime={time}
          playing={playing}
          onSeek={scrub}
          zoom={timelineZoom}
          ready={videoReady}
          videoUrl={meta.videoUrl}
          videoWidth={meta.videoWidth}
          videoHeight={meta.videoHeight}
          hasAudio={meta.hasAudio}
          zooms={zooms}
          selectedZoomId={selectedZoomId}
          onSelectZoom={setSelectedZoomId}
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
    </>
  )
}
