/** Raw input events captured by the Swift sidecar (one JSON object per line). */
export type RawEvent =
  | MetaEvent
  | MouseMoveEvent
  | MouseButtonEvent
  | KeyEvent
  | ScrollEvent

export interface MetaEvent {
  type: 'meta'
  /** Video pixel dimensions of the recording. */
  videoWidth: number
  videoHeight: number
  /** Display size in points (event coordinates are normalized against this). */
  displayWidth: number
  displayHeight: number
  /** Whether an audio track was captured into screen.mp4. */
  hasAudio?: boolean
}

/** All event times are seconds relative to the first video frame. */
export interface MouseMoveEvent {
  type: 'move'
  t: number
  /** Normalized 0..1 coordinates within the captured display, origin top-left. */
  x: number
  y: number
}

export interface MouseButtonEvent {
  type: 'down' | 'up'
  t: number
  x: number
  y: number
  button: 'left' | 'right'
}

export interface KeyEvent {
  type: 'key'
  t: number
}

export interface ScrollEvent {
  type: 'scroll'
  t: number
  x: number
  y: number
}

export interface DisplayInfo {
  id: number
  label: string
  width: number
  height: number
  isPrimary: boolean
}

export interface WindowInfo {
  id: number
  title: string
  app: string
  width: number
  height: number
}

export type CaptureMode = 'display' | 'window' | 'area'

export interface CaptureRect {
  displayId: number
  x: number
  y: number
  width: number
  height: number
}

export interface CaptureTarget {
  mode: CaptureMode
  displayId?: number
  windowId?: number
  rect?: CaptureRect
  /** Capture system audio into the recording. */
  systemAudio?: boolean
}

export interface RecordingMeta {
  /** URL the renderer can use as a <video> src (media:// protocol). */
  videoUrl: string
  folder: string
  videoWidth: number
  videoHeight: number
  durationSec: number
  hasAudio: boolean
  events: RawEvent[]
}

/** Lightweight summary of a saved recording, for the home/start screen list. */
export interface RecordingInfo {
  folder: string
  name: string
  /** Epoch millis the recording was created. */
  createdAt: number
  videoWidth: number
  videoHeight: number
  durationSec: number
  hasAudio: boolean
  /** media:// URL usable as a <video>/thumbnail source. */
  videoUrl: string
}

export interface RecorderApi {
  listDisplays(): Promise<DisplayInfo[]>
  listWindows(): Promise<WindowInfo[]>
  selectArea(): Promise<CaptureRect | null>
  startRecording(target: CaptureTarget): Promise<void>
  stopRecording(): Promise<RecordingMeta>
  cancelRecording(): Promise<void>
  newRecording(): void
  revealRecording(folder: string): void
  resizeWidget(width: number, height: number): void
  saveExport(data: ArrayBuffer, defaultName: string): Promise<string | null>
  onRecordingError(cb: (message: string) => void): () => void
  onStopRequested(cb: () => void): () => void
  /** List saved recordings for the home screen, newest first. */
  listRecordings(): Promise<RecordingInfo[]>
  /** Load a saved recording by its folder path. */
  openRecording(folder: string): Promise<RecordingMeta | null>
  /** Prompt the user to pick a recording (folder or .mp4) and load it. */
  openRecordingDialog(): Promise<RecordingMeta | null>
  /** Permanently delete a saved recording folder. */
  deleteRecording(folder: string): Promise<boolean>
  /** Open a fresh editor window at the home screen. */
  newWindow(): void
}

/** API available to the area-selection overlay window. */
export interface OverlayApi {
  submitArea(rect: CaptureRect | null): void
  listDisplays(): Promise<DisplayInfo[]>
}
