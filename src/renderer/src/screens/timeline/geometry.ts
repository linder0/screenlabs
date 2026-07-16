/**
 * Shared timeline geometry. Everything the timeline draws (ruler, lanes,
 * playhead) maps time <-> pixels through a single `pxPerSec` scale so they stay
 * perfectly aligned at any zoom level.
 */

export const timeToPx = (t: number, pxPerSec: number): number => t * pxPerSec

export const pxToTime = (px: number, pxPerSec: number): number => px / pxPerSec

/** Clamp a time to the valid [0, duration] range. */
export const clampTime = (t: number, duration: number): number =>
  Math.min(duration, Math.max(0, t))

/** Candidate tick intervals (seconds), chosen so labels read cleanly. */
const NICE_STEPS = [0.1, 0.2, 0.5, 1, 2, 5, 10, 15, 30, 60, 120, 300, 600]

/**
 * Pick a "nice" seconds-per-tick so major ticks land roughly every
 * `targetPx` pixels at the current zoom.
 */
export function niceTickStep(pxPerSec: number, targetPx = 90): number {
  if (pxPerSec <= 0) return 1
  const rawStep = targetPx / pxPerSec
  for (const step of NICE_STEPS) {
    if (step >= rawStep) return step
  }
  return NICE_STEPS[NICE_STEPS.length - 1]
}
