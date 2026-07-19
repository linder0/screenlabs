import type { AiApi, NotchApi, OverlayApi, ProjectApi, RecorderApi, RecordingMeta } from '@shared/types'

export interface EditorEvents {
  onRecordingLoaded: (cb: (meta: RecordingMeta) => void) => () => void
  onExportRequested: (cb: () => void) => () => void
  onHistoryRequested: (cb: (action: 'undo' | 'redo') => void) => () => void
  /** Edit-menu Cut/Copy/Duplicate targeting the selected timeline clip. */
  onClipboardRequested: (cb: (action: 'cut' | 'copy' | 'duplicate') => void) => () => void
  isFullscreen: () => Promise<boolean>
  onFullscreenChanged: (cb: (isFullscreen: boolean) => void) => () => void
  /** Allow/disallow native fullscreen (home: off, project editor: on). */
  setFullscreenAllowed: (allowed: boolean) => void
  /** Notch HUD asked this window to open a specific project. */
  onOpenProject: (cb: (folder: string) => void) => () => void
  /** Notch HUD asked this window to show the home screen. */
  onOpenHome: (cb: () => void) => () => void
  /** Notch HUD dropped files to import into the current project. */
  onImportFiles: (cb: (paths: string[]) => void) => () => void
}

export interface MediaHelpers {
  /** Resolve a dropped/pasted File to its filesystem path. */
  getFilePath: (file: File) => string
}

/** Timeline-clip clipboard, stored on the OS clipboard under a custom format. */
export interface ClipClipboard {
  write: (json: string) => void
  /** The stored payload, or null if something else was copied since. */
  read: () => string | null
}

declare global {
  interface Window {
    recorder: RecorderApi
    overlay: OverlayApi
    projects: ProjectApi
    ai: AiApi
    media: MediaHelpers
    clipClipboard: ClipClipboard
    editorEvents: EditorEvents
    notch: NotchApi
  }
}

export {}
