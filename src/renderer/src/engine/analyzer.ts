import type { RawEvent } from '@shared/types'

/**
 * The "understand" stage: turn a raw event log into attention segments —
 * spans of time during which the user is working in one region of the screen
 * and the camera should be zoomed there.
 */
export interface AttentionSegment {
  start: number
  end: number
  /** Normalized centroid of the activity. */
  cx: number
  cy: number
  clickCount: number
}

const CLUSTER_TIME_GAP = 2.6 // s between clicks that still belong to one segment
const CLUSTER_RADIUS = 0.22 // normalized distance clicks may spread within a segment
const TYPING_EXTEND_GAP = 1.6 // key events within this gap of the segment end extend it
const HOLD_AFTER = 1.0 // linger on the target after the last event
const LEAD_BEFORE = 0.25 // start zooming slightly before the first click lands
const MIN_SEGMENT_START = 0.3

export function analyzeEvents(events: RawEvent[], durationSec: number): AttentionSegment[] {
  const clicks = events.filter((e) => e.type === 'down')
  const keys = events.filter((e) => e.type === 'key').map((e) => e.t)

  const segments: AttentionSegment[] = []
  let current: AttentionSegment | null = null

  for (const click of clicks) {
    if (click.type !== 'down') continue
    if (current) {
      const dist = Math.hypot(click.x - current.cx, click.y - current.cy)
      if (click.t - current.end <= CLUSTER_TIME_GAP && dist <= CLUSTER_RADIUS) {
        // Fold the click into the segment, drifting the centroid toward it.
        const n = current.clickCount + 1
        current.cx += (click.x - current.cx) / n
        current.cy += (click.y - current.cy) / n
        current.end = click.t
        current.clickCount = n
        continue
      }
      finalizeSegment(current, keys, segments)
    }
    current = {
      start: Math.max(MIN_SEGMENT_START, click.t - LEAD_BEFORE),
      end: click.t,
      cx: click.x,
      cy: click.y,
      clickCount: 1
    }
  }
  if (current) finalizeSegment(current, keys, segments)

  for (const seg of segments) {
    seg.end = Math.min(seg.end, durationSec)
  }
  return segments.filter((s) => s.end > s.start)
}

function finalizeSegment(seg: AttentionSegment, keys: number[], out: AttentionSegment[]): void {
  // Typing after clicking (e.g. into a form field) keeps the camera parked there.
  let end = seg.end
  for (const kt of keys) {
    if (kt >= end && kt - end <= TYPING_EXTEND_GAP) end = kt
  }
  seg.end = end + HOLD_AFTER
  out.push(seg)
}
