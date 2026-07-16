import type { CameraState, StyleSettings } from './types'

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
  // Card: video-aspect rect fit inside the padded canvas area.
  const pad = style.padding * Math.min(canvasWidth, canvasHeight)
  const availW = canvasWidth - pad * 2
  const availH = canvasHeight - pad * 2
  const videoAspect = videoWidth / videoHeight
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

  // Camera transform: map the camera's focal point to the card center.
  const scale = (cardW / videoWidth) * camera.zoom
  const dx = cardX + cardW / 2 - camera.cx * videoWidth * scale
  const dy = cardY + cardH / 2 - camera.cy * videoHeight * scale

  return { cardX, cardY, cardW, cardH, radius, scale, dx, dy }
}

/** Maps a normalized point within the source video to canvas pixels. */
export function videoPointToCanvas(
  layout: CardLayout,
  videoWidth: number,
  videoHeight: number,
  nx: number,
  ny: number
): [number, number] {
  return [layout.dx + nx * videoWidth * layout.scale, layout.dy + ny * videoHeight * layout.scale]
}
