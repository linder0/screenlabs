import type { CameraState, StyleSettings } from './types'
import type { SourceCrop } from '@shared/types'
import { normalizeSourceCrop } from './crop'

/**
 * Pure geometry for placing the video "card" and applying the camera transform
 * within an output canvas. Extracted from the compositor so it can be reasoned
 * about and unit-tested without a canvas context.
 */
export interface CardLayout {
  /** Card rect in canvas pixels. */
  cardX: number
  cardY: number
  cardW: number
  cardH: number
  /** Corner radius in canvas pixels (clamped to the card). */
  radius: number
  /** Video draw transform: source px -> canvas px. */
  scale: number
  /** Normalized source rectangle drawn into the card. */
  crop: SourceCrop
  /** Canvas position of the crop's top-left source pixel. */
  dx: number
  dy: number
}

export interface LayoutInput {
  style: StyleSettings
  camera: CameraState
  canvasWidth: number
  canvasHeight: number
  videoWidth: number
  videoHeight: number
}

export function computeCardLayout({
  style,
  camera,
  canvasWidth,
  canvasHeight,
  videoWidth,
  videoHeight
}: LayoutInput): CardLayout {
  const crop = normalizeSourceCrop(style.crop)

  // Card: cropped-video-aspect rect fit inside the padded canvas area.
  const pad = style.padding * Math.min(canvasWidth, canvasHeight)
  const availW = canvasWidth - pad * 2
  const availH = canvasHeight - pad * 2
  const croppedWidth = Math.max(1, videoWidth * crop.width)
  const croppedHeight = Math.max(1, videoHeight * crop.height)
  const videoAspect = croppedWidth / croppedHeight
  let cardW = availW
  let cardH = cardW / videoAspect
  if (cardH > availH) {
    cardH = availH
    cardW = cardH * videoAspect
  }
  const cardX = (canvasWidth - cardW) / 2
  const cardY = (canvasHeight - cardH) / 2

  const refScale = canvasHeight / 1080
  const radius = Math.min(style.cornerRadius * refScale * 2, cardW / 2, cardH / 2)

  // Camera coordinates remain relative to the full source. Clamp the focal
  // point into the cropped window so zooming can never reveal empty pixels.
  const zoom = Math.max(1, camera.zoom)
  const halfViewW = crop.width / (2 * zoom)
  const halfViewH = crop.height / (2 * zoom)
  const cx = Math.min(crop.x + crop.width - halfViewW, Math.max(crop.x + halfViewW, camera.cx))
  const cy = Math.min(crop.y + crop.height - halfViewH, Math.max(crop.y + halfViewH, camera.cy))
  const scale = (cardW / croppedWidth) * zoom
  const dx = cardX + cardW / 2 - (cx - crop.x) * videoWidth * scale
  const dy = cardY + cardH / 2 - (cy - crop.y) * videoHeight * scale

  return { cardX, cardY, cardW, cardH, radius, scale, crop, dx, dy }
}

/** Maps a normalized point within the source video to canvas pixels. */
export function videoPointToCanvas(
  layout: CardLayout,
  videoWidth: number,
  videoHeight: number,
  nx: number,
  ny: number
): [number, number] {
  return [
    layout.dx + (nx - layout.crop.x) * videoWidth * layout.scale,
    layout.dy + (ny - layout.crop.y) * videoHeight * layout.scale
  ]
}

/** Inverse of videoPointToCanvas, returning full-source normalized coordinates. */
export function canvasPointToVideo(
  layout: CardLayout,
  videoWidth: number,
  videoHeight: number,
  x: number,
  y: number
): [number, number] {
  return [
    layout.crop.x + (x - layout.dx) / (videoWidth * layout.scale),
    layout.crop.y + (y - layout.dy) / (videoHeight * layout.scale)
  ]
}
