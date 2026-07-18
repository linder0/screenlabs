import type { SourceCrop } from '@shared/types'

export const FULL_SOURCE_CROP: SourceCrop = { x: 0, y: 0, width: 1, height: 1 }

const finiteOr = (value: number, fallback: number): number => (Number.isFinite(value) ? value : fallback)

/** Clamp a persisted or in-progress crop to a usable rectangle within the source. */
export function normalizeSourceCrop(crop?: SourceCrop): SourceCrop {
  if (!crop) return FULL_SOURCE_CROP
  const x = Math.min(0.99, Math.max(0, finiteOr(crop.x, 0)))
  const y = Math.min(0.99, Math.max(0, finiteOr(crop.y, 0)))
  return {
    x,
    y,
    width: Math.min(1 - x, Math.max(0.01, finiteOr(crop.width, 1 - x))),
    height: Math.min(1 - y, Math.max(0.01, finiteOr(crop.height, 1 - y)))
  }
}

export function isFullSourceCrop(crop?: SourceCrop): boolean {
  const normalized = normalizeSourceCrop(crop)
  return (
    normalized.x <= 1e-6 &&
    normalized.y <= 1e-6 &&
    normalized.width >= 1 - 1e-6 &&
    normalized.height >= 1 - 1e-6
  )
}
