import type { RawEvent, SourceCrop } from '@shared/types'
import { normalizeSourceCrop } from './crop'
import type { KeystrokeDisplay } from './keystrokes'

export type AspectId = 'source' | '16:9' | '9:16' | '1:1' | '4:3'

export type WebcamPosition = 'br' | 'bl' | 'tr' | 'tl'

export interface StyleSettings {
  /** Output aspect ratio. Late-bound: reframes preview + export without recropping pixels. */
  aspect: AspectId
  /** Non-destructive source rectangle used for the main screen track. */
  crop?: SourceCrop
  /** Background preset id from backgrounds.ts */
  background: string
  /** Padding around the card, as a fraction of the canvas' smaller dimension (0..0.25). */
  padding: number
  /** Corner radius in px at 1080p reference scale. */
  cornerRadius: number
  /** Shadow strength 0..1. */
  shadow: number
  /** How aggressively the auto-camera zooms, 0..1. */
  zoomIntensity: number
  /** Cursor size multiplier. */
  cursorSize: number
  /** Draw the synthetic cursor at all. */
  showCursor: boolean
  /** Draw recorded keystrokes as an overlay pill. */
  showKeystrokes: boolean
  /** Silence the microphone companion track in preview + export. */
  muteMic: boolean
  /** Silence recorded system audio in preview + export. */
  muteSystem: boolean
  /** Composite the webcam companion track as a floating bubble. */
  webcamEnabled: boolean
  webcamPosition: WebcamPosition
  /** Bubble diameter as a fraction of the canvas' smaller dimension. */
  webcamSize: number
}

export const DEFAULT_STYLE: StyleSettings = {
  aspect: 'source',
  background: 'indigo',
  padding: 0,
  cornerRadius: 0,
  shadow: 0.7,
  zoomIntensity: 0.6,
  cursorSize: 1.4,
  showCursor: true,
  showKeystrokes: true,
  muteMic: false,
  muteSystem: false,
  webcamEnabled: true,
  webcamPosition: 'br',
  webcamSize: 0.22
}

/** Merge a persisted style blob with defaults (tolerates older documents). */
export function styleFromDoc(blob: Record<string, unknown> | undefined): StyleSettings {
  return { ...DEFAULT_STYLE, ...(blob as Partial<StyleSettings> | undefined) }
}

export const ASPECTS: { id: AspectId; label: string }[] = [
  { id: 'source', label: 'Source' },
  { id: '16:9', label: '16:9' },
  { id: '9:16', label: '9:16' },
  { id: '1:1', label: '1:1' },
  { id: '4:3', label: '4:3' }
]

/**
 * Output pixel dimensions for a given aspect. Fixed aspects render at a 1440p
 * tier (vs. 1080p) so exported detail/text stays crisp like Screen Studio;
 * 'source' preserves the full Retina capture resolution.
 */
export function outputDimensions(
  aspect: AspectId,
  srcW: number,
  srcH: number,
  crop?: SourceCrop
): { width: number; height: number } {
  const even = (n: number): number => Math.max(2, Math.round(n / 2) * 2)
  switch (aspect) {
    case '16:9':
      return { width: 2560, height: 1440 }
    case '9:16':
      return { width: 1440, height: 2560 }
    case '1:1':
      return { width: 1440, height: 1440 }
    case '4:3':
      return { width: 1920, height: 1440 }
    case 'source':
    default: {
      const sourceCrop = normalizeSourceCrop(crop)
      return { width: even(srcW * sourceCrop.width), height: even(srcH * sourceCrop.height) }
    }
  }
}

export interface CameraState {
  /** Normalized center of the visible region within the video, 0..1. */
  cx: number
  cy: number
  /** 1 = full frame visible, 2 = seeing half the frame, etc. */
  zoom: number
}

/**
 * A user-editable zoom on the timeline. Seeded from auto-detected attention
 * segments, then freely moved/resized/retargeted. Regions are the single source
 * of truth for the camera path; both preview and export plan from the same list.
 */
export interface ZoomRegion {
  id: string
  /** Seconds. */
  start: number
  end: number
  /** Zoom level (1 = full frame). */
  zoom: number
  /** Normalized target center within the video, 0..1. */
  cx: number
  cy: number
  /** True if created by auto-detection (vs. added/edited by the user). */
  auto: boolean
}

export interface Ripple {
  x: number
  y: number
  /** 0..1 animation progress. */
  progress: number
}

export interface SceneFrame {
  camera: CameraState
  cursor: { x: number; y: number; visible: boolean; pressed: boolean }
  ripples: Ripple[]
  /** Keystroke overlay to display, or null when nothing was recently typed. */
  keystrokes: KeystrokeDisplay | null
}

export interface ProjectInputs {
  events: RawEvent[]
  durationSec: number
  videoWidth: number
  videoHeight: number
}
