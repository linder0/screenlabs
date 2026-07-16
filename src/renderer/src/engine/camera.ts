import type { AttentionSegment } from './analyzer'
import type { CameraState, ZoomRegion } from './types'

/**
 * The camera planner: converts attention segments into a deterministic,
 * pure-function-of-time camera path. Nothing is baked — re-plan any time
 * settings change and every frame (preview or export) evaluates identically.
 */

interface Transition {
  t: number
  duration: number
  from: CameraState
  to: CameraState
}

export interface CameraPlan {
  evaluate(t: number): CameraState
}

const FULL: CameraState = { cx: 0.5, cy: 0.5, zoom: 1 }
const ZOOM_IN_DUR = 1.0
const ZOOM_OUT_DUR = 1.2
const PAN_DUR = 0.85
/** Segments closer than this pan directly instead of zooming out between. */
const MERGE_GAP = 1.4

/** Smootherstep: C2-continuous ease with zero velocity at both ends. */
function ease(u: number): number {
  if (u <= 0) return 0
  if (u >= 1) return 1
  return u * u * u * (u * (u * 6 - 15) + 10)
}

function clampCenter(c: number, zoom: number): number {
  const half = 0.5 / zoom
  return Math.min(Math.max(c, half), 1 - half)
}

/** Level a given zoom intensity maps to (intensity 0.6 => ~2x). */
export function zoomLevelForIntensity(zoomIntensity: number): number {
  return 1 + zoomIntensity * 1.6
}

/** Seed editable zoom regions from auto-detected attention segments. */
export function segmentsToRegions(segments: AttentionSegment[], zoomIntensity: number): ZoomRegion[] {
  const zoom = zoomLevelForIntensity(zoomIntensity)
  return segments.map((seg, i) => ({
    id: `auto-${i}-${Math.round(seg.start * 1000)}`,
    start: seg.start,
    end: seg.end,
    zoom,
    cx: clampCenter(seg.cx, zoom),
    cy: clampCenter(seg.cy, zoom),
    auto: true
  }))
}

function lerpCamera(a: CameraState, b: CameraState, u: number): CameraState {
  // Zoom interpolates in log space so in/out feel symmetric.
  const zoom = Math.exp(Math.log(a.zoom) + (Math.log(b.zoom) - Math.log(a.zoom)) * u)
  return {
    cx: a.cx + (b.cx - a.cx) * u,
    cy: a.cy + (b.cy - a.cy) * u,
    zoom
  }
}

export function planCamera(
  segments: AttentionSegment[],
  durationSec: number,
  zoomIntensity: number
): CameraPlan {
  const zoomLevel = 1 + zoomIntensity * 1.6 // intensity 0.6 => ~2x
  const transitions: Transition[] = []

  const evaluateAt = (t: number): CameraState => {
    let active: Transition | null = null
    for (const tr of transitions) {
      if (tr.t <= t) active = tr
      else break
    }
    if (!active) return FULL
    return lerpCamera(active.from, active.to, ease((t - active.t) / active.duration))
  }

  const push = (t: number, to: CameraState, duration: number): void => {
    // Start from wherever the camera actually is, so overlapping moves chain smoothly.
    const from = evaluateAt(t)
    transitions.push({ t, duration, from, to })
  }

  if (zoomIntensity > 0.02) {
    for (let i = 0; i < segments.length; i++) {
      const seg = segments[i]
      const target: CameraState = {
        cx: clampCenter(seg.cx, zoomLevel),
        cy: clampCenter(seg.cy, zoomLevel),
        zoom: zoomLevel
      }
      const prevEnd = i > 0 ? segments[i - 1].end : -Infinity
      const isPan = seg.start - prevEnd < MERGE_GAP && i > 0
      push(Math.max(0, seg.start - (isPan ? 0 : ZOOM_IN_DUR * 0.35)), target, isPan ? PAN_DUR : ZOOM_IN_DUR)

      const nextStart = i + 1 < segments.length ? segments[i + 1].start : Infinity
      if (nextStart - seg.end >= MERGE_GAP && seg.end < durationSec - 0.4) {
        push(seg.end, FULL, ZOOM_OUT_DUR)
      }
    }
  }

  return { evaluate: evaluateAt }
}

/**
 * Plan the camera directly from user-editable zoom regions. Regions are the
 * single source of truth: each carries its own level and target, so preview and
 * export produce an identical path. Adjacent regions pan into one another;
 * isolated ones zoom out to full frame in the gaps.
 */
export function planCameraFromRegions(regions: ZoomRegion[], durationSec: number): CameraPlan {
  const sorted = [...regions]
    .filter((r) => r.end > r.start && r.zoom > 1.001)
    .sort((a, b) => a.start - b.start)
  const transitions: Transition[] = []

  const evaluateAt = (t: number): CameraState => {
    let active: Transition | null = null
    for (const tr of transitions) {
      if (tr.t <= t) active = tr
      else break
    }
    if (!active) return FULL
    return lerpCamera(active.from, active.to, ease((t - active.t) / active.duration))
  }

  const push = (t: number, to: CameraState, duration: number): void => {
    const from = evaluateAt(t)
    transitions.push({ t: Math.max(0, t), duration, from, to })
  }

  for (let i = 0; i < sorted.length; i++) {
    const r = sorted[i]
    const target: CameraState = {
      cx: clampCenter(r.cx, r.zoom),
      cy: clampCenter(r.cy, r.zoom),
      zoom: r.zoom
    }
    const prevEnd = i > 0 ? sorted[i - 1].end : -Infinity
    const isPan = r.start - prevEnd < MERGE_GAP && i > 0
    push(r.start - (isPan ? 0 : ZOOM_IN_DUR * 0.35), target, isPan ? PAN_DUR : ZOOM_IN_DUR)

    const nextStart = i + 1 < sorted.length ? sorted[i + 1].start : Infinity
    if (nextStart - r.end >= MERGE_GAP && r.end < durationSec - 0.4) {
      push(r.end, FULL, ZOOM_OUT_DUR)
    }
  }

  return { evaluate: evaluateAt }
}
