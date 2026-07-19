import { clipboard, contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AiApi, NotchApi, NotchProject, OverlayApi, ProjectApi, RecorderApi, WindowInfo } from '@shared/types'

/** Subscribe to an IPC channel; returns an unsubscribe function. */
function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const recorder: RecorderApi = {
  isolated: process.env.SS_E2E_MODE === '1',
  listDisplays: () => ipcRenderer.invoke('displays:list'),
  listWindows: () => ipcRenderer.invoke('windows:list'),
  listAudioApps: () => ipcRenderer.invoke('audio:list-apps'),
  selectArea: () => ipcRenderer.invoke('area:select'),
  selectWindow: () => ipcRenderer.invoke('window:select'),
  startRecording: (target) => ipcRenderer.invoke('recording:start', target),
  stopRecording: () => ipcRenderer.invoke('recording:stop'),
  cancelRecording: () => ipcRenderer.invoke('recording:cancel'),
  newRecording: () => ipcRenderer.send('widget:show'),
  hideWidget: () => ipcRenderer.send('widget:hide'),
  revealRecording: (folder) => ipcRenderer.send('recording:reveal', folder),
  setWidgetInteractive: (interactive) => ipcRenderer.send('widget:set-interactive', interactive),
  saveExport: (data, defaultName) => ipcRenderer.invoke('export:save', data, defaultName),
  onRecordingError: (cb) => subscribe<[string]>('recording-error', cb),
  onStopRequested: (cb) => subscribe('stop-requested', cb),
  listRecordings: () => ipcRenderer.invoke('recordings:list'),
  openRecording: (folder) => ipcRenderer.invoke('recording:open', folder),
  openRecordingDialog: () => ipcRenderer.invoke('recording:open-dialog'),
  deleteRecording: (folder) => ipcRenderer.invoke('recording:delete', folder),
  newWindow: () => ipcRenderer.send('editor:new-window'),
  saveAuxCapture: (name, data) => ipcRenderer.invoke('recording:save-aux', name, data)
}

const overlay: OverlayApi = {
  submitArea: (rect) => ipcRenderer.send('area:submit', rect),
  listDisplays: () => ipcRenderer.invoke('displays:list'),
  listPickableWindows: () => ipcRenderer.invoke('winpick:list'),
  onPickableWindows: (cb) => subscribe<[WindowInfo[]]>('winpick:windows', cb),
  submitWindow: (win) => ipcRenderer.send('winpick:submit', win),
  getOverlayBounds: () => ipcRenderer.invoke('overlay:bounds')
}

const projects: ProjectApi = {
  list: () => ipcRenderer.invoke('projects:list'),
  create: (options) => ipcRenderer.invoke('project:create', options),
  open: (folder) => ipcRenderer.invoke('project:open', folder),
  openForRecording: (recordingFolder) => ipcRenderer.invoke('project:open-for-recording', recordingFolder),
  save: (folder, doc) => ipcRenderer.invoke('project:save', folder, doc),
  delete: (folder) => ipcRenderer.invoke('project:delete', folder),
  deleteAssets: (folder, assetIds) => ipcRenderer.invoke('project:delete-assets', folder, assetIds),
  importFiles: (folder, paths) => ipcRenderer.invoke('project:import-files', folder, paths),
  importClipboard: (folder) => ipcRenderer.invoke('project:import-clipboard', folder),
  loadRecordingAsset: (projectFolder, recordingFolder) =>
    ipcRenderer.invoke('project:load-recording-asset', projectFolder, recordingFolder),
  saveAudioCapture: (folder, data, name) => ipcRenderer.invoke('project:save-audio-capture', folder, data, name),
  saveTranscript: (folder, transcript) => ipcRenderer.invoke('project:save-transcript', folder, transcript),
  loadTranscript: (folder) => ipcRenderer.invoke('project:load-transcript', folder),
  savePoster: (asset, data) => ipcRenderer.invoke('project:save-poster', asset, data),
  onPasteMedia: (cb) => subscribe('paste-media', cb)
}

const aiApi: AiApi = {
  hasKey: () => ipcRenderer.invoke('ai:has-key'),
  setKey: (key) => ipcRenderer.invoke('ai:set-key', key),
  transcribe: (wav) => ipcRenderer.invoke('ai:transcribe', wav),
  chat: (payload) => ipcRenderer.invoke('ai:chat', payload)
}

const notch: NotchApi = {
  resize: (width, height) => ipcRenderer.send('notch:resize', width, height),
  setUiRects: (rects) => ipcRenderer.send('notch:ui-rects', rects),
  setInteractive: (interactive) => ipcRenderer.send('notch:set-interactive', interactive),
  getProject: () => ipcRenderer.invoke('notch:get-project'),
  onProject: (cb) => subscribe<[NotchProject | null]>('notch:project', cb),
  update: (project) => ipcRenderer.send('notch:update', project),
  focusEditor: () => ipcRenderer.send('notch:focus-editor'),
  openProject: (folder) => ipcRenderer.send('notch:open-project', folder),
  showHome: () => ipcRenderer.send('notch:show-home'),
  importFiles: (paths) => ipcRenderer.send('notch:import-files', paths),
  notifyInteraction: () => ipcRenderer.send('notch:interacting')
}

contextBridge.exposeInMainWorld('recorder', recorder)
contextBridge.exposeInMainWorld('overlay', overlay)
contextBridge.exposeInMainWorld('projects', projects)
contextBridge.exposeInMainWorld('ai', aiApi)
contextBridge.exposeInMainWorld('notch', notch)

// Media helpers: resolve dropped/pasted File objects to filesystem paths.
contextBridge.exposeInMainWorld('media', {
  getFilePath: (file: File) => webUtils.getPathForFile(file)
})

// Clip clipboard: timeline-clip payloads ride the OS clipboard under a custom
// format, so copying anything else (in any app) naturally invalidates them and
// ⌘V precedence between clips and external media resolves itself.
const CLIP_CLIPBOARD_FORMAT = 'application/x-screen-studio-clip'
contextBridge.exposeInMainWorld('clipClipboard', {
  write: (json: string): void => clipboard.writeBuffer(CLIP_CLIPBOARD_FORMAT, Buffer.from(json, 'utf8')),
  read: (): string | null => {
    // Don't gate on availableFormats(): macOS maps custom formats to dynamic
    // UTIs, so the literal name isn't listed even when the data is present.
    // readBuffer maps the same string back and returns an empty buffer when the
    // format is absent (e.g. after copying something else), which reads as null.
    try {
      const buf = clipboard.readBuffer(CLIP_CLIPBOARD_FORMAT)
      return buf && buf.length > 0 ? buf.toString('utf8') : null
    } catch {
      return null
    }
  }
})

// Editor-window events.
contextBridge.exposeInMainWorld('editorEvents', {
  onRecordingLoaded: (cb: (meta: unknown) => void) => subscribe<[unknown]>('recording-loaded', cb),
  onExportRequested: (cb: () => void) => subscribe('menu:export', cb),
  onHistoryRequested: (cb: (action: 'undo' | 'redo') => void) =>
    subscribe<['undo' | 'redo']>('menu:history', cb),
  onClipboardRequested: (cb: (action: 'cut' | 'copy' | 'duplicate') => void) =>
    subscribe<['cut' | 'copy' | 'duplicate']>('menu:clipboard', cb),
  isFullscreen: () => ipcRenderer.invoke('window:is-fullscreen'),
  onFullscreenChanged: (cb: (isFullscreen: boolean) => void) =>
    subscribe<[boolean]>('window:fullscreen-changed', cb),
  setFullscreenAllowed: (allowed: boolean) => ipcRenderer.send('window:set-fullscreenable', allowed),
  onOpenProject: (cb: (folder: string) => void) => subscribe<[string]>('editor:open-project', cb),
  onOpenHome: (cb: () => void) => subscribe('editor:open-home', cb),
  onImportFiles: (cb: (paths: string[]) => void) => subscribe<[string[]]>('editor:import-files', cb)
})
