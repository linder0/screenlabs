import { contextBridge, ipcRenderer, type IpcRendererEvent } from 'electron'
import type { OverlayApi, RecorderApi } from '@shared/types'

/** Subscribe to an IPC channel; returns an unsubscribe function. */
function subscribe<A extends unknown[]>(channel: string, cb: (...args: A) => void): () => void {
  const listener = (_e: IpcRendererEvent, ...args: unknown[]): void => cb(...(args as A))
  ipcRenderer.on(channel, listener)
  return () => ipcRenderer.removeListener(channel, listener)
}

const recorder: RecorderApi = {
  listDisplays: () => ipcRenderer.invoke('displays:list'),
  listWindows: () => ipcRenderer.invoke('windows:list'),
  selectArea: () => ipcRenderer.invoke('area:select'),
  startRecording: (target) => ipcRenderer.invoke('recording:start', target),
  stopRecording: () => ipcRenderer.invoke('recording:stop'),
  cancelRecording: () => ipcRenderer.invoke('recording:cancel'),
  newRecording: () => ipcRenderer.send('widget:show'),
  revealRecording: (folder) => ipcRenderer.send('recording:reveal', folder),
  resizeWidget: (width, height) => ipcRenderer.send('widget:resize', width, height),
  saveExport: (data, defaultName) => ipcRenderer.invoke('export:save', data, defaultName),
  onRecordingError: (cb) => subscribe<[string]>('recording-error', cb),
  onStopRequested: (cb) => subscribe('stop-requested', cb),
  listRecordings: () => ipcRenderer.invoke('recordings:list'),
  openRecording: (folder) => ipcRenderer.invoke('recording:open', folder),
  openRecordingDialog: () => ipcRenderer.invoke('recording:open-dialog'),
  deleteRecording: (folder) => ipcRenderer.invoke('recording:delete', folder),
  newWindow: () => ipcRenderer.send('editor:new-window')
}

const overlay: OverlayApi = {
  submitArea: (rect) => ipcRenderer.send('area:submit', rect),
  listDisplays: () => ipcRenderer.invoke('displays:list')
}

contextBridge.exposeInMainWorld('recorder', recorder)
contextBridge.exposeInMainWorld('overlay', overlay)

// Editor-window events.
contextBridge.exposeInMainWorld('editorEvents', {
  onRecordingLoaded: (cb: (meta: unknown) => void) => subscribe<[unknown]>('recording-loaded', cb),
  onExportRequested: (cb: () => void) => subscribe('menu:export', cb)
})
