import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, protocol, screen } from 'electron'
import { createReadStream, statSync } from 'fs'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import type { CaptureRect, CaptureTarget, DisplayInfo } from '@shared/types'
import { Recorder, listWindows } from './recorder'
import { buildMenu } from './menu'

protocol.registerSchemesAsPrivileged([
  { scheme: 'media', privileges: { standard: false, stream: true, bypassCSP: true, supportFetchAPI: true } }
])

const recorder = new Recorder()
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

function createEditorWindow(): void {
  editorWindow = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 960,
    minHeight: 640,
    show: false,
    title: 'Screen Studio Dupe',
    backgroundColor: '#101014',
    titleBarStyle: 'hiddenInset',
    webPreferences: { preload, sandbox: false }
  })
  loadRoute(editorWindow, '')
  editorWindow.on('closed', () => {
    editorWindow = null
  })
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
 * Streams a byte range of a file. The video decoder aggressively cancels
 * range requests while seeking, so we tie stream teardown to cancellation and
 * swallow the resulting read errors instead of letting them fault the response.
 */
function fileStream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  const nodeStream = createReadStream(path, { start, end })
  return new ReadableStream({
    start(controller) {
      nodeStream.on('data', (chunk) => controller.enqueue(chunk as Uint8Array))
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
      startExport: () => editorWindow?.webContents.send('menu:export'),
      hasEditor: () => editorWindow?.isVisible() ?? false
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
    if (!editorWindow) createEditorWindow()
    editorWindow!.show()
    editorWindow!.focus()
    if (editorWindow!.webContents.isLoading()) {
      editorWindow!.webContents.once('did-finish-load', () =>
        editorWindow!.webContents.send('recording-loaded', meta)
      )
    } else {
      editorWindow!.webContents.send('recording-loaded', meta)
    }
    return meta
  })

  ipcMain.handle('recording:cancel', () => {
    globalShortcut.unregister('CommandOrControl+Shift+2')
    recorder.kill()
  })

  ipcMain.on('widget:show', () => showWidget())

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

  createEditorWindow()
  createWidgetWindow()

  app.on('activate', () => showWidget())
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  recorder.kill()
})

app.on('window-all-closed', () => {
  app.quit()
})
