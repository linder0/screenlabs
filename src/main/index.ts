import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, protocol, screen, shell } from 'electron'
import { execFileSync } from 'child_process'
import { createReadStream, statSync } from 'fs'
import { writeFile } from 'fs/promises'
import { dirname, join } from 'path'
import type { CaptureRect, CaptureTarget, DisplayInfo } from '@shared/types'
import { Recorder, deleteRecording, listRecordings, listWindows, loadRecordingMeta } from './recorder'
import { buildMenu } from './menu'

// In dev the process name resolves to "Electron"; force it so the macOS app
// menu (and About panel) reads "Screen Studio Dupe" like the packaged build.
app.setName('Screen Studio Dupe')

/**
 * macOS reports whether it's running under a hypervisor via this sysctl. Inside
 * a VM, Chromium's GPU-accelerated video decode is flaky and the GPU process
 * crashes mid-load — which surfaces as "Could not load the recording" even for
 * perfectly valid files. Detect that so we can fall back to software rendering.
 */
function isVirtualMachine(): boolean {
  if (process.platform !== 'darwin') return false
  try {
    return execFileSync('sysctl', ['-n', 'kern.hv_vmm_present'], { encoding: 'utf8' }).trim() === '1'
  } catch {
    return false
  }
}

// Disable hardware acceleration in environments where the GPU process is
// unreliable (VMs), or when explicitly forced via SS_DISABLE_GPU=1. Real
// hardware keeps GPU acceleration for fast canvas compositing/export. This must
// run before `app.whenReady()`.
if (process.env.SS_DISABLE_GPU === '1' || isVirtualMachine()) {
  app.disableHardwareAcceleration()
}

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: false, stream: true, bypassCSP: true, supportFetchAPI: true } }
])

const recorder = new Recorder()
/** All open editor windows. The most recently focused one is the "primary". */
const editorWindows = new Set<BrowserWindow>()
let editorWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let overlayWindow: BrowserWindow | null = null
let pendingArea: ((rect: CaptureRect | null) => void) | null = null

const preload = join(__dirname, '../preload/index.mjs')

function loadRoute(win: BrowserWindow, hash: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''))
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
}

function createEditorWindow({ show = false }: { show?: boolean } = {}): BrowserWindow {
  const win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Screen Studio Dupe',
    backgroundColor: '#09090a',
    titleBarStyle: 'hidden',
    // Vertically center the traffic lights within the taller (60px) header.
    trafficLightPosition: { x: 20, y: 23 },
    // No native fullscreen — the green button just zooms the window so content
    // fills the screen while keeping our header + bottom bar.
    fullscreenable: false,
    webPreferences: { preload, sandbox: false }
  })
  loadRoute(win, '')
  // Dev-only: surface renderer console output in the terminal so we can see
  // media/video diagnostics without opening DevTools.
  if (!app.isPackaged) {
    win.webContents.on('console-message', (_e, _level, message) => {
      if (message.startsWith('[video]') || message.startsWith('[media]')) {
        console.log('[renderer]', message)
      }
    })
  }
  editorWindows.add(win)
  editorWindow = win
  // Track the most recently focused window as the primary target.
  win.on('focus', () => {
    editorWindow = win
  })
  win.on('closed', () => {
    editorWindows.delete(win)
    if (editorWindow === win) editorWindow = [...editorWindows].pop() ?? null
  })
  if (show) win.once('ready-to-show', () => win.show())
  return win
}

/** Ensure there's an editor window to receive a finished recording. */
function ensureEditorWindow(): BrowserWindow {
  if (editorWindow && !editorWindow.isDestroyed()) return editorWindow
  return createEditorWindow()
}

function anyEditorVisible(): boolean {
  return [...editorWindows].some((w) => !w.isDestroyed() && w.isVisible())
}

function positionWidget(win: BrowserWindow): void {
  const area = screen.getPrimaryDisplay().workArea
  const [w, h] = win.getSize()
  win.setPosition(Math.round(area.x + (area.width - w) / 2), Math.round(area.y + area.height - h - 24))
}

function createWidgetWindow(): void {
  widgetWindow = new BrowserWindow({
    width: 720,
    height: 72,
    resizable: false,
    frame: false,
    transparent: true,
    hasShadow: true,
    alwaysOnTop: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: { preload, sandbox: false }
  })
  widgetWindow.setAlwaysOnTop(true, 'floating')
  widgetWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
  loadRoute(widgetWindow, 'widget')
  widgetWindow.once('ready-to-show', () => {
    positionWidget(widgetWindow!)
    widgetWindow!.show()
  })
  widgetWindow.on('closed', () => {
    widgetWindow = null
  })
}

function showWidget(): void {
  if (!widgetWindow) createWidgetWindow()
  else {
    widgetWindow.show()
    widgetWindow.focus()
  }
}

/** Numeric CGWindowID of a BrowserWindow, for excluding it from capture. */
function windowCgId(win: BrowserWindow): number | undefined {
  try {
    const parts = win.getMediaSourceId().split(':')
    const id = parseInt(parts[1], 10)
    return Number.isFinite(id) ? id : undefined
  } catch {
    return undefined
  }
}

function showAreaOverlay(): Promise<CaptureRect | null> {
  return new Promise((resolve) => {
    pendingArea = resolve
    const display = screen.getPrimaryDisplay()
    overlayWindow = new BrowserWindow({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      hasShadow: false,
      alwaysOnTop: true,
      enableLargerThanScreen: true,
      skipTaskbar: true,
      backgroundColor: '#00000000',
      webPreferences: { preload, sandbox: false }
    })
    overlayWindow.setAlwaysOnTop(true, 'screen-saver')
    overlayWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    loadRoute(overlayWindow, 'overlay')
    overlayWindow.once('ready-to-show', () => overlayWindow?.show())
    overlayWindow.on('closed', () => {
      overlayWindow = null
      if (pendingArea) {
        pendingArea(null)
        pendingArea = null
      }
    })
  })
}

/** Serve local files to <video> with HTTP Range support so seeking works. */
function handleMediaRequest(request: Request): Response {
  const filePath = decodeURIComponent(new URL(request.url).pathname || request.url.slice('media://'.length))
  const path = filePath.startsWith('/') ? filePath : '/' + filePath
  const size = statSync(path).size
  const range = request.headers.get('range')
  console.log('[media]', request.method, 'range=', range ?? 'none', 'size=', size, 'path=', path)

  const start = range ? parseInt(/bytes=(\d+)-/.exec(range)?.[1] ?? '0', 10) : 0
  const endMatch = range ? /bytes=\d+-(\d+)/.exec(range)?.[1] : undefined
  const end = endMatch ? parseInt(endMatch, 10) : size - 1

  return new Response(fileStream(path, start, end), {
    status: range ? 206 : 200,
    headers: {
      'Content-Type': 'video/mp4',
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    }
  })
}

/**
 * Streams a byte range of a file with backpressure.
 *
 * Reads pause once the consumer's queue is full and resume on `pull()`, so a
 * single <video> only buffers a chunk or two at a time. This matters because
 * EditorHome mounts one <video> per recording, so many `media://` streams open
 * at once; without backpressure each one would buffer its whole range into
 * memory, and under that load streams fault with PIPELINE_ERROR_READ (the
 * video element reports "FFmpegDemuxer: data source error").
 *
 * The decoder also aggressively cancels range requests while seeking, so we tie
 * stream teardown to cancellation and swallow the resulting read errors instead
 * of letting them fault the response.
 */
function fileStream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(path, { start, end })
  return new ReadableStream({
    start(controller) {
      nodeStream.on('data', (chunk) => {
        controller.enqueue(chunk as Uint8Array)
        if ((controller.desiredSize ?? 1) <= 0) nodeStream.pause()
      })
      nodeStream.on('end', () => controller.close())
      nodeStream.on('error', (err) => {
        if ((err as NodeJS.ErrnoException).code === 'ERR_STREAM_PREMATURE_CLOSE') return
        try {
          controller.error(err)
        } catch {
          // Controller already closed by a cancel(); nothing to do.
        }
      })
    },
    pull() {
      nodeStream.resume()
    },
    cancel() {
      nodeStream.destroy()
    }
  })
}

function sendToWidget(channel: string, ...args: unknown[]): void {
  widgetWindow?.webContents.send(channel, ...args)
}

app.whenReady().then(() => {
  protocol.handle('media', (request) => {
    try {
      return handleMediaRequest(request)
    } catch (err) {
      console.error('media protocol error', err)
      return new Response('not found', { status: 404 })
    }
  })

  Menu.setApplicationMenu(
    buildMenu({
      newRecording: () => showWidget(),
      newWindow: () => createEditorWindow({ show: true }),
      startExport: () => editorWindow?.webContents.send('menu:export'),
      hasEditor: () => anyEditorVisible()
    })
  )

  recorder.onError = (message) => {
    sendToWidget('recording-error', message)
    widgetWindow?.show()
  }

  ipcMain.handle('displays:list', (): DisplayInfo[] => {
    const primaryId = screen.getPrimaryDisplay().id
    return screen.getAllDisplays().map((d, i) => ({
      id: d.id,
      label: d.label || `Display ${i + 1}`,
      width: d.size.width,
      height: d.size.height,
      isPrimary: d.id === primaryId
    }))
  })

  ipcMain.handle('windows:list', () => listWindows())

  ipcMain.handle('area:select', () => showAreaOverlay())

  ipcMain.on('area:submit', (_e, rect: CaptureRect | null) => {
    if (pendingArea) {
      pendingArea(rect)
      pendingArea = null
    }
    overlayWindow?.close()
  })

  ipcMain.handle('recording:start', async (_e, target: CaptureTarget) => {
    const exclude = widgetWindow ? windowCgId(widgetWindow) : undefined
    await recorder.start(target, target.mode === 'window' ? undefined : exclude)
    editorWindow?.hide()
    globalShortcut.register('CommandOrControl+Shift+2', () => sendToWidget('stop-requested'))
  })

  ipcMain.handle('recording:stop', async () => {
    globalShortcut.unregister('CommandOrControl+Shift+2')
    const meta = await recorder.stop()
    widgetWindow?.hide()
    const win = ensureEditorWindow()
    win.show()
    win.focus()
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => win.webContents.send('recording-loaded', meta))
    } else {
      win.webContents.send('recording-loaded', meta)
    }
    return meta
  })

  ipcMain.handle('recording:cancel', () => {
    globalShortcut.unregister('CommandOrControl+Shift+2')
    recorder.kill()
  })

  ipcMain.on('widget:show', () => showWidget())

  ipcMain.handle('recordings:list', () => listRecordings())

  ipcMain.handle('recording:open', async (_e, folder: string) => {
    try {
      return await loadRecordingMeta(folder)
    } catch (err) {
      console.error('failed to open recording', err)
      return null
    }
  })

  ipcMain.handle('recording:open-dialog', async (e) => {
    const win = BrowserWindow.fromWebContents(e.sender) ?? ensureEditorWindow()
    const { canceled, filePaths } = await dialog.showOpenDialog(win, {
      title: 'Open Recording',
      buttonLabel: 'Open',
      properties: ['openFile', 'openDirectory'],
      filters: [{ name: 'Recording', extensions: ['mp4'] }]
    })
    if (canceled || filePaths.length === 0) return null
    // Accept either the recording folder or its screen.mp4 file.
    const folder = filePaths[0].endsWith('.mp4') ? dirname(filePaths[0]) : filePaths[0]
    try {
      return await loadRecordingMeta(folder)
    } catch (err) {
      console.error('failed to open recording', err)
      return null
    }
  })

  ipcMain.handle('recording:delete', (_e, folder: string) => deleteRecording(folder))

  ipcMain.on('editor:new-window', () => {
    createEditorWindow({ show: true })
  })

  ipcMain.on('recording:reveal', (_e, folder: string) => {
    if (folder) void shell.openPath(folder)
  })

  ipcMain.on('widget:resize', (_e, width: number, height: number) => {
    if (!widgetWindow) return
    widgetWindow.setSize(Math.round(width), Math.round(height))
    positionWidget(widgetWindow)
  })

  ipcMain.handle('export:save', async (_e, data: ArrayBuffer, defaultName: string) => {
    const win = editorWindow ?? BrowserWindow.getFocusedWindow()
    if (!win) return null
    const { canceled, filePath } = await dialog.showSaveDialog(win, {
      defaultPath: join(app.getPath('desktop'), defaultName),
      filters: [{ name: 'MP4 Video', extensions: ['mp4'] }]
    })
    if (canceled || !filePath) return null
    await writeFile(filePath, Buffer.from(data))
    return filePath
  })

  // Launch onto the home/start screen; the recorder widget appears on demand.
  createEditorWindow({ show: true })

  app.on('activate', () => {
    if (editorWindows.size === 0) createEditorWindow({ show: true })
    else editorWindow?.show()
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  recorder.kill()
})

app.on('window-all-closed', () => {
  app.quit()
})
