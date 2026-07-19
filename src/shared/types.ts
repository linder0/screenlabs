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
  /** macOS virtual key code; absent in recordings made before keystroke capture. */
  code?: number
  /** Modifier bitmask: 1 = cmd, 2 = shift, 4 = option, 8 = ctrl. */
  mods?: number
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
  /** Owning process PID; used to exclude our own app's windows from the picker. */
  pid: number
  /** Frame origin in global screen (CG) coordinates. */
  x: number
  y: number
  width: number
  height: number
  /** CGWindow layer; 0 = normal app windows (Dock/menu bar sit higher). */
  layer: number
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
  /** Capture all system audio into the recording. */
  systemAudio?: boolean
  /**
   * When `systemAudio` is false, capture audio from only these applications
   * (bundle identifiers). Empty means no audio.
   */
  audioApps?: string[]
}

/** A running application whose audio can be selectively captured. */
export interface AudioApp {
  /** Bundle identifier, e.g. "com.google.Chrome". */
  id: string
  name: string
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
  /** media:// URL of a cached static thumbnail, when one exists. */
  posterUrl: string | null
}

// ---------------------------------------------------------------------------
// Project model: a project is a persisted document (project.json) referencing
// media assets and an ordered list of timeline clips.
// ---------------------------------------------------------------------------

export type AssetKind = 'recording' | 'video' | 'image' | 'audio'

/** A user-created, virtual folder in the project's media bin. Folders can nest:
 * `parentId` points at the containing folder (omitted/unknown means top level). */
export interface MediaFolder {
  id: string
  name: string
  /** Parent folder id for nesting. Omitted or dangling means a root-level folder. */
  parentId?: string
}

/** Persisted asset reference inside project.json. */
export interface AssetRef {
  id: string
  kind: AssetKind
  name: string
  /** User-created media-bin folder. Omitted assets appear in their automatic kind group. */
  folderId?: string
  /**
   * Managed assets use a project-relative path. External assets use an
   * absolute path and can be relinked if they move. Version 1 documents omit
   * `storage` and contain absolute paths.
   */
  source: string
  storage?: 'managed' | 'external'
  /** Stable capture identity used to recognize a recording after migration. */
  captureId?: string
  width: number
  height: number
  /** 0 for still images. */
  durationSec: number
  hasAudio: boolean
}

/** Persisted zoom region (source-time seconds within the asset). */
export interface ZoomRegionDoc {
  id: string
  start: number
  end: number
  zoom: number
  cx: number
  cy: number
  auto: boolean
}

/** A non-destructive crop rectangle normalized to source dimensions. */
export interface SourceCrop {
  /** Source-relative crop rectangle, each value normalized to 0..1. */
  x: number
  y: number
  width: number
  height: number
}

/** Backwards-compatible name used by overlay transforms. */
export type OverlayCrop = SourceCrop

/** Text content for a text overlay element (Canva-like titles/captions).
 * Text elements are asset-less overlay clips: position comes from
 * `OverlayTransform.cx/cy` and size from `fontSizeRel`; the box auto-measures. */
export interface TextContent {
  /** The rendered string. May contain newlines for multi-line text. */
  text: string
  /** CSS font-family stack. */
  fontFamily: string
  /** Font size as a fraction of a 1080p-reference canvas height. */
  fontSizeRel: number
  /** CSS color for the glyphs. */
  color: string
  bold?: boolean
  italic?: boolean
  align?: 'left' | 'center' | 'right'
  /** Optional background fill behind the text (CSS color). */
  background?: string
  /** Padding around the text, as a fraction of a 1080p-reference height. */
  paddingRel?: number
}

/** Blend modes an overlay layer can composite with (a curated subset of the
 * canvas GlobalCompositeOperation set; 'add' maps to 'lighter'). */
export type OverlayBlendMode =
  | 'normal'
  | 'add'
  | 'multiply'
  | 'screen'
  | 'overlay'
  | 'darken'
  | 'lighten'
  | 'color-dodge'
  | 'difference'
  | 'exclusion'

export const OVERLAY_BLEND_MODES: OverlayBlendMode[] = [
  'normal',
  'add',
  'multiply',
  'screen',
  'overlay',
  'darken',
  'lighten',
  'color-dodge',
  'difference',
  'exclusion'
]

/** Normalized placement of an overlay clip within the output canvas. */
export interface OverlayTransform {
  /** Center, 0..1 of canvas width/height. */
  cx: number
  cy: number
  /** Height as a fraction of canvas height. */
  scale: number
  /** Horizontal stretch multiplier; 1 preserves the cropped source aspect. */
  widthScale?: number
  /** Optional non-destructive crop into the source image/video. */
  crop?: OverlayCrop
  /** Layer opacity 0..1 (default 1). */
  opacity?: number
  /** How the layer composites over the scene (default 'normal'). */
  blendMode?: OverlayBlendMode
}

/** A clip on the timeline: a trimmed window into an asset, or a text element.
 * A clip is a text element iff `text` is set (then `assetId` is omitted). */
export interface ClipDoc {
  id: string
  /** Media source. Omitted for text elements. */
  assetId?: string
  /** Trim range within the asset, seconds (source time). */
  inSec: number
  outSec: number
  /** Playback volume 0..1 for this clip's audio. */
  volume: number
  /** Zoom regions in asset-local (source) time. */
  zooms: ZoomRegionDoc[]
  /** Whether auto-zoom detection has seeded this clip's zooms once. */
  seeded?: boolean
  /** Overlay tracks only: global start time (main-track clips ripple). */
  offsetSec?: number
  /** Overlay tracks only: placement over the scene. */
  transform?: OverlayTransform
  /** Text overlay content. Present only for text elements (asset-less clips). */
  text?: TextContent
}

/** A timeline track. The main track ripples clips end-to-end and drives the
 * camera/cursor; overlay tracks free-position clips composited above it. */
export interface TrackDoc {
  id: string
  name: string
  kind: 'main' | 'overlay'
  hidden: boolean
  muted: boolean
  locked: boolean
  clips: ClipDoc[]
}

export interface ProjectDoc {
  version: 2
  name: string
  createdAt: number
  /** Renderer-owned style settings blob. */
  style: Record<string, unknown>
  assets: AssetRef[]
  /** User-created media-bin folders, in display order. */
  mediaFolders?: MediaFolder[]
  /** Legacy mirror of the main track's clips (pre-multitrack documents). */
  clips: ClipDoc[]
  tracks?: TrackDoc[]
}

/** An asset resolved for runtime use: media URLs plus recording events. */
export interface LoadedAsset extends AssetRef {
  /** Package containing this asset, used for generated project data. */
  projectFolder: string
  /** media:// URL for the primary media file. */
  url: string
  /** Absolute path of the primary media file. */
  path: string
  /** Input events (recordings only; empty otherwise). */
  events: RawEvent[]
  /** Companion microphone track (recordings only). */
  micUrl?: string
  /** Companion webcam track (recordings only). */
  cameraUrl?: string
  /** Static thumbnail (media:// URL), when one has been generated. */
  posterUrl?: string
}

/** A fully loaded project ready for editing. */
export interface ProjectMeta {
  folder: string
  doc: ProjectDoc
  assets: LoadedAsset[]
}

/** Lightweight summary of a saved project, for the home screen list. */
export interface ProjectInfo {
  folder: string
  name: string
  createdAt: number
  durationSec: number
  clipCount: number
  /** media:// URL of the first clip's media, for generating a thumbnail. */
  previewUrl: string | null
  /** media:// URL of a cached static thumbnail, when one exists. */
  posterUrl: string | null
  /** Kind/source of the first asset, for poster generation. */
  previewKind: AssetKind | null
  previewSource: string | null
  previewAssetId: string | null
}

export interface DeleteAssetsResult {
  deletedIds: string[]
  failedIds: string[]
}

// ---------------------------------------------------------------------------
// Notch HUD: a top-of-screen floating panel that surfaces the currently open
// project's media files. The editor publishes a lightweight snapshot; the
// separate notch window renders it.
// ---------------------------------------------------------------------------

/** One media file as shown in the notch panel (portable, no runtime handles). */
export interface NotchFile {
  id: string
  name: string
  kind: AssetKind
  durationSec: number
  /** media:// URL of a thumbnail, when one exists. */
  posterUrl: string | null
}

/** Snapshot of the project currently open in an editor window. */
export interface NotchProject {
  folder: string
  name: string
  files: NotchFile[]
}

/** A plain window-relative rectangle (no display/handle metadata). */
export interface Rect {
  x: number
  y: number
  width: number
  height: number
}

export interface NotchApi {
  /** Notch window: resize the (content-fitted) window so it only covers its UI
   * and can act as a native file-drop target without blocking the screen. */
  resize(width: number, height: number): void
  /** Notch window: publish the window-relative rects of interactive UI. The
   * main process polls the cursor against these to toggle click-through, so
   * shadows can bleed into the window without blocking clicks (and drags
   * still land, which forwarded mousemove hit-testing can't detect). */
  setUiRects(rects: Rect[]): void
  /** Notch window: directly set whether the window captures the mouse. Driven by
   * a live `elementFromPoint` hit-test on every forwarded mousemove — instant
   * and never stale, so it fixes both "can't click behind the invisible pane"
   * and "can't click in the pane". The rect-based cursor poll stays as the
   * fallback for native file drags (which don't deliver mousemove). */
  setInteractive(interactive: boolean): void
  /** Notch window: read the current project snapshot on mount. */
  getProject(): Promise<NotchProject | null>
  /** Notch window: subscribe to project snapshot changes. */
  onProject(cb: (project: NotchProject | null) => void): () => void
  /** Editor window: publish the current project's files (null when closed). */
  update(project: NotchProject | null): void
  /** Notch window: bring the most recent editor window to the foreground. */
  focusEditor(): void
  /** Notch window: open a project in the editor (shows/focuses the window). */
  openProject(folder: string): void
  /** Notch window: bring the editor forward on its home screen. */
  showHome(): void
  /** Notch window: tell the main process the user is interacting with the notch
   * (e.g. pressed the pill). Clicking the pill can make the app frontmost, which
   * would otherwise surface the editor via the activation handler — this lets the
   * main process suppress that so the pill only opens its dropdown. */
  notifyInteraction(): void
  /** Notch window: import dropped files into the current project's editor. */
  importFiles(paths: string[]): void
}

// ---------------------------------------------------------------------------
// AI layer: transcription + agentic editing.
// ---------------------------------------------------------------------------

export interface TranscriptSegment {
  id: string
  /** Global timeline seconds at transcription time. */
  start: number
  end: number
  text: string
}

export interface Transcript {
  language?: string
  /** Epoch millis when generated (times go stale after edits). */
  createdAt: number
  segments: TranscriptSegment[]
}

export interface ChatMessage {
  role: 'user' | 'assistant'
  content: string
}

export interface ProjectApi {
  list(): Promise<ProjectInfo[]>
  create(options?: { name?: string; recordingFolder?: string }): Promise<ProjectMeta>
  open(folder: string): Promise<ProjectMeta | null>
  /** Open the project that wraps a recording, creating one only if none exists yet. */
  openForRecording(recordingFolder: string): Promise<ProjectMeta>
  save(folder: string, doc: ProjectDoc): Promise<void>
  delete(folder: string): Promise<boolean>
  /** Permanently delete managed project copies. External originals are only unlinked. */
  deleteAssets(folder: string, assetIds: string[]): Promise<DeleteAssetsResult>
  /** Copy media files into the project's managed media folder; returns loaded assets (dims unprobed). */
  importFiles(folder: string, paths: string[]): Promise<LoadedAsset[]>
  /** Import whatever media is currently on the system clipboard. */
  importClipboard(folder: string): Promise<LoadedAsset[]>
  /** Move a finished capture into this project package and return its asset. */
  loadRecordingAsset(projectFolder: string, recordingFolder: string): Promise<LoadedAsset | null>
  /** Write a recorded audio blob (e.g. a voiceover) into the project and return
   * its asset. Duration/dimensions are probed by the renderer afterwards. */
  saveAudioCapture(folder: string, data: ArrayBuffer, name?: string): Promise<LoadedAsset | null>
  saveTranscript(folder: string, transcript: Transcript): Promise<void>
  loadTranscript(folder: string): Promise<Transcript | null>
  /** Persist a generated thumbnail for an asset; returns its media:// URL. */
  savePoster(
    asset: { id?: string; kind: AssetKind; source: string; projectFolder?: string },
    data: ArrayBuffer
  ): Promise<string | null>
  /** Fired when the user hits the global media-paste shortcut. */
  onPasteMedia(cb: () => void): () => void
}

export interface AiApi {
  hasKey(): Promise<boolean>
  setKey(key: string): Promise<void>
  /** Transcribe a WAV buffer via Whisper; returns segments in the buffer's own time base. */
  transcribe(wav: ArrayBuffer): Promise<Transcript>
  /** One-shot JSON chat completion; returns the raw assistant message content. */
  chat(payload: { system: string; messages: ChatMessage[] }): Promise<string>
}

export interface RecorderApi {
  /** True only in the hidden, synthetic test environment. */
  readonly isolated: boolean
  listDisplays(): Promise<DisplayInfo[]>
  listWindows(): Promise<WindowInfo[]>
  /** Running apps whose audio can be individually captured. */
  listAudioApps(): Promise<AudioApp[]>
  selectArea(): Promise<CaptureRect | null>
  /** Open the hover-to-pick window overlay; resolves with the chosen window or null. */
  selectWindow(): Promise<WindowInfo | null>
  startRecording(target: CaptureTarget): Promise<void>
  stopRecording(): Promise<RecordingMeta>
  cancelRecording(): Promise<void>
  newRecording(): void
  /** Dismiss the recorder widget window. */
  hideWidget(): void
  revealRecording(folder: string): void
  /** Toggle the widget window's click-through: true = capture mouse, false = pass through. */
  setWidgetInteractive(interactive: boolean): void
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
  /** Save an auxiliary capture file (mic/camera) into the active recording folder. */
  saveAuxCapture(name: 'mic.webm' | 'camera.webm', data: ArrayBuffer): Promise<boolean>
}

/**
 * Screen-space bounds of an overlay window and the display it covers. Origin is
 * in global coordinates (primary display top-left), matching WindowInfo frames.
 */
export interface OverlayBounds {
  x: number
  y: number
  width: number
  height: number
  displayId: number
}

/** API available to the area-selection and window-picking overlay windows. */
export interface OverlayApi {
  submitArea(rect: CaptureRect | null): void
  listDisplays(): Promise<DisplayInfo[]>
  /** Windows eligible for the hover picker (own windows already excluded). */
  listPickableWindows(): Promise<WindowInfo[]>
  /**
   * Subscribe to live pickable-window updates while the picker is open (streamed
   * from a persistent sidecar). Returns an unsubscribe function.
   */
  onPickableWindows(cb: (wins: WindowInfo[]) => void): () => void
  submitWindow(win: WindowInfo | null): void
  /** Bounds of this overlay window in global screen coordinates. */
  getOverlayBounds(): Promise<OverlayBounds>
}
