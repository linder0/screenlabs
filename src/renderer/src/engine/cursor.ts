import type { RawEvent } from '@shared/types'
import type { Ripple } from './types'

/**
 * Cursor reconstruction: the recording contains no cursor pixels. We rebuild
 * the pointer from the event log — resampled, smoothed, and redrawn as crisp
 * vector art at any scale.
 */

const SAMPLE_HZ = 120
const RIPPLE_DURATION = 0.55

export interface CursorTrack {
  position(t: number): { x: number; y: number }
  pressed(t: number): boolean
  ripples(t: number): Ripple[]
  hasData: boolean
}

export function buildCursorTrack(events: RawEvent[], durationSec: number): CursorTrack {
  const points: { t: number; x: number; y: number }[] = []
  const downs: { t: number; x: number; y: number }[] = []
  const pressSpans: { start: number; end: number }[] = []
  let openPress: number | null = null

  for (const e of events) {
    if (e.type === 'move' || e.type === 'down' || e.type === 'up') {
      points.push({ t: e.t, x: e.x, y: e.y })
    }
    if (e.type === 'down' && e.button === 'left') {
      downs.push({ t: e.t, x: e.x, y: e.y })
      openPress = e.t
    }
    if (e.type === 'up' && e.button === 'left' && openPress !== null) {
      pressSpans.push({ start: openPress, end: e.t })
      openPress = null
    }
  }
  if (openPress !== null) pressSpans.push({ start: openPress, end: durationSec })

  if (points.length === 0) {
    return {
      position: () => ({ x: 0.5, y: 0.5 }),
      pressed: () => false,
      ripples: () => [],
      hasData: false
    }
  }

  // Resample the raw path at a fixed rate...
  const n = Math.max(2, Math.ceil(durationSec * SAMPLE_HZ) + 1)
  const xs = new Float64Array(n)
  const ys = new Float64Array(n)
  let pi = 0
  for (let i = 0; i < n; i++) {
    const t = i / SAMPLE_HZ
    while (pi < points.length - 1 && points[pi + 1].t <= t) pi++
    const a = points[pi]
    const b = points[Math.min(pi + 1, points.length - 1)]
    const u = b.t > a.t ? Math.min(Math.max((t - a.t) / (b.t - a.t), 0), 1) : 0
    xs[i] = a.x + (b.x - a.x) * u
    ys[i] = a.y + (b.y - a.y) * u
  }

  // ...then smooth with a forward+backward exponential filter (zero phase lag,
  // so the synthetic cursor never trails behind clicks).
  const alpha = 0.18
  for (const arr of [xs, ys]) {
    for (let i = 1; i < n; i++) arr[i] = arr[i - 1] + alpha * (arr[i] - arr[i - 1])
    for (let i = n - 2; i >= 0; i--) arr[i] = arr[i + 1] + alpha * (arr[i] - arr[i + 1])
  }

  return {
    hasData: true,
    position(t) {
      const f = Math.min(Math.max(t * SAMPLE_HZ, 0), n - 1)
      const i = Math.floor(f)
      const u = f - i
      const j = Math.min(i + 1, n - 1)
      return { x: xs[i] + (xs[j] - xs[i]) * u, y: ys[i] + (ys[j] - ys[i]) * u }
    },
    pressed(t) {
      return pressSpans.some((s) => t >= s.start && t <= s.end)
    },
    ripples(t) {
      const out: Ripple[] = []
      for (const d of downs) {
        const age = t - d.t
        if (age >= 0 && age <= RIPPLE_DURATION) {
          out.push({ x: d.x, y: d.y, progress: age / RIPPLE_DURATION })
        }
      }
      return out
    }
  }
}

/** macOS-style arrow pointer, drawn as vector art. Tip at (0, 0); unit height ~19px. */
const ARROW = [
  [0, 0],
  [0, 16.6],
  [4.4, 12.9],
  [7.2, 19.5],
  [10.5, 18.1],
  [7.7, 11.7],
  [13.6, 11.1]
] as const

export function drawCursor(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  sizePx: number,
  pressed: boolean
): void {
  const s = sizePx / 19
  ctx.save()
  ctx.translate(x, y)
  ctx.scale(s, s)
  if (pressed) ctx.scale(0.88, 0.88)
  const path = new Path2D()
  path.moveTo(ARROW[0][0], ARROW[0][1])
  for (let i = 1; i < ARROW.length; i++) path.lineTo(ARROW[i][0], ARROW[i][1])
  path.closePath()
  ctx.lineJoin = 'round'
  ctx.strokeStyle = 'white'
  ctx.lineWidth = 2.4
  ctx.shadowColor = 'rgba(0,0,0,0.35)'
  ctx.shadowBlur = 3 * s
  ctx.shadowOffsetY = 1.5 * s
  ctx.stroke(path)
  ctx.shadowColor = 'transparent'
  ctx.fillStyle = 'black'
  ctx.fill(path)
  ctx.restore()
}

export function drawRipple(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  progress: number,
  maxRadiusPx: number
): void {
  const eased = 1 - Math.pow(1 - progress, 3)
  const radius = eased * maxRadiusPx
  const alpha = (1 - progress) * 0.55
  ctx.save()
  ctx.beginPath()
  ctx.arc(x, y, radius, 0, Math.PI * 2)
  ctx.strokeStyle = `rgba(255,255,255,${alpha})`
  ctx.lineWidth = Math.max(1.5, maxRadiusPx * 0.09 * (1 - progress))
  ctx.stroke()
  ctx.beginPath()
  ctx.arc(x, y, radius * 0.85, 0, Math.PI * 2)
  ctx.fillStyle = `rgba(255,255,255,${alpha * 0.25})`
  ctx.fill()
  ctx.restore()
}
