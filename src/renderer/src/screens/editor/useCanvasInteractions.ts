import type { RefObject, MutableRefObject } from 'react'
import type { ClipDoc, OverlayTransform, SourceCrop } from '@shared/types'
import { overlayRect } from '@/engine/compositor'
import { isFullSourceCrop, normalizeSourceCrop } from '@/engine/crop'
import { canvasPointToVideo, computeCardLayout } from '@/engine/layout'
import { DEFAULT_OVERLAY_TRANSFORM, type OverlayRuntime, type Sequence } from '@/engine/sequence'
import type { StyleSettings, ZoomRegion } from '@/engine/types'
import { containsPoint, cropRectFromLayout, cursorForEdges, edgeHits, toCanvasPoint } from '@/engine/hitTest'
import { gridCellPx, snapRect, type SnapGuide } from '@/engine/snap'
import { clamp } from './model'

export interface CanvasInteractionDeps {
  canvasRef: RefObject<HTMLCanvasElement | null>
  sequenceRef: RefObject<Sequence>
  timeRef: MutableRefObject<number>
  styleRef: RefObject<StyleSettings>
  screenCropModeRef: RefObject<boolean>
  screenCropDraftRef: MutableRefObject<SourceCrop | null>
  selectedZoomIdRef: RefObject<string | null>
  selectedClipIdRef: RefObject<string | null>
  cropModeClipIdRef: RefObject<string | null>
  dirtyRef: MutableRefObject<boolean>
  /** Live values (handlers re-created each render, so plain values are fine). */
  selectedZoomId: string | null
  style: StyleSettings
  setStyle: (s: StyleSettings) => void
  setSelectedClipId: (id: string | null) => void
  setCropModeClipId: (updater: string | null | ((current: string | null) => string | null)) => void
  setSelectedZoomId: (id: string | null) => void
  setPreviewCursor: (updater: string | ((current: string) => string)) => void
  patchClipAnywhere: (clipId: string, fn: (c: ClipDoc) => ClipDoc) => void
  updateZoom: (g: string, patch: Partial<ZoomRegion>) => void
  /** Enter inline text editing for a text overlay (double-click). */
  onEditTextClip?: (clipId: string) => void
  /** Whether the snapping grid is enabled (grid lines also become snap targets). */
  gridEnabledRef?: RefObject<boolean>
  /** Output sink for the active alignment guides during a drag (editor draws them). */
  snapGuidesRef?: MutableRefObject<SnapGuide[]>
}

export interface CanvasInteractions {
  beginOverlayDrag: (e: React.PointerEvent<HTMLCanvasElement>) => void
  toggleOverlayCrop: (e: React.MouseEvent<HTMLCanvasElement>) => void
  updateOverlayCursor: (e: React.PointerEvent<HTMLCanvasElement>) => void
  retargetFromCanvas: (e: React.MouseEvent<HTMLCanvasElement>) => void
}

/**
 * Direct-manipulation pointer handlers for the preview canvas: overlay
 * move/resize/crop, the main-screen crop editor, hover cursors, and click-to-
 * retarget for the selected zoom. All geometry maps canvas pixels back through
 * the current frame's card layout — the inverse of what the compositor draws.
 */
export function useCanvasInteractions(deps: CanvasInteractionDeps): CanvasInteractions {
  const {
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
    onEditTextClip,
    gridEnabledRef,
    snapGuidesRef
  } = deps

  // Canvas-pixel rect an overlay occupies, text-aware (text needs a 2D context
  // to measure). Shared by drag hit-testing and hover cursors so the box always
  // matches what the compositor paints.
  const rectForOverlay = (
    overlay: OverlayRuntime,
    canvas: HTMLCanvasElement
  ): { x: number; y: number; w: number; h: number } =>
    overlayRect(
      overlay.text
        ? { kind: 'text', text: overlay.text, ...overlay.transform }
        : {
            ...overlay.transform,
            sourceWidth: overlay.asset?.width ?? 1,
            sourceHeight: overlay.asset?.height ?? 1
          },
      canvas.width,
      canvas.height,
      canvas.getContext('2d') ?? undefined
    )

  // Main-screen crop editing always shows the full source and manipulates a
  // normalized selection rectangle, so previously cropped pixels remain easy
  // to restore without changing the output destructively.
  const beginScreenCropDrag = (e: React.PointerEvent<HTMLCanvasElement>): void => {
    const canvas = canvasRef.current
    const hit = sequenceRef.current.clipAt(timeRef.current)
    if (!canvas || !hit || e.button !== 0) return
    e.preventDefault()

    const bounds = canvas.getBoundingClientRect()
    const { x: px, y: py } = toCanvasPoint(canvas, bounds, e.clientX, e.clientY)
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
    const r = cropRectFromLayout(layout, crop)
    const handleRadius = 10 * (canvas.width / Math.max(1, bounds.width))
    const { left: nearLeft, right: nearRight, top: nearTop, bottom: nearBottom } = edgeHits(r, px, py, handleRadius)
    const inside = containsPoint(r, px, py)
    const moving = inside && !nearLeft && !nearRight && !nearTop && !nearBottom
    if (!moving && !nearLeft && !nearRight && !nearTop && !nearBottom) return

    const [startNx, startNy] = canvasPointToVideo(layout, hit.clip.asset.width, hit.clip.asset.height, px, py)
    const minWidth = Math.max(0.01, (24 * (canvas.width / Math.max(1, bounds.width))) / layout.cardW)
    const minHeight = Math.max(0.01, (24 * (canvas.height / Math.max(1, bounds.height))) / layout.cardH)
    let finalCrop = crop
    let changed = false
    const point = (ev: PointerEvent): [number, number] => {
      const { x, y } = toCanvasPoint(canvas, bounds, ev.clientX, ev.clientY)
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
    const { x: px, y: py } = toCanvasPoint(canvas, rect, e.clientX, e.clientY)
    const active = sequenceRef.current.overlaysAt(timeRef.current).map((hit) => hit.overlay)
    const handleRadius = 10 * (canvas.width / Math.max(1, rect.width))
    const rectFor = (overlay: OverlayRuntime): { x: number; y: number; w: number; h: number } =>
      rectForOverlay(overlay, canvas)
    const contains = (r: { x: number; y: number; w: number; h: number }, pad = 0): boolean =>
      containsPoint(r, px, py, pad)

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
    const isText = overlay.text != null
    const cropEditing = cropModeClipIdRef.current === clipId && overlay.asset?.kind === 'image'
    const { left: nearLeft, right: nearRight, top: nearTop, bottom: nearBottom } = edgeHits(r, px, py, handleRadius)
    const cornerX = nearLeft ? -1 : nearRight ? 1 : 0
    const cornerY = nearTop ? -1 : nearBottom ? 1 : 0
    const resizing = !cropEditing && (cornerX !== 0 || cornerY !== 0)
    const cropping = cropEditing && (nearLeft || nearRight || nearTop || nearBottom)
    if (!contains(r) && !resizing && !cropping) return

    const startTransform = overlay.transform
    const startCrop = startTransform.crop ?? { x: 0, y: 0, width: 1, height: 1 }
    // Text resize scales the font about the element center.
    const startFontRel = overlay.text?.fontSizeRel ?? 0.06
    const centerX = r.x + r.w / 2
    const centerY = r.y + r.h / 2
    const halfW = Math.max(1, r.w / 2)
    const halfH = Math.max(1, r.h / 2)
    const point = (ev: PointerEvent): { x: number; y: number } => {
      const { x, y } = toCanvasPoint(canvas, rect, ev.clientX, ev.clientY)
      return { x, y }
    }
    const onMove = (ev: PointerEvent): void => {
      const p = point(ev)
      if (isText && resizing) {
        const dxp = Math.abs(p.x - centerX)
        const dyp = Math.abs(p.y - centerY)
        const factor =
          cornerX !== 0 && cornerY !== 0
            ? Math.max(dxp / halfW, dyp / halfH)
            : cornerX !== 0
              ? dxp / halfW
              : dyp / halfH
        const nextFontRel = clamp(startFontRel * factor, 0.01, 2)
        patchClipAnywhere(clipId, (c) =>
          c.text ? { ...c, text: { ...c.text, fontSizeRel: nextFontRel } } : c
        )
      } else if (cropping) {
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
        // Proposed rect at the dragged position (size unchanged during a move).
        const propCx = clamp(startTransform.cx + dx, 0, 1) * canvas.width
        const propCy = clamp(startTransform.cy + dy, 0, 1) * canvas.height
        const moveRect = { x: propCx - r.w / 2, y: propCy - r.h / 2, w: r.w, h: r.h }
        const peers = active
          .filter((o) => o.doc.id !== clipId)
          .map((o) => rectForOverlay(o, canvas))
        const snapped = snapRect(moveRect, peers, canvas.width, canvas.height, {
          grid: gridEnabledRef?.current ?? false,
          gridPx: gridCellPx(canvas.width),
          threshold: 8 * (canvas.width / Math.max(1, rect.width))
        })
        if (snapGuidesRef) snapGuidesRef.current = snapped.guides
        patchClipAnywhere(clipId, (c) => ({
          ...c,
          transform: {
            ...(c.transform ?? DEFAULT_OVERLAY_TRANSFORM),
            cx: clamp((snapped.x + r.w / 2) / canvas.width, 0, 1),
            cy: clamp((snapped.y + r.h / 2) / canvas.height, 0, 1)
          }
        }))
      }
      dirtyRef.current = true
    }
    const onUp = (): void => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      if (snapGuidesRef) snapGuidesRef.current = []
      dirtyRef.current = true
    }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
  }

  const toggleOverlayCrop = (e: React.MouseEvent<HTMLCanvasElement>): void => {
    if (selectedZoomId || screenCropModeRef.current) return
    const canvas = canvasRef.current
    if (!canvas) return
    const rect = canvas.getBoundingClientRect()
    const { x: px, y: py } = toCanvasPoint(canvas, rect, e.clientX, e.clientY)
    const hit = [...sequenceRef.current.overlaysAt(timeRef.current)]
      .reverse()
      .find(({ overlay }) => containsPoint(rectForOverlay(overlay, canvas), px, py))
    if (!hit) return
    // Text: double-click edits the copy. Images: double-click toggles crop.
    if (hit.overlay.text != null) {
      e.preventDefault()
      setSelectedClipId(hit.overlay.doc.id)
      setSelectedZoomId(null)
      onEditTextClip?.(hit.overlay.doc.id)
      return
    }
    if (hit.overlay.asset?.kind !== 'image') return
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
      const { x: px, y: py } = toCanvasPoint(canvas, bounds, e.clientX, e.clientY)
      const crop = normalizeSourceCrop(screenCropDraftRef.current ?? styleRef.current.crop)
      const layout = computeCardLayout({
        style: { ...styleRef.current, crop: undefined },
        camera: { cx: 0.5, cy: 0.5, zoom: 1 },
        canvasWidth: canvas.width,
        canvasHeight: canvas.height,
        videoWidth: hit.clip.asset.width,
        videoHeight: hit.clip.asset.height
      })
      const r = cropRectFromLayout(layout, crop)
      const radius = 10 * (canvas.width / Math.max(1, bounds.width))
      const next = cursorForEdges(edgeHits(r, px, py, radius), containsPoint(r, px, py))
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
    const { x: px, y: py } = toCanvasPoint(canvas, bounds, e.clientX, e.clientY)
    const active = sequenceRef.current.overlaysAt(timeRef.current).map((hit) => hit.overlay)
    const selected = active.find((overlay) => overlay.doc.id === selectedClipIdRef.current)
    let next = 'default'
    if (selected) {
      const r = rectForOverlay(selected, canvas)
      const radius = 10 * (canvas.width / Math.max(1, bounds.width))
      next = cursorForEdges(edgeHits(r, px, py, radius), containsPoint(r, px, py))
    }
    if (next === 'default') {
      const overUnselected = [...active].reverse().some((overlay) =>
        containsPoint(rectForOverlay(overlay, canvas), px, py)
      )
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
    const { x: bx, y: by } = toCanvasPoint(canvas, rect, e.clientX, e.clientY)
    const cam = sequenceRef.current.evaluate(timeRef.current).camera
    const layout = computeCardLayout({
      style,
      camera: cam,
      canvasWidth: canvas.width,
      canvasHeight: canvas.height,
      videoWidth: hit.clip.asset.width,
      videoHeight: hit.clip.asset.height
    })
    const [sourceX, sourceY] = canvasPointToVideo(layout, hit.clip.asset.width, hit.clip.asset.height, bx, by)
    const nx = clamp(sourceX, layout.crop.x, layout.crop.x + layout.crop.width)
    const ny = clamp(sourceY, layout.crop.y, layout.crop.y + layout.crop.height)
    updateZoom(selectedZoomId, { cx: nx, cy: ny })
    dirtyRef.current = true
  }

  return { beginOverlayDrag, toggleOverlayCrop, updateOverlayCursor, retargetFromCanvas }
}
