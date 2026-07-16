import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { RecordingMeta } from '@shared/types'
import { drawScene } from '@/engine/compositor'
import { exportMp4 } from '@/engine/exporter'
import { analyzeRecording, buildProject } from '@/engine/scene'
import { DEFAULT_STYLE, outputDimensions, type StyleSettings } from '@/engine/types'
import { formatTime } from '@/util/format'
import Inspector from './Inspector'

/** Preview renders at a capped size; export always uses full output resolution. */
const PREVIEW_MAX_W = 1400
const PREVIEW_MAX_H = 760

type ExportState = { phase: 'idle' } | { phase: 'running'; progress: number } | { phase: 'done'; path: string }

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
  const [style, setStyle] = useState<StyleSettings>(DEFAULT_STYLE)
  const [playing, setPlaying] = useState(false)
  const [time, setTime] = useState(0)
  const [exportState, setExportState] = useState<ExportState>({ phase: 'idle' })
  const [videoReady, setVideoReady] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Expensive, zoom-independent analysis is memoized on the recording only;
  // only the (cheap) camera plan is rebuilt when zoom intensity changes.
  const analysis = useMemo(
    () => analyzeRecording(meta.events, meta.durationSec, meta.videoWidth, meta.videoHeight),
    [meta]
  )
  const project = useMemo(() => buildProject(analysis, style.zoomIntensity), [analysis, style.zoomIntensity])

  const output = useMemo(
    () => outputDimensions(style.aspect, meta.videoWidth, meta.videoHeight),
    [style.aspect, meta.videoWidth, meta.videoHeight]
  )
  const previewScale = Math.min(1, PREVIEW_MAX_W / output.width, PREVIEW_MAX_H / output.height)
  const canvasW = Math.round(output.width * previewScale)
  const canvasH = Math.round(output.height * previewScale)

  useEffect(() => {
    // `active` guards against a discarded video element (from StrictMode's
    // double-mount or a meta change) firing an abort error / late load that
    // would clobber the state of the current one.
    let active = true
    setVideoReady(false)
    setLoadError(null)
    const video = document.createElement('video')
    video.src = meta.videoUrl
    video.muted = true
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
      // MEDIA_ERR_ABORTED (1) means we tore the element down on purpose.
      if (code === MediaError.MEDIA_ERR_ABORTED) return
      setLoadError(
        code === MediaError.MEDIA_ERR_DECODE || code === MediaError.MEDIA_ERR_SRC_NOT_SUPPORTED
          ? 'This recording could not be decoded. It may be from an older build — try recording again.'
          : 'Could not load the recording.'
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
  }, [meta.videoUrl])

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
      if (e.code === 'Space' && (e.target as HTMLElement)?.tagName !== 'INPUT') {
        e.preventDefault()
        togglePlay()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [togglePlay])

  const scrub = (t: number): void => {
    const video = videoRef.current
    if (!video) return
    video.currentTime = t
    dirtyRef.current = true
    setTime(t)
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
    <div className="edit-screen">
      <div className="edit-main">
        <div className="preview-wrap">
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            className="preview-canvas"
            style={{ visibility: videoReady ? 'visible' : 'hidden' }}
          />
          {!videoReady && !loadError && (
            <div className="preview-status">
              <div className="spinner" />
              <p>Preparing your recording…</p>
            </div>
          )}
          {loadError && (
            <div className="preview-status">
              <div className="status-icon">⚠</div>
              <p>{loadError}</p>
              <button className="btn btn-ghost" onClick={onBack}>
                New recording
              </button>
            </div>
          )}
        </div>
        <div className="transport">
          <button className="btn btn-icon" onClick={togglePlay} disabled={!videoReady}>
            {playing ? '⏸' : '▶'}
          </button>
          <span className="time">{formatTime(time)}</span>
          <input
            type="range"
            className="scrubber"
            min={0}
            max={project.durationSec}
            step={0.01}
            value={time}
            onChange={(e) => scrub(Number(e.target.value))}
          />
          <span className="time">{formatTime(project.durationSec)}</span>
        </div>
      </div>

      <aside className="sidebar">
        <Inspector
          style={style}
          onChange={setStyle}
          segments={project.segments}
          duration={project.durationSec}
          currentTime={time}
          onSeek={scrub}
        />
        <div className="sidebar-footer">
          <div className="meta-note">
            {output.width}×{output.height} · {style.aspect === 'source' ? 'source' : style.aspect}
          </div>
          <button
            className="btn btn-primary"
            onClick={startExport}
            disabled={exportState.phase === 'running' || !videoReady}
          >
            Export MP4
          </button>
          <button
            className="btn btn-ghost"
            onClick={() => {
              window.recorder.newRecording()
              onBack()
            }}
          >
            New recording
          </button>
        </div>
      </aside>

      {exportState.phase === 'running' && (
        <div className="overlay">
          <div className="overlay-card">
            <h3>Exporting…</h3>
            <div className="progress-track">
              <div className="progress-fill" style={{ width: `${exportState.progress * 100}%` }} />
            </div>
            <p>{Math.round(exportState.progress * 100)}%</p>
          </div>
        </div>
      )}
      {exportState.phase === 'done' && (
        <div className="overlay" onClick={() => setExportState({ phase: 'idle' })}>
          <div className="overlay-card">
            <h3>Saved</h3>
            <p className="path">{exportState.path}</p>
            <button className="btn btn-primary" onClick={() => setExportState({ phase: 'idle' })}>
              Done
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
