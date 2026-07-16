import { fillBackground } from './backgrounds'
import { drawCursor, drawRipple } from './cursor'
import { computeCardLayout, videoPointToCanvas } from './layout'
import type { SceneFrame, StyleSettings } from './types'

/**
 * The compositor is deliberately dumb: given a video frame source and a fully
 * evaluated SceneFrame + style, it draws
 *   background -> shadow -> rounded card clip -> video (camera transform)
 *   -> ripples -> cursor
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
  videoHeight: number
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
  const { cardX, cardY, cardW, cardH, radius, scale, dx, dy } = layout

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
  ctx.drawImage(video, dx, dy, videoWidth * scale, videoHeight * scale)

  const zoom = frame.camera.zoom
  const rippleRadius = 0.028 * cardW * (0.6 + 0.4 * zoom)
  for (const ripple of frame.ripples) {
    const [rx, ry] = videoPointToCanvas(layout, videoWidth, videoHeight, ripple.x, ripple.y)
    drawRipple(ctx, rx, ry, ripple.progress, rippleRadius)
  }

  if (frame.cursor.visible) {
    const [px, py] = videoPointToCanvas(layout, videoWidth, videoHeight, frame.cursor.x, frame.cursor.y)
    // Grows with zoom (but sublinearly) so it reads well when zoomed in.
    const cursorPx = style.cursorSize * 0.016 * cardW * (0.55 + 0.45 * zoom)
    drawCursor(ctx, px, py, cursorPx, frame.cursor.pressed)
  }
  ctx.restore()
}
