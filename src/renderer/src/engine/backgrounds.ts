export interface BackgroundPreset {
  id: string
  label: string
  /** Solid CSS color. */
  color: string
}

/**
 * Curated solid-color palette. A background id is either a preset id or a raw
 * hex color ("#1a2b3c") picked with the custom swatch.
 */
export const BACKGROUNDS: BackgroundPreset[] = [
  { id: 'ink', label: 'Ink', color: '#0d0d11' },
  { id: 'graphite', label: 'Graphite', color: '#1e1e24' },
  { id: 'slate', label: 'Slate', color: '#2e3340' },
  { id: 'stone', label: 'Stone', color: '#6b6f76' },
  { id: 'fog', label: 'Fog', color: '#c9ccd1' },
  { id: 'snow', label: 'Snow', color: '#f4f4f6' },
  { id: 'indigo', label: 'Indigo', color: '#4f46e5' },
  { id: 'violet', label: 'Violet', color: '#7c3aed' },
  { id: 'ocean', label: 'Ocean', color: '#2563eb' },
  { id: 'sky', label: 'Sky', color: '#38bdf8' },
  { id: 'teal', label: 'Teal', color: '#14b8a6' },
  { id: 'forest', label: 'Forest', color: '#15803d' },
  { id: 'lime', label: 'Lime', color: '#84cc16' },
  { id: 'amber', label: 'Amber', color: '#f59e0b' },
  { id: 'sunset', label: 'Sunset', color: '#f97316' },
  { id: 'peach', label: 'Peach', color: '#fda474' },
  { id: 'crimson', label: 'Crimson', color: '#dc2626' },
  { id: 'pink', label: 'Pink', color: '#ec4899' }
]

function isRawColor(id: string): boolean {
  return id.startsWith('#')
}

export function getBackground(id: string): BackgroundPreset {
  if (isRawColor(id)) return { id, label: 'Custom', color: id }
  return BACKGROUNDS.find((b) => b.id === id) ?? BACKGROUNDS[0]
}

export function fillBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  presetId: string
): void {
  ctx.fillStyle = getBackground(presetId).color
  ctx.fillRect(0, 0, width, height)
}

/** CSS color string for swatches in the UI. */
export function backgroundCss(presetId: string): string {
  return getBackground(presetId).color
}
