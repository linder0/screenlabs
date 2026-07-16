export interface BackgroundPreset {
  id: string
  label: string
  /** CSS-compatible color stops, rendered as a diagonal gradient. */
  stops: string[]
}

export const BACKGROUNDS: BackgroundPreset[] = [
  { id: 'indigo', label: 'Indigo', stops: ['#3b2f80', '#7048c9', '#c86dd7'] },
  { id: 'sunset', label: 'Sunset', stops: ['#ff512f', '#dd2476', '#5b247a'] },
  { id: 'ocean', label: 'Ocean', stops: ['#0f2027', '#2c5364', '#43cea2'] },
  { id: 'peach', label: 'Peach', stops: ['#ffd194', '#ff8a80', '#d76d77'] },
  { id: 'forest', label: 'Forest', stops: ['#134e5e', '#71b280', '#c9e4a5'] },
  { id: 'slate', label: 'Slate', stops: ['#1f1c2c', '#3a3d5c', '#928dab'] },
  { id: 'mono', label: 'Mono', stops: ['#16161a', '#232329', '#2e2e38'] }
]

export function getBackground(id: string): BackgroundPreset {
  return BACKGROUNDS.find((b) => b.id === id) ?? BACKGROUNDS[0]
}

export function fillBackground(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  presetId: string
): void {
  const preset = getBackground(presetId)
  const gradient = ctx.createLinearGradient(0, 0, width, height)
  preset.stops.forEach((stop, i) => {
    gradient.addColorStop(i / (preset.stops.length - 1), stop)
  })
  ctx.fillStyle = gradient
  ctx.fillRect(0, 0, width, height)
}

/** CSS gradient string for preset swatches in the UI. */
export function backgroundCss(presetId: string): string {
  const preset = getBackground(presetId)
  return `linear-gradient(135deg, ${preset.stops.join(', ')})`
}
