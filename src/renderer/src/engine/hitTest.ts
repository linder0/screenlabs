/**
 * Pure geometry helpers shared by the preview-canvas pointer handlers. These
 * mirror the inverse of what the compositor draws: they map client (CSS) pixels
 * into canvas pixels and answer edge/hover questions against a rectangle. Kept
 * side-effect-free so hit-testing, cursor selection, and drawing all agree.
 */

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

export interface EdgeHits {
  left: boolean
  right: boolean
  top: boolean
  bottom: boolean
}

/** Map a client (CSS) coordinate to canvas pixels using a cached bounds rect. */
export function toCanvasPoint(
  canvas: HTMLCanvasElement,
  bounds: DOMRect,
  clientX: number,
  clientY: number
): { x: number; y: number } {
  return {
    x: ((clientX - bounds.left) / bounds.width) * canvas.width,
    y: ((clientY - bounds.top) / bounds.height) * canvas.height
  }
}

/** Handle hit radius in canvas pixels for a given CSS handle size (default 10). */
export function handleRadius(canvas: HTMLCanvasElement, bounds: DOMRect, cssPx = 10): number {
  return cssPx * (canvas.width / Math.max(1, bounds.width))
}

/** Whether the point is within `pad` canvas pixels of the rect. */
export function containsPoint(r: Rect, px: number, py: number, pad = 0): boolean {
  return px >= r.x - pad && px <= r.x + r.w + pad && py >= r.y - pad && py <= r.y + r.h + pad
}

/** Which edges of the rect the point is near (within `radius` canvas pixels). */
export function edgeHits(r: Rect, px: number, py: number, radius: number): EdgeHits {
  return {
    left: Math.abs(px - r.x) <= radius && py >= r.y - radius && py <= r.y + r.h + radius,
    right: Math.abs(px - (r.x + r.w)) <= radius && py >= r.y - radius && py <= r.y + r.h + radius,
    top: Math.abs(py - r.y) <= radius && px >= r.x - radius && px <= r.x + r.w + radius,
    bottom: Math.abs(py - (r.y + r.h)) <= radius && px >= r.x - radius && px <= r.x + r.w + radius
  }
}

/** Resize/move cursor for a set of edge hits; `inside` selects 'move'. */
export function cursorForEdges(h: EdgeHits, inside: boolean): string {
  if ((h.left && h.top) || (h.right && h.bottom)) return 'nwse-resize'
  if ((h.right && h.top) || (h.left && h.bottom)) return 'nesw-resize'
  if (h.left || h.right) return 'ew-resize'
  if (h.top || h.bottom) return 'ns-resize'
  if (inside) return 'move'
  return 'default'
}

/** Card-space rect for a normalized crop selection, given the card layout box. */
export function cropRectFromLayout(
  layout: { cardX: number; cardY: number; cardW: number; cardH: number },
  crop: { x: number; y: number; width: number; height: number }
): Rect {
  return {
    x: layout.cardX + crop.x * layout.cardW,
    y: layout.cardY + crop.y * layout.cardH,
    w: crop.width * layout.cardW,
    h: crop.height * layout.cardH
  }
}
