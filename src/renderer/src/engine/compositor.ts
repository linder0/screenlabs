import { fillBackground } from './backgrounds'
import { drawCursor, drawRipple } from './cursor'
import { normalizeSourceCrop } from './crop'
import { computeCardLayout, videoPointToCanvas, type CardLayout } from './layout'
import type { SceneFrame, StyleSettings } from './types'
import type { OverlayBlendMode, OverlayCrop, SourceCrop, TextContent } from '@shared/types'

/** A webcam frame source to composite as a floating bubble. */
export interface WebcamOverlay {
  source: CanvasImageSource
  sourceWidth: number
  sourceHeight: number
}

/** An overlay-track element to composite above the scene: either a media
 * picture-in-picture (`source`) or a text element (`text`). */
export interface OverlayDraw {
  /** 'media' (default) draws `source`; 'text' draws `text`. */
  kind?: 'media' | 'text'
  /** Media source (omit for text). */
  source?: CanvasImageSource
  sourceWidth?: number
  sourceHeight?: number
  /** Text content (omit for media). */
  text?: TextContent
  /** Normalized center within the canvas. */
  cx: number
  cy: number
  /** Height as a fraction of canvas height (media only). */
  scale: number
  /** Horizontal stretch multiplier; 1 preserves source aspect (media only). */
  widthScale?: number
  /** Non-destructive source crop, normalized to the source dimensions. */
  crop?: OverlayCrop
  /** Layer opacity 0..1 (default 1). */
  opacity?: number
  /** How the layer composites over the scene (default 'normal'). */
  blendMode?: OverlayBlendMode
  /** Draw a selection outline (editor only). */
  selected?: boolean
  /** Draw edge handles for crop editing instead of corner resize handles. */
  cropEditing?: boolean
  /** Theme-aware editor selection colors. */
  selectionColor?: string
  selectionHandleOutline?: string
}

/** Map a persisted blend mode onto the canvas compositing operation. */
const BLEND_TO_CANVAS_OP: Record<OverlayBlendMode, GlobalCompositeOperation> = {
  normal: 'source-over',
  add: 'lighter',
  multiply: 'multiply',
  screen: 'screen',
  overlay: 'overlay',
  darken: 'darken',
  lighten: 'lighten',
  'color-dodge': 'color-dodge',
  difference: 'difference',
  exclusion: 'exclusion'
}

export function normalizedOverlayCrop(crop?: OverlayCrop): OverlayCrop {
  return normalizeSourceCrop(crop)
}

/** Default text styling for new text elements. */
export const DEFAULT_TEXT_FONT = "-apple-system, 'SF Pro Display', 'Helvetica Neue', system-ui, sans-serif"

/** Resolve the CSS font shorthand for a text overlay at a given pixel size. */
function textFont(text: TextContent, fontPx: number): string {
  const weight = text.bold ? '700' : '400'
  const style = text.italic ? 'italic ' : ''
  return `${style}${weight} ${fontPx}px ${text.fontFamily || DEFAULT_TEXT_FONT}`
}

export interface TextLayout {
  x: number
  y: number
  w: number
  h: number
  fontPx: number
  padding: number
  lineHeight: number
  lines: string[]
}

/**
 * Measure a text overlay's box in canvas pixels. Shared by drawing and
 * hit-testing so the selection box always matches what's painted. `fontSizeRel`
 * is a fraction of canvas height, so text scales with the output resolution.
 */
export function measureTextOverlay(
  ctx: CanvasRenderingContext2D,
  o: Pick<OverlayDraw, 'text' | 'cx' | 'cy'>,
  canvasWidth: number,
  canvasHeight: number
): TextLayout {
  const text = o.text!
  const fontPx = Math.max(6, (text.fontSizeRel || 0.06) * canvasHeight)
  const padding = text.paddingRel != null ? text.paddingRel * canvasHeight : 0.28 * fontPx
  const lineHeight = fontPx * 1.25
  const lines = (text.text.length > 0 ? text.text : ' ').split('\n')
  ctx.save()
  ctx.font = textFont(text, fontPx)
  let maxW = 0
  for (const line of lines) maxW = Math.max(maxW, ctx.measureText(line || ' ').width)
  ctx.restore()
  const w = maxW + padding * 2
  const h = lines.length * lineHeight + padding * 2
  return { x: o.cx * canvasWidth - w / 2, y: o.cy * canvasHeight - h / 2, w, h, fontPx, padding, lineHeight, lines }
}

/**
 * The compositor is deliberately dumb: given a video frame source and a fully
 * evaluated SceneFrame + style, it draws
 *   background -> shadow -> rounded card clip -> video (camera transform)
 *   -> ripples -> cursor -> webcam bubble
 * All geometry lives in the pure `computeCardLayout`.
 */
export function drawScene(
  ctx: CanvasRenderingContext2D,
  video: CanvasImageSource,
  frame: SceneFrame,
  style: StyleSettings,
  canvasWidth: number,
  canvasHeight: number,
  videoWidth: number,
  videoHeight: number,
  webcam?: WebcamOverlay | null,
  overlays?: OverlayDraw[]
): void {
  // High-quality resampling: without this the canvas downscales the Retina
  // recording into the card with a cheap box filter, which reads as "soft".
  ctx.imageSmoothingEnabled = true
  ctx.imageSmoothingQuality = 'high'

  fillBackground(ctx, canvasWidth, canvasHeight, style.background)

  const layout = computeCardLayout({
    style,
    camera: frame.camera,
    canvasWidth,
    canvasHeight,
    videoWidth,
    videoHeight
  })
  const { cardX, cardY, cardW, cardH, radius, scale, crop, dx, dy } = layout

  const cardPath = new Path2D()
  cardPath.roundRect(cardX, cardY, cardW, cardH, radius)

  const refScale = canvasHeight / 1080

  // Shadow, cast by an opaque stand-in the video will cover.
  if (style.shadow > 0.01) {
    ctx.save()
    ctx.shadowColor = `rgba(0, 0, 0, ${0.55 * style.shadow})`
    ctx.shadowBlur = 70 * refScale * style.shadow
    ctx.shadowOffsetY = 28 * refScale * style.shadow
    ctx.fillStyle = '#000'
    ctx.fill(cardPath)
    ctx.restore()
  }

  ctx.save()
  ctx.clip(cardPath)
  ctx.drawImage(
    video,
    crop.x * videoWidth,
    crop.y * videoHeight,
    crop.width * videoWidth,
    crop.height * videoHeight,
    dx,
    dy,
    crop.width * videoWidth * scale,
    crop.height * videoHeight * scale
  )

  const zoom = frame.camera.zoom
  const rippleRadius = 0.028 * cardW * (0.6 + 0.4 * zoom)
  for (const ripple of frame.ripples) {
    if (!sourcePointInCrop(crop, ripple.x, ripple.y)) continue
    const [rx, ry] = videoPointToCanvas(layout, videoWidth, videoHeight, ripple.x, ripple.y)
    drawRipple(ctx, rx, ry, ripple.progress, rippleRadius)
  }

  if (frame.cursor.visible && style.showCursor && sourcePointInCrop(crop, frame.cursor.x, frame.cursor.y)) {
    const [px, py] = videoPointToCanvas(layout, videoWidth, videoHeight, frame.cursor.x, frame.cursor.y)
    // Grows with zoom (but sublinearly) so it reads well when zoomed in.
    const cursorPx = style.cursorSize * 0.016 * cardW * (0.55 + 0.45 * zoom)
    drawCursor(ctx, px, py, cursorPx, frame.cursor.pressed)
  }
  ctx.restore()

  if (overlays && overlays.length > 0) {
    drawOverlays(ctx, overlays, canvasWidth, canvasHeight)
  }

  if (webcam && style.webcamEnabled) {
    drawWebcamBubble(ctx, webcam, style, canvasWidth, canvasHeight)
  }

  if (style.showKeystrokes && frame.keystrokes && frame.keystrokes.alpha > 0.01) {
    drawKeystrokePill(ctx, frame.keystrokes.label, frame.keystrokes.alpha, canvasWidth, canvasHeight)
  }
}

/** Bottom-center keystroke pill ("⌘⇧K" / recent typing), Screen Studio style. */
function drawKeystrokePill(
  ctx: CanvasRenderingContext2D,
  label: string,
  alpha: number,
  canvasWidth: number,
  canvasHeight: number
): void {
  const refScale = canvasHeight / 1080
  const fontPx = 34 * refScale
  ctx.save()
  ctx.globalAlpha = alpha
  ctx.font = `600 ${fontPx}px -apple-system, 'SF Pro Display', 'Helvetica Neue', system-ui, sans-serif`
  ctx.textAlign = 'center'
  ctx.textBaseline = 'middle'

  const textW = ctx.measureText(label).width
  const padX = 26 * refScale
  const pillH = 62 * refScale
  const pillW = Math.max(pillH, textW + padX * 2)
  const cx = canvasWidth / 2
  const cy = canvasHeight - 36 * refScale - pillH / 2

  const pill = new Path2D()
  pill.roundRect(cx - pillW / 2, cy - pillH / 2, pillW, pillH, pillH / 2)
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 24 * refScale
  ctx.shadowOffsetY = 8 * refScale
  ctx.fillStyle = 'rgba(18, 18, 23, 0.78)'
  ctx.fill(pill)
  ctx.shadowColor = 'transparent'
  ctx.strokeStyle = 'rgba(255,255,255,0.14)'
  ctx.lineWidth = Math.max(1, 1.5 * refScale)
  ctx.stroke(pill)

  ctx.fillStyle = 'rgba(255,255,255,0.96)'
  ctx.fillText(label, cx, cy + fontPx * 0.04)
  ctx.restore()
}

function sourcePointInCrop(crop: SourceCrop, x: number, y: number): boolean {
  return x >= crop.x && x <= crop.x + crop.width && y >= crop.y && y <= crop.y + crop.height
}

/** Editor-only dimmer, border, and handles for the main source crop. */
export function drawSourceCropEditor(
  ctx: CanvasRenderingContext2D,
  layout: CardLayout,
  crop: SourceCrop,
  canvasWidth: number,
  canvasHeight: number,
  selectionColor = '#f2f2ec',
  handleOutline = '#0a0a09'
): void {
  const normalized = normalizeSourceCrop(crop)
  const x = layout.cardX + normalized.x * layout.cardW
  const y = layout.cardY + normalized.y * layout.cardH
  const w = normalized.width * layout.cardW
  const h = normalized.height * layout.cardH
  const refScale = canvasHeight / 1080

  ctx.save()
  ctx.beginPath()
  ctx.rect(0, 0, canvasWidth, canvasHeight)
  ctx.rect(x, y, w, h)
  ctx.fillStyle = 'rgba(0, 0, 0, 0.58)'
  ctx.fill('evenodd')

  ctx.strokeStyle = selectionColor
  ctx.lineWidth = Math.max(1.5, 2 * refScale)
  ctx.strokeRect(x, y, w, h)

  const handleSize = Math.max(8, 10 * refScale)
  const points = [
    [x, y],
    [x + w / 2, y],
    [x + w, y],
    [x + w, y + h / 2],
    [x + w, y + h],
    [x + w / 2, y + h],
    [x, y + h],
    [x, y + h / 2]
  ]
  ctx.fillStyle = selectionColor
  ctx.strokeStyle = handleOutline
  ctx.lineWidth = Math.max(1, refScale)
  for (const [hx, hy] of points) {
    ctx.beginPath()
    ctx.rect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** Draw a text overlay: optional rounded background box then the glyphs. */
function drawTextOverlay(
  ctx: CanvasRenderingContext2D,
  o: OverlayDraw,
  canvasWidth: number,
  canvasHeight: number
): void {
  const text = o.text!
  const box = measureTextOverlay(ctx, o, canvasWidth, canvasHeight)
  const refScale = canvasHeight / 1080

  ctx.save()
  if (text.background) {
    const radius = Math.min(12 * refScale, box.w / 2, box.h / 2)
    const bg = new Path2D()
    bg.roundRect(box.x, box.y, box.w, box.h, radius)
    ctx.fillStyle = text.background
    ctx.fill(bg)
  }
  ctx.font = textFont(text, box.fontPx)
  ctx.textBaseline = 'middle'
  const align = text.align ?? 'center'
  ctx.textAlign = align
  ctx.fillStyle = text.color || '#ffffff'
  const innerLeft = box.x + box.padding
  const innerRight = box.x + box.w - box.padding
  const textX = align === 'left' ? innerLeft : align === 'right' ? innerRight : box.x + box.w / 2
  for (let i = 0; i < box.lines.length; i++) {
    const ly = box.y + box.padding + box.lineHeight * (i + 0.5)
    ctx.fillText(box.lines[i], textX, ly)
  }
  ctx.restore()
}

/** Painted rectangle of an overlay, in canvas pixels. */
interface OverlayBox {
  x: number
  y: number
  w: number
  h: number
}

/**
 * Per-medium overlay renderer: how to measure the painted box and how to paint
 * it. Registered by kind so `drawOverlays`/`overlayRect` stay generic — adding
 * a medium (shader, live feed, generator...) is one new entry here plus the
 * `overlayDraw` mapping in overlaySources.ts.
 */
interface OverlayRenderer {
  /** Painted box; null when the draw payload can't render (e.g. no media). */
  measure(ctx: CanvasRenderingContext2D, o: OverlayDraw, w: number, h: number): OverlayBox | null
  /** Paint the overlay and return the painted box (null = skipped). */
  draw(ctx: CanvasRenderingContext2D, o: OverlayDraw, w: number, h: number): OverlayBox | null
}

function mediaOverlayBox(o: OverlayDraw, canvasWidth: number, canvasHeight: number): OverlayBox | null {
  if (!o.sourceWidth || !o.sourceHeight || o.sourceWidth <= 0 || o.sourceHeight <= 0) return null
  const crop = normalizedOverlayCrop(o.crop)
  const h = Math.max(16, o.scale * canvasHeight)
  const w = h * ((o.sourceWidth * crop.width) / Math.max(1e-6, o.sourceHeight * crop.height)) * (o.widthScale ?? 1)
  return { x: o.cx * canvasWidth - w / 2, y: o.cy * canvasHeight - h / 2, w, h }
}

const mediaRenderer: OverlayRenderer = {
  measure: (_ctx, o, w, h) => mediaOverlayBox(o, w, h),
  draw(ctx, o, canvasWidth, canvasHeight) {
    const box = mediaOverlayBox(o, canvasWidth, canvasHeight)
    if (!box || !o.source) return null
    const refScale = canvasHeight / 1080
    const crop = normalizedOverlayCrop(o.crop)
    const radius = Math.min(10 * refScale, box.w / 2, box.h / 2)
    const path = new Path2D()
    path.roundRect(box.x, box.y, box.w, box.h, radius)

    ctx.save()
    ctx.shadowColor = 'rgba(0,0,0,0.4)'
    ctx.shadowBlur = 24 * refScale
    ctx.shadowOffsetY = 10 * refScale
    ctx.fillStyle = '#000'
    ctx.fill(path)
    ctx.restore()

    ctx.save()
    ctx.clip(path)
    ctx.drawImage(
      o.source,
      crop.x * o.sourceWidth!,
      crop.y * o.sourceHeight!,
      crop.width * o.sourceWidth!,
      crop.height * o.sourceHeight!,
      box.x,
      box.y,
      box.w,
      box.h
    )
    ctx.restore()
    return box
  }
}

const textRenderer: OverlayRenderer = {
  measure: (ctx, o, w, h) => (o.text ? measureTextOverlay(ctx, o, w, h) : null),
  draw(ctx, o, w, h) {
    if (!o.text) return null
    drawTextOverlay(ctx, o, w, h)
    return measureTextOverlay(ctx, o, w, h)
  }
}

const OVERLAY_RENDERERS: Record<'media' | 'text', OverlayRenderer> = {
  media: mediaRenderer,
  text: textRenderer
}

const overlayKind = (o: Pick<OverlayDraw, 'kind' | 'text'>): 'media' | 'text' =>
  o.kind ?? (o.text ? 'text' : 'media')

/** Composite overlay-track elements via the per-medium renderer registry,
 * applying layer opacity/blend generically so every medium supports them. */
export function drawOverlays(
  ctx: CanvasRenderingContext2D,
  overlays: OverlayDraw[],
  canvasWidth: number,
  canvasHeight: number
): void {
  const refScale = canvasHeight / 1080
  for (const o of overlays) {
    const renderer = OVERLAY_RENDERERS[overlayKind(o)]

    ctx.save()
    ctx.globalAlpha = clamp01(o.opacity ?? 1)
    ctx.globalCompositeOperation = BLEND_TO_CANVAS_OP[o.blendMode ?? 'normal']
    const rect = renderer.draw(ctx, o, canvasWidth, canvasHeight)
    ctx.restore()

    // Selection chrome draws at full opacity in normal blend, above the layer.
    if (rect && o.selected) {
      drawSelectionHandles(ctx, rect, refScale, o.selectionColor, o.selectionHandleOutline)
    }
  }
}

const clamp01 = (v: number): number => Math.min(1, Math.max(0, v))

/** Selection outline plus 8 resize handles around a rect (editor only). */
function drawSelectionHandles(
  ctx: CanvasRenderingContext2D,
  rect: { x: number; y: number; w: number; h: number },
  refScale: number,
  selectionColor = '#f2f2ec',
  handleOutline = '#0a0a09'
): void {
  const { x, y, w, h } = rect
  ctx.save()
  ctx.strokeStyle = selectionColor
  ctx.lineWidth = Math.max(1.5, 2 * refScale)
  ctx.strokeRect(x, y, w, h)
  const handleSize = Math.max(8, 10 * refScale)
  const points = [
    [x, y],
    [x + w / 2, y],
    [x + w, y],
    [x + w, y + h / 2],
    [x + w, y + h],
    [x + w / 2, y + h],
    [x, y + h],
    [x, y + h / 2]
  ]
  ctx.fillStyle = selectionColor
  ctx.strokeStyle = handleOutline
  ctx.lineWidth = Math.max(1, refScale)
  for (const [hx, hy] of points) {
    ctx.beginPath()
    ctx.rect(hx - handleSize / 2, hy - handleSize / 2, handleSize, handleSize)
    ctx.fill()
    ctx.stroke()
  }
  ctx.restore()
}

/** Canvas-pixel rect an overlay draws into (for preview hit-testing). A `ctx`
 * is required to measure text overlays; media overlays ignore it. */
export function overlayRect(
  o: Pick<OverlayDraw, 'kind' | 'text' | 'sourceWidth' | 'sourceHeight' | 'cx' | 'cy' | 'scale' | 'widthScale' | 'crop'>,
  canvasWidth: number,
  canvasHeight: number,
  ctx?: CanvasRenderingContext2D
): { x: number; y: number; w: number; h: number } {
  const draw = o as OverlayDraw
  if (ctx) {
    const box = OVERLAY_RENDERERS[overlayKind(draw)].measure(ctx, draw, canvasWidth, canvasHeight)
    if (box) return box
  }
  // Fallback (no ctx, or unmeasurable): media geometry with defaulted dims so
  // hit-testing still returns a stable box instead of throwing.
  const crop = normalizedOverlayCrop(o.crop)
  const h = Math.max(16, o.scale * canvasHeight)
  const w =
    h * (((o.sourceWidth ?? 1) * crop.width) / Math.max(1, (o.sourceHeight ?? 1) * crop.height)) * (o.widthScale ?? 1)
  return { x: o.cx * canvasWidth - w / 2, y: o.cy * canvasHeight - h / 2, w, h }
}

/** Circular webcam bubble pinned to a corner, cover-fit and shadowed. */
function drawWebcamBubble(
  ctx: CanvasRenderingContext2D,
  webcam: WebcamOverlay,
  style: StyleSettings,
  canvasWidth: number,
  canvasHeight: number
): void {
  const minDim = Math.min(canvasWidth, canvasHeight)
  const diameter = Math.max(24, style.webcamSize * minDim)
  const margin = 0.03 * minDim
  const left = style.webcamPosition === 'bl' || style.webcamPosition === 'tl'
  const top = style.webcamPosition === 'tl' || style.webcamPosition === 'tr'
  const cx = left ? margin + diameter / 2 : canvasWidth - margin - diameter / 2
  const cy = top ? margin + diameter / 2 : canvasHeight - margin - diameter / 2

  const { source, sourceWidth, sourceHeight } = webcam
  if (sourceWidth <= 0 || sourceHeight <= 0) return

  ctx.save()
  // Shadow under an opaque stand-in the video will cover.
  ctx.shadowColor = 'rgba(0,0,0,0.45)'
  ctx.shadowBlur = diameter * 0.18
  ctx.shadowOffsetY = diameter * 0.06
  ctx.fillStyle = '#000'
  ctx.beginPath()
  ctx.arc(cx, cy, diameter / 2, 0, Math.PI * 2)
  ctx.fill()
  ctx.restore()

  ctx.save()
  ctx.beginPath()
  ctx.arc(cx, cy, diameter / 2, 0, Math.PI * 2)
  ctx.clip()
  // Cover-fit: scale the smaller source dimension up to the bubble diameter.
  const scale = diameter / Math.min(sourceWidth, sourceHeight)
  const dw = sourceWidth * scale
  const dh = sourceHeight * scale
  ctx.drawImage(source, cx - dw / 2, cy - dh / 2, dw, dh)
  ctx.restore()
}
