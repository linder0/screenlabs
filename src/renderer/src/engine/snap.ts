/**
 * Pure snapping for preview-canvas elements: aligns a dragged element's edges
 * and center to the canvas (center, thirds, edges), to peer elements, and to an
 * optional grid. All geometry is in canvas pixels. Returns the snapped top-left
 * plus the guide lines that fired so the editor can draw them.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

/** A guide line to draw. `axis:'x'` is a vertical line at x=`pos`; `'y'` is horizontal at y=`pos`. */
export interface SnapGuide {
  axis: 'x' | 'y'
  pos: number
}

export interface SnapOptions {
  /** Snap to grid lines in addition to smart guides. */
  grid: boolean
  /** Grid cell size in canvas pixels. */
  gridPx: number
  /** Snap distance in canvas pixels. */
  threshold: number
}

export interface SnapResult {
  x: number
  y: number
  guides: SnapGuide[]
}

/** How many columns the preview grid divides the canvas width into. */
export const GRID_DIVISIONS = 12

/** Square grid cell size (canvas px) derived from the canvas width. */
export const gridCellPx = (canvasWidth: number): number => canvasWidth / GRID_DIVISIONS

interface AxisSnap {
  delta: number
  guidePos: number
}

function solveAxis(
  start: number,
  size: number,
  canvasSize: number,
  peerLines: number[],
  opts: SnapOptions
): AxisSnap | null {
  // The element's three interesting lines: leading edge, center, trailing edge.
  const elemLines = [start, start + size / 2, start + size]
  const targets = [0, canvasSize / 2, canvasSize, canvasSize / 3, (2 * canvasSize) / 3, ...peerLines]
  let best: AxisSnap | null = null
  const consider = (target: number, el: number): void => {
    const delta = target - el
    if (Math.abs(delta) <= opts.threshold && (!best || Math.abs(delta) < Math.abs(best.delta))) {
      best = { delta, guidePos: target }
    }
  }
  for (const el of elemLines) {
    for (const t of targets) consider(t, el)
    if (opts.grid && opts.gridPx > 0) {
      consider(Math.round(el / opts.gridPx) * opts.gridPx, el)
    }
  }
  return best
}

/** Snap a rect against the canvas, peer rects, and (optionally) a grid. */
export function snapRect(
  rect: Rect,
  peers: Rect[],
  canvasWidth: number,
  canvasHeight: number,
  opts: SnapOptions
): SnapResult {
  const peerX = peers.flatMap((p) => [p.x, p.x + p.w / 2, p.x + p.w])
  const peerY = peers.flatMap((p) => [p.y, p.y + p.h / 2, p.y + p.h])
  const bx = solveAxis(rect.x, rect.w, canvasWidth, peerX, opts)
  const by = solveAxis(rect.y, rect.h, canvasHeight, peerY, opts)
  const guides: SnapGuide[] = []
  if (bx) guides.push({ axis: 'x', pos: bx.guidePos })
  if (by) guides.push({ axis: 'y', pos: by.guidePos })
  return { x: rect.x + (bx?.delta ?? 0), y: rect.y + (by?.delta ?? 0), guides }
}
