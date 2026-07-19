import type { LoadedAsset } from '@shared/types'
import type { OverlayDraw } from './compositor'
import type { OverlayRuntime } from './sequence'

/**
 * The single place that maps an overlay-track runtime to a compositor draw.
 * Preview (media pool, sync) and export (demand-loaded elements, async) resolve
 * pixels differently, so frame IO is injected as a `MediaFrame` — but WHAT each
 * medium contributes visually is decided here, once. Adding a new medium means
 * extending this mapping plus registering a renderer in the compositor; the
 * preview/export loops stay untouched.
 */

/** A decoded frame source for a media overlay at some source time. */
export interface MediaFrame {
  source: CanvasImageSource
  width: number
  height: number
}

/** Editor-only chrome merged into a draw (never set on the export path). */
export type OverlayChrome = Pick<
  OverlayDraw,
  'selected' | 'cropEditing' | 'selectionColor' | 'selectionHandleOutline'
>

/** Whether an overlay contributes video pixels at all (audio lanes do not). */
export function overlayHasVisual(overlay: OverlayRuntime): boolean {
  if (overlay.text != null) return true
  return overlay.asset != null && overlay.asset.kind !== 'audio'
}

/** Media asset an overlay needs a decoded frame for (null = none needed). */
export function overlayMediaAsset(overlay: OverlayRuntime): LoadedAsset | null {
  if (overlay.text != null) return null
  const asset = overlay.asset ?? null
  return asset && asset.kind !== 'audio' ? asset : null
}

/**
 * Build the compositor draw for an overlay. `media` is the resolved frame for
 * media overlays (pass null when unavailable — the overlay is skipped rather
 * than drawn broken). Text overlays need no media.
 */
export function overlayDraw(
  overlay: OverlayRuntime,
  media: MediaFrame | null,
  chrome?: OverlayChrome
): OverlayDraw | null {
  if (overlay.text != null) {
    return { kind: 'text', text: overlay.text, ...overlay.transform, ...chrome }
  }
  if (!overlayHasVisual(overlay) || !media) return null
  return {
    kind: 'media',
    source: media.source,
    sourceWidth: media.width,
    sourceHeight: media.height,
    ...overlay.transform,
    ...chrome
  }
}
