import type { OverlayApi, RecorderApi, RecordingMeta } from '@shared/types'

export interface EditorEvents {
  onRecordingLoaded: (cb: (meta: RecordingMeta) => void) => () => void
  onExportRequested: (cb: () => void) => () => void
}

declare global {
  interface Window {
    recorder: RecorderApi
    overlay: OverlayApi
    editorEvents: EditorEvents
  }
}

export {}
