import type { RawEvent } from '@shared/types'
import { analyzeEvents, type AttentionSegment } from './analyzer'
import { planCamera, type CameraPlan } from './camera'
import { buildCursorTrack, type CursorTrack } from './cursor'
import type { SceneFrame } from './types'

/**
 * The zoom-independent analysis of a recording: attention segments and the
 * reconstructed cursor track. Computing this is the expensive part (it resamples
 * the whole cursor path), so it's separated from camera planning — which is the
 * only thing that changes when the user tweaks zoom intensity.
 */
export interface RecordingAnalysis {
  durationSec: number
  videoWidth: number
  videoHeight: number
  segments: AttentionSegment[]
  cursor: CursorTrack
}

export function analyzeRecording(
  events: RawEvent[],
  durationSec: number,
  videoWidth: number,
  videoHeight: number
): RecordingAnalysis {
  return {
    durationSec,
    videoWidth,
    videoHeight,
    segments: analyzeEvents(events, durationSec),
    cursor: buildCursorTrack(events, durationSec)
  }
}

/**
 * A Project is the fully-late-bound description of the movie. evaluate(t) yields
 * everything the compositor needs to draw a frame; the compositor itself never
 * decides anything. Only the camera plan depends on zoom intensity, so rebuilding
 * a project for a new zoom is cheap.
 */
export interface Project {
  durationSec: number
  videoWidth: number
  videoHeight: number
  segments: AttentionSegment[]
  camera: CameraPlan
  cursor: CursorTrack
  evaluate(t: number): SceneFrame
}

export function buildProject(analysis: RecordingAnalysis, zoomIntensity: number): Project {
  const { segments, cursor, durationSec, videoWidth, videoHeight } = analysis
  const camera = planCamera(segments, durationSec, zoomIntensity)

  return {
    durationSec,
    videoWidth,
    videoHeight,
    segments,
    camera,
    cursor,
    evaluate(t: number): SceneFrame {
      const pos = cursor.position(t)
      return {
        camera: camera.evaluate(t),
        cursor: { x: pos.x, y: pos.y, visible: cursor.hasData, pressed: cursor.pressed(t) },
        ripples: cursor.ripples(t)
      }
    }
  }
}
