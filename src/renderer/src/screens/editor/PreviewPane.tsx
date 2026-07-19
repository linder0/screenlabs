import { useEffect, useLayoutEffect, useState, type MutableRefObject, type RefObject } from 'react'
import type { LoadedAsset, TextContent } from '@shared/types'
import type { AspectId } from '@/engine/types'
import { measureTextOverlay, DEFAULT_TEXT_FONT } from '@/engine/compositor'
import { formatTime } from '@/util/format'
import { FitIcon, MinusIcon, PlusIcon } from '@/components/icons'
import { Button, Spinner } from '@/ui'
import FilePreview from '../FilePreview'
import PreviewToolbar from '../PreviewToolbar'
import {
  clamp,
  PREVIEW_CTRL_BTN,
  PREVIEW_MAX_H,
  PREVIEW_MAX_W,
  PREVIEW_MAX_ZOOM,
  PREVIEW_MIN_ZOOM
} from './model'

export interface PreviewPaneProps {
  previewMode: 'project' | 'file'
  onModeChange: (mode: 'project' | 'file') => void
  focusedAsset: LoadedAsset | null
  aspect: AspectId
  onAspectChange: (aspect: AspectId) => void
  cropActive: boolean
  cropApplied: boolean
  onToggleCrop: () => void
  onResetCrop: () => void
  onAddText: () => void
  onAddImage: () => void
  gridEnabled: boolean
  onToggleGrid: () => void
  previewHostRef: RefObject<HTMLDivElement | null>
  canvasRef: RefObject<HTMLCanvasElement | null>
  previewFullscreen: boolean
  setPreviewFullscreen: (v: boolean) => void
  output: { width: number; height: number }
  mediaReady: boolean
  poolError: string | null
  onRetry: () => void
  onBack: () => void
  selectedZoomId: string | null
  screenCropMode: boolean
  previewCursor: string
  setPreviewCursor: (updater: string | ((c: string) => string)) => void
  screenCropModeRef: RefObject<boolean>
  selectedZoomIdRef: RefObject<string | null>
  dirtyRef: MutableRefObject<boolean>
  onCanvasClick: (e: React.MouseEvent<HTMLCanvasElement>) => void
  onCanvasPointerDown: (e: React.PointerEvent<HTMLCanvasElement>) => void
  onCanvasPointerMove: (e: React.PointerEvent<HTMLCanvasElement>) => void
  onCanvasDoubleClick: (e: React.MouseEvent<HTMLCanvasElement>) => void
  scrub: (t: number) => void
  togglePlay: () => void
  playing: boolean
  time: number
  durationSec: number
  /** When set, the currently inline-edited text element. */
  textEdit: { clipId: string; text: TextContent; cx: number; cy: number } | null
  onTextInput: (value: string) => void
  onTextEditCommit: () => void
}

/**
 * The center preview column: the mode/aspect/crop toolbar, the compositor canvas
 * (with its scroll area and pointer wiring), the transport bar, and the preview
 * zoom/fullscreen controls. Owns the preview zoom + fit-scale math so backing
 * store sizing stays local to where the canvas is rendered.
 */
export default function PreviewPane({
  previewMode,
  onModeChange,
  focusedAsset,
  aspect,
  onAspectChange,
  cropActive,
  cropApplied,
  onToggleCrop,
  onResetCrop,
  onAddText,
  onAddImage,
  gridEnabled,
  onToggleGrid,
  previewHostRef,
  canvasRef,
  previewFullscreen,
  setPreviewFullscreen,
  output,
  mediaReady,
  poolError,
  onRetry,
  onBack,
  selectedZoomId,
  screenCropMode,
  previewCursor,
  setPreviewCursor,
  screenCropModeRef,
  selectedZoomIdRef,
  dirtyRef,
  onCanvasClick,
  onCanvasPointerDown,
  onCanvasPointerMove,
  onCanvasDoubleClick,
  scrub,
  togglePlay,
  playing,
  time,
  durationSec,
  textEdit,
  onTextInput,
  onTextEditCommit
}: PreviewPaneProps): React.JSX.Element {
  const [previewBounds, setPreviewBounds] = useState({ width: 0, height: 0 })
  // Preview zoom: null means auto-fit; a number is a manual scale (output px ->
  // css px) the user dialed in.
  const [previewZoom, setPreviewZoom] = useState<number | null>(null)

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
  }, [previewHostRef])

  // Auto-fit scale: the largest scale that keeps the whole frame inside the
  // available preview area (so it never hides behind the timeline or panels),
  // capped so a small recording isn't upscaled into a blurry mess.
  const fitScale = Math.min(
    1,
    PREVIEW_MAX_W / output.width,
    PREVIEW_MAX_H / output.height,
    previewBounds.width > 0 ? previewBounds.width / output.width : Infinity,
    previewBounds.height > 0 ? previewBounds.height / output.height : Infinity
  )
  // In auto mode the preview follows the fit scale; otherwise it uses the manual
  // zoom. Zooming in past the fit lets the host scroll instead of clipping.
  const displayScale = previewZoom ?? fitScale
  const displayW = Math.max(1, Math.floor(output.width * displayScale))
  const displayH = Math.max(1, Math.floor(output.height * displayScale))
  // Backing-store size: render at Retina density so the preview isn't soft, but
  // never larger than the actual output resolution (no wasted pixels).
  const dpr = Math.min(typeof window !== 'undefined' ? window.devicePixelRatio || 1 : 1, 2)
  const canvasW = Math.min(output.width, Math.round(displayW * dpr))
  const canvasH = Math.round((canvasW * output.height) / output.width)

  // Changing a canvas's width/height attributes wipes its pixels. That happens
  // on zoom, window/panel resize, and entering/exiting fullscreen — none of
  // which set the dirty flag — so the frame would stay black until the next
  // play/scrub. Request a redraw whenever the backing store or layout changes.
  useEffect(() => {
    dirtyRef.current = true
  }, [canvasW, canvasH, previewFullscreen, dirtyRef])

  // Position and style for the inline text-edit textarea, computed from the
  // measured text box mapped through the canvas's on-screen scale. Recomputed
  // whenever the content, font, or canvas geometry changes.
  const [editBox, setEditBox] = useState<{
    left: number
    top: number
    width: number
    height: number
    fontPx: number
    align: CanvasTextAlign
    color: string
    fontFamily: string
    bold: boolean
    italic: boolean
  } | null>(null)

  useLayoutEffect(() => {
    if (!textEdit) {
      setEditBox(null)
      return
    }
    const canvas = canvasRef.current
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const box = measureTextOverlay(
      ctx,
      { text: textEdit.text, cx: textEdit.cx, cy: textEdit.cy },
      canvas.width,
      canvas.height
    )
    const rect = canvas.getBoundingClientRect()
    const sx = rect.width / Math.max(1, canvas.width)
    const sy = rect.height / Math.max(1, canvas.height)
    setEditBox({
      left: rect.left + box.x * sx,
      top: rect.top + box.y * sy,
      width: box.w * sx,
      height: box.h * sy,
      fontPx: box.fontPx * sy,
      align: (textEdit.text.align ?? 'center') as CanvasTextAlign,
      color: textEdit.text.color || '#ffffff',
      fontFamily: textEdit.text.fontFamily || DEFAULT_TEXT_FONT,
      bold: textEdit.text.bold ?? false,
      italic: textEdit.text.italic ?? false
    })
  }, [textEdit, canvasRef, canvasW, canvasH, displayScale, previewFullscreen])

  const zoomPreview = (direction: 1 | -1): void => {
    setPreviewZoom((current) => {
      const base = current ?? fitScale
      const next = direction > 0 ? base * 1.25 : base / 1.25
      return clamp(next, PREVIEW_MIN_ZOOM, PREVIEW_MAX_ZOOM)
    })
  }
  const resetPreviewZoom = (): void => setPreviewZoom(null)

  return (
    <main aria-label="Preview" className="relative flex min-w-0 flex-col px-editor-gap pt-editor-gap pb-editor-gap">
      <PreviewToolbar
        mode={previewMode}
        fileName={focusedAsset?.name ?? null}
        onModeChange={onModeChange}
        aspect={aspect}
        onAspectChange={onAspectChange}
        cropActive={cropActive}
        cropApplied={cropApplied}
        onToggleCrop={onToggleCrop}
        onResetCrop={onResetCrop}
        onAddText={onAddText}
        onAddImage={onAddImage}
        gridEnabled={gridEnabled}
        onToggleGrid={onToggleGrid}
      />
      <div
        ref={previewHostRef}
        className={previewFullscreen ? 'fixed inset-0 z-[70] flex bg-black' : 'relative flex min-h-0 flex-1'}
      >
        {/* Dedicated scroll area: the canvas centers with auto margins when it
            fits, and the area scrolls once the user zooms in past fit. */}
        <div className="absolute inset-0 flex overflow-auto">
          <canvas
            ref={canvasRef}
            width={canvasW}
            height={canvasH}
            className="m-auto block flex-shrink-0 object-contain"
            style={{
              width: `${displayW}px`,
              height: `${displayH}px`,
              visibility: previewMode === 'project' && mediaReady ? 'visible' : 'hidden',
              pointerEvents: previewMode === 'project' ? 'auto' : 'none',
              cursor: !screenCropMode && selectedZoomId ? 'crosshair' : previewCursor
            }}
            onClick={onCanvasClick}
            onPointerDown={onCanvasPointerDown}
            onPointerMove={onCanvasPointerMove}
            onPointerLeave={() =>
              setPreviewCursor(!screenCropModeRef.current && selectedZoomIdRef.current ? 'crosshair' : 'default')
            }
            onDoubleClick={onCanvasDoubleClick}
          />
        </div>
        {textEdit && editBox && (
          <textarea
            autoFocus
            value={textEdit.text.text}
            onChange={(e) => onTextInput(e.target.value)}
            onFocus={(e) => e.currentTarget.select()}
            onKeyDown={(e) => {
              if (e.key === 'Escape' || (e.key === 'Enter' && !e.shiftKey)) {
                e.preventDefault()
                onTextEditCommit()
              }
              e.stopPropagation()
            }}
            onBlur={onTextEditCommit}
            className="fixed z-[80] resize-none overflow-hidden rounded-[4px] border border-white/60 bg-black/35 p-0 leading-[1.25] outline-none"
            style={{
              left: `${editBox.left}px`,
              top: `${editBox.top}px`,
              width: `${editBox.width}px`,
              height: `${editBox.height}px`,
              fontSize: `${editBox.fontPx}px`,
              fontFamily: editBox.fontFamily,
              fontWeight: editBox.bold ? 700 : 400,
              fontStyle: editBox.italic ? 'italic' : 'normal',
              textAlign: editBox.align,
              color: editBox.color
            }}
          />
        )}
        {previewMode === 'file' && focusedAsset && <FilePreview asset={focusedAsset} />}
        {previewMode === 'project' && selectedZoomId && mediaReady && (
          <div className="pointer-events-none absolute bottom-3 left-1/2 z-[4] -translate-x-1/2 rounded-full border border-border bg-black/70 px-3 py-[5px] text-[11px] text-white">
            Click to set this zoom&rsquo;s target
          </div>
        )}
        {previewMode === 'project' && !mediaReady && !poolError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
            <Spinner />
            <p className="max-w-[340px] leading-normal">Preparing your project…</p>
          </div>
        )}
        {previewMode === 'project' && poolError && (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-3.5 p-6 text-center text-[13px] text-fg-dim">
            <div className="text-[30px] text-danger">⚠</div>
            <p className="max-w-[340px] leading-normal">{poolError}</p>
            <div className="flex items-center gap-2.5">
              <Button variant="primary" onClick={onRetry}>
                Try again
              </Button>
              <Button variant="ghost" onClick={onBack}>
                Back to home
              </Button>
            </div>
          </div>
        )}
        {previewFullscreen && previewMode === 'project' && (
          <div className="absolute bottom-6 left-1/2 z-[5] flex -translate-x-1/2 items-center gap-1 rounded-xl bg-panel/95 p-1 shadow-menu backdrop-blur-xl">
            <Button
              size="sm"
              className={PREVIEW_CTRL_BTN}
              onClick={() => scrub(0)}
              disabled={!mediaReady}
              title="Jump to start"
              aria-label="Jump to start"
            >
              ⏮
            </Button>
            <Button
              size="sm"
              className={PREVIEW_CTRL_BTN}
              onClick={togglePlay}
              disabled={!mediaReady || durationSec <= 0}
              aria-label={playing ? 'Pause' : 'Play'}
            >
              {playing ? '⏸' : '▶'}
            </Button>
            <Button
              size="sm"
              className={PREVIEW_CTRL_BTN}
              onClick={() => scrub(durationSec)}
              disabled={!mediaReady}
              title="Jump to end"
              aria-label="Jump to end"
            >
              ⏭
            </Button>
            <span className="flex-shrink-0 px-1 text-[12px] text-fg-dim tabular-nums">
              {formatTime(time)} / {formatTime(durationSec)}
            </span>
            <div className="mx-1 h-[18px] w-px bg-border" />
            <Button
              size="sm"
              className={PREVIEW_CTRL_BTN}
              onClick={() => setPreviewFullscreen(false)}
              title="Exit fullscreen (Esc)"
              aria-label="Exit fullscreen"
            >
              <FitIcon size={14} />
            </Button>
          </div>
        )}
      </div>
      {previewMode === 'project' && (
        <div className="absolute bottom-3 left-3 z-30 flex max-w-[calc(100%-13rem)] items-center gap-1 overflow-x-auto rounded-xl bg-panel/95 p-1 shadow-menu backdrop-blur-xl">
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={() => scrub(0)}
            disabled={!mediaReady}
            title="Jump to start"
            aria-label="Jump to start"
          >
            ⏮
          </Button>
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={togglePlay}
            disabled={!mediaReady || durationSec <= 0}
            aria-label={playing ? 'Pause' : 'Play'}
          >
            {playing ? '⏸' : '▶'}
          </Button>
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={() => scrub(durationSec)}
            disabled={!mediaReady}
            title="Jump to end"
            aria-label="Jump to end"
          >
            ⏭
          </Button>
          <span className="flex-shrink-0 px-1 text-[12px] text-fg-dim tabular-nums">
            {formatTime(time)} / {formatTime(durationSec)}
          </span>
        </div>
      )}
      {previewMode === 'project' && mediaReady && !poolError && (
        <div className="absolute right-3 bottom-3 z-30 flex items-center gap-1 rounded-xl bg-panel/95 p-1 shadow-menu backdrop-blur-xl">
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={() => zoomPreview(-1)}
            disabled={displayScale <= PREVIEW_MIN_ZOOM + 1e-3}
            title="Zoom out"
            aria-label="Zoom out"
          >
            <MinusIcon size={15} />
          </Button>
          <Button
            size="sm"
            className="min-w-[46px] rounded-[9px] px-2.5 py-[7px] text-center text-[12px] tabular-nums"
            onClick={resetPreviewZoom}
            title={previewZoom == null ? 'Fit to window' : 'Reset to fit'}
          >
            {Math.round(displayScale * 100)}%
          </Button>
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={() => zoomPreview(1)}
            disabled={displayScale >= PREVIEW_MAX_ZOOM - 1e-3}
            title="Zoom in"
            aria-label="Zoom in"
          >
            <PlusIcon size={15} />
          </Button>
          <Button
            size="sm"
            className={PREVIEW_CTRL_BTN}
            onClick={() => {
              resetPreviewZoom()
              setPreviewFullscreen(true)
            }}
            title="Fullscreen preview"
            aria-label="Fullscreen preview"
          >
            <FitIcon size={15} />
          </Button>
        </div>
      )}
    </main>
  )
}
