import { app, BrowserWindow, dialog, globalShortcut, ipcMain, Menu, nativeImage, protocol, screen, shell, Tray } from 'electron'
import { execFileSync } from 'child_process'
import { createReadStream, mkdirSync, statSync } from 'fs'
import { writeFile } from 'fs/promises'
import { dirname, extname, join } from 'path'
import { Readable } from 'stream'
import type { AssetKind, CaptureRect, CaptureTarget, ChatMessage, DisplayInfo, NotchProject, OverlayBounds, ProjectDoc, Rect, Transcript, WindowInfo } from '@shared/types'
import { Recorder, deleteRecording, listAudioApps, listRecordings, listWindows, loadRecordingMeta, watchWindows } from './recorder'
import * as ai from './ai'
import * as projects from './projects'
import { buildMenu } from './menu'
import { decideActivation, pointerInNotchRects, shouldShowNotch, type ActivationTrigger } from './activation'

// In dev the process name resolves to "Electron"; force it so the macOS app
// menu (and About panel) reads "Screen Studio Dupe" like the packaged build.
app.setName('Screen Studio Dupe')

const isE2E = process.env.SS_E2E_MODE === '1'
if (isE2E) {
  // Keep projects, recordings, settings, and caches out of the user's real app
  // data. A stable path lets the separate E2E scripts share one test session.
  const root = process.env.SS_E2E_USER_DATA || join(app.getPath('temp'), 'screen-studio-dupe-e2e')
  const videos = join(root, 'videos')
  mkdirSync(videos, { recursive: true })
  app.setPath('userData', root)
  app.setPath('videos', videos)
}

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
  {
    scheme: 'media',
    privileges: { standard: true, secure: true, stream: true, bypassCSP: true, supportFetchAPI: true }
  }
])

const recorder = new Recorder()
/** All open editor windows. The most recently focused one is the "primary". */
const editorWindows = new Set<BrowserWindow>()
let editorWindow: BrowserWindow | null = null
let widgetWindow: BrowserWindow | null = null
let overlayWindows: BrowserWindow[] = []
let pendingArea: ((rect: CaptureRect | null) => void) | null = null
let winpickWindows: BrowserWindow[] = []
let pendingWindowPick: ((win: WindowInfo | null) => void) | null = null
// Stops the live window-geometry stream feeding the picker overlays.
let stopWindowWatch: (() => void) | null = null
// The display each overlay window covers. This is the authoritative origin for
// converting global window frames into overlay-local coordinates — the
// renderer's window.screenX and even getBounds() can disagree with where the
// window actually sits in multi-monitor layouts.
const overlayDisplays = new Map<BrowserWindow, Electron.Display>()
// Held in module scope so the macOS menu-bar item isn't garbage-collected.
let tray: Tray | null = null
// Top-of-screen notch HUD and the latest project snapshot it renders.
let notchWindow: BrowserWindow | null = null
let currentProject: NotchProject | null = null
// The folder of the most recently opened project. Unlike `currentProject`
// (which the editor clears to null when it navigates home or closes), this is
// sticky for the whole session, so re-activating the app after the editor has
// been closed can reopen the last project instead of dropping to empty home.
let lastProjectFolder: string | null = null
// Whether the notch HUD pill is enabled (toggled from the View menu). When
// disabled the window is hidden and stays hidden across recordings.
let notchEnabled = true
// Whether one of our own windows is currently the frontmost app. Driven by
// editor/home window `focus` (→ active) and `did-resign-active` (→ background).
// Keying off window FOCUS rather than app `did-become-active` is deliberate: the
// notch is a non-activating panel, so clicking the pill never focuses an editor
// window — which means pill clicks can't be misread as "the user switched into
// the app" and wrongly hide the notch. Assume active at launch (the app comes up
// frontmost and the initial window focuses).
let appActive = true

/**
 * Reconcile the notch window's visibility with the current state. Visibility is
 * decided by the pure, unit-tested `shouldShowNotch` (see activation.ts) so the
 * one rule can't drift; this only performs the window work. Uses `showInactive`
 * so surfacing the pill never steals focus (which would flip us back to active
 * and immediately hide it again).
 */
function updateNotchVisibility(): void {
  const win = notchWindow
  if (!win || win.isDestroyed()) return
  const show = shouldShowNotch({ isE2E, notchEnabled, isRecording: recorder.isRecording, appActive })
  if (show) {
    if (!win.isVisible()) {
      win.showInactive()
      // Re-assert the level/collection behavior after showing so it floats above
      // other apps and fullscreen Spaces (setting it only pre-show can be lost).
      win.setAlwaysOnTop(true, process.platform === 'darwin' ? 'pop-up-menu' : 'floating')
    }
  } else if (win.isVisible()) {
    win.hide()
  }
}

const preload = join(__dirname, '../preload/index.mjs')

// Dev-only custom Dock icon. In dev the app runs as raw Electron (Dock shows
// the default Electron icon); the packaged build gets its icon from
// build/icon.icns via electron-builder. Setting it once at whenReady can be
// clobbered by the OS applying the default icon a moment later, so we reassert
// it after windows appear and on activate.
const dockIconImage =
  process.platform === 'darwin' ? nativeImage.createFromPath(join(__dirname, '../../build/icon.png')) : null

function applyDockIcon(): void {
  if (process.platform === 'darwin' && !app.isPackaged && dockIconImage && !dockIconImage.isEmpty()) {
    app.dock?.setIcon(dockIconImage)
  }
}

function loadRoute(win: BrowserWindow, hash: string): void {
  if (process.env.ELECTRON_RENDERER_URL) {
    win.loadURL(process.env.ELECTRON_RENDERER_URL + (hash ? `#${hash}` : ''))
  } else {
    win.loadFile(join(__dirname, '../renderer/index.html'), hash ? { hash } : undefined)
  }
}

function createEditorWindow({ show = false }: { show?: boolean } = {}): BrowserWindow {
  // Fill the work area — sandwiched between the macOS menu bar and the Dock —
  // rather than opening a native fullscreen Space. The home screen keeps
  // fullscreen disabled; the renderer re-enables it while a project editor is
  // open (see window:set-fullscreenable).
  const area = screen.getPrimaryDisplay().workArea
  const win = new BrowserWindow({
    x: area.x,
    y: area.y,
    width: area.width,
    height: area.height,
    // Large enough that the editor layout (media panel + preview + inspector +
    // timeline) never collapses into overlapping chrome.
    minWidth: 1160,
    minHeight: 720,
    show: false,
    title: 'Screen Studio Dupe',
    backgroundColor: '#09090a',
    titleBarStyle: 'hidden',
    // Vertically center the traffic lights within the 48px header.
    trafficLightPosition: { x: 20, y: 18 },
    fullscreenable: false,
    // Keep rAF/timers alive when occluded: the playback engine and exporter
    // run on the render loop, and macOS occlusion would freeze them mid-play.
    webPreferences: { preload, sandbox: false, backgroundThrottling: false }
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
  // Track the most recently focused window as the primary target. Focusing any
  // of our windows means the user is working in the app, so tuck the ambient
  // notch pill away. (A pill click can't reach here — the notch is a
  // non-activating panel and never focuses an editor window.)
  win.on('focus', () => {
    editorWindow = win
    appActive = true
    updateNotchVisibility()
  })
  win.on('enter-full-screen', () => win.webContents.send('window:fullscreen-changed', true))
  win.on('leave-full-screen', () => win.webContents.send('window:fullscreen-changed', false))
  win.on('closed', () => {
    editorWindows.delete(win)
    hiddenForRecording.delete(win)
    if (editorWindow === win) editorWindow = [...editorWindows].pop() ?? null
  })
  // Reassert the Dock icon once a window exists — setting it only at startup can
  // be overridden by the OS applying the default icon a beat later.
  win.once('ready-to-show', () => {
    applyDockIcon()
    if (show && !isE2E) {
      win.show()
      win.focus()
    }
  })
  return win
}

/** Ensure there's an editor window to receive a finished recording. */
function ensureEditorWindow(): BrowserWindow {
  if (editorWindow && !editorWindow.isDestroyed()) return editorWindow
  return createEditorWindow()
}

/** The active editor window if one exists (never creates one), preferring the
 * most-recently-focused. Used to route notch actions to an already-open editor. */
function existingEditorWindow(): BrowserWindow | undefined {
  if (editorWindow && !editorWindow.isDestroyed()) return editorWindow
  return [...editorWindows].find((w) => !w.isDestroyed())
}

function anyEditorVisible(): boolean {
  return [...editorWindows].some((w) => !w.isDestroyed() && w.isVisible())
}

/** Editor windows hidden while a capture runs, with the state to restore. */
const hiddenForRecording = new Map<BrowserWindow, { wasFullScreen: boolean }>()

function exitFullScreen(win: BrowserWindow): Promise<void> {
  if (!win.isFullScreen()) return Promise.resolve()
  return new Promise((resolve) => {
    // Don't hang recording start if the transition event never fires.
    const timer = setTimeout(resolve, 1500)
    win.once('leave-full-screen', () => {
      clearTimeout(timer)
      resolve()
    })
    win.setFullScreen(false)
  })
}

/**
 * Hide every visible editor window before capture begins. macOS cannot hide a
 * native-fullscreen window — its Space stays on screen and bleeds into the
 * recording — so fullscreen windows leave fullscreen first and get restored
 * when the recording ends.
 */
async function hideEditorsForRecording(): Promise<void> {
  // The notch HUD floats on top of everything and would otherwise bleed into a
  // display capture; hide it for the duration of the recording.
  if (notchWindow && !notchWindow.isDestroyed()) notchWindow.hide()
  for (const win of editorWindows) {
    if (win.isDestroyed() || !win.isVisible()) continue
    const wasFullScreen = win.isFullScreen()
    if (wasFullScreen) await exitFullScreen(win)
    win.hide()
    hiddenForRecording.set(win, { wasFullScreen })
  }
}

function restoreEditorsAfterRecording(): void {
  for (const [win, state] of hiddenForRecording) {
    if (!win.isDestroyed()) {
      win.show()
      if (state.wasFullScreen) win.setFullScreen(true)
    }
  }
  hiddenForRecording.clear()
  // Restoring the editors brings the app frontmost, so this typically keeps the
  // notch hidden; it reappears only once the app is backgrounded again.
  updateNotchVisibility()
}

/**
 * Enable/disable the notch HUD pill (driven by the View menu checkbox). Hiding
 * keeps the window around so re-enabling is instant; enabling lazily creates the
 * window if it was never spawned (e.g. in a fresh session).
 */
function setNotchEnabled(on: boolean): void {
  notchEnabled = on
  // Keep both menus' checkmarks in sync no matter which one triggered the flip.
  applyApplicationMenu()
  applyTrayMenu()
  if (isE2E) return
  if (on) {
    // Always spin up a fresh window rather than reusing a hidden one. Reusing
    // it left the click-through machinery (the cursor-poll interactivity flag,
    // the ignore-mouse-events state, and the non-activating panel style mask)
    // in a stale state across hide/show, so the pill/panel stopped receiving
    // clicks. A fresh window replays the exact setup that works at startup.
    if (!notchWindow || notchWindow.isDestroyed()) createNotchWindow()
  } else if (notchWindow && !notchWindow.isDestroyed()) {
    // destroy() fires 'closed', which clears the cursor poll and nulls the ref.
    notchWindow.destroy()
  }
}

/** (Re)builds and installs the application (menu-bar) menu. */
function applyApplicationMenu(): void {
  Menu.setApplicationMenu(
    trackNativeMenu(
      buildMenu({
        newRecording: () => showWidget(),
        newWindow: () => createEditorWindow({ show: true }),
        undo: () => editorWindow?.webContents.send('menu:history', 'undo'),
        redo: () => editorWindow?.webContents.send('menu:history', 'redo'),
        clipboard: (action) => editorWindow?.webContents.send('menu:clipboard', action),
        startExport: () => editorWindow?.webContents.send('menu:export'),
        hasEditor: () => anyEditorVisible(),
        isNotchEnabled: () => notchEnabled,
        setNotchEnabled: (value) => setNotchEnabled(value)
      })
    )
  )
}

/** Bottom-center the widget above the Dock for a given content size. */
function widgetBounds(width: number, height: number): { x: number; y: number; width: number; height: number } {
  const area = screen.getPrimaryDisplay().workArea
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + area.height - height - 24),
    width,
    height
  }
}

function positionWidget(win: BrowserWindow): void {
  const [w, h] = win.getSize()
  win.setBounds(widgetBounds(w, h))
}

function createWidgetWindow(): void {
  widgetWindow = new BrowserWindow({
    // Fixed, generously-sized canvas: the island sits at the bottom and its
    // dropdowns render as popovers layered over the empty space above, so no
    // window resize (and no resize flicker) happens when a menu opens. The
    // empty area is made click-through (below) so it doesn't block other apps.
    width: 900,
    height: 640,
    resizable: false,
    frame: false,
    // NSPanel is the macOS window class intended for floating controls. Unlike
    // a normal BrowserWindow it can join and remain above native fullscreen
    // Spaces without activating the app underneath it.
    type: process.platform === 'darwin' ? 'panel' : undefined,
    transparent: true,
    // The island draws its own CSS shadow; the native window shadow would be
    // redundant and gets recomputed on every resize, causing flicker.
    hasShadow: false,
    alwaysOnTop: !isE2E,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    backgroundColor: '#00000000',
    webPreferences: { preload, sandbox: false, backgroundThrottling: false }
  })
  if (!isE2E) {
    widgetWindow.setAlwaysOnTop(true, process.platform === 'darwin' ? 'screen-saver' : 'floating')
    widgetWindow.setVisibleOnAllWorkspaces(true, {
      visibleOnFullScreen: true,
      skipTransformProcessType: process.platform === 'darwin'
    })
  }
  // Start click-through; the renderer flips this on while the pointer is over
  // the island or an open menu (forward:true keeps mousemove flowing so it can
  // detect that). Without this the large transparent canvas would eat clicks
  // meant for apps behind it.
  widgetWindow.setIgnoreMouseEvents(true, { forward: true })
  loadRoute(widgetWindow, 'widget')
  widgetWindow.once('ready-to-show', () => {
    positionWidget(widgetWindow!)
    if (!isE2E) widgetWindow!.show()
  })
  widgetWindow.on('closed', () => {
    widgetWindow = null
  })
}

function showWidget(): void {
  // Entering recording mode should leave only the island on screen: hide the
  // home/editor windows (the ✕ on the island re-shows one via widget:hide).
  // Fullscreen editors are left alone here — macOS can't hide a fullscreen
  // Space cleanly, so those are handled at recording:start instead.
  if (!isE2E) {
    for (const win of editorWindows) {
      if (!win.isDestroyed() && win.isVisible() && !win.isFullScreen()) win.hide()
    }
  }
  if (!widgetWindow) createWidgetWindow()
  else if (!isE2E) {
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

/**
 * One transparent, always-on-top overlay per display (a single window spanning
 * all displays drifts on macOS when scale factors differ — electron#52064).
 * `onClosed` fires for each window as it closes.
 */
function createOverlayWindows(route: string, onClosed: (win: BrowserWindow) => void): BrowserWindow[] {
  return screen.getAllDisplays().map((display, index) => {
    const win = new BrowserWindow({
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
      // Deliver the first click to the page even when the (inactive) overlay
      // isn't the key window — otherwise macOS eats the click just to activate
      // it and the user's window selection never registers.
      acceptFirstMouse: true,
      backgroundColor: '#00000000',
      webPreferences: { preload, sandbox: false }
    })
    win.setAlwaysOnTop(true, 'screen-saver')
    win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true })
    overlayDisplays.set(win, display)
    loadRoute(win, route)
    win.once('ready-to-show', () => {
      win.show()
      // Focus one overlay so its renderer receives key events (Esc to cancel).
      if (index === 0) win.focus()
    })
    win.on('closed', () => {
      overlayDisplays.delete(win)
      onClosed(win)
    })
    return win
  })
}

function closeOverlayWindows(wins: BrowserWindow[]): void {
  for (const win of wins) {
    if (!win.isDestroyed()) win.close()
  }
}

function showAreaOverlay(): Promise<CaptureRect | null> {
  if (isE2E) return Promise.resolve(null)
  if (overlayWindows.length > 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    pendingArea = resolve
    overlayWindows = createOverlayWindows('overlay', (win) => {
      overlayWindows = overlayWindows.filter((w) => w !== win)
      // Resolve null once every overlay is gone and nothing was submitted.
      if (overlayWindows.length === 0 && pendingArea) {
        pendingArea(null)
        pendingArea = null
      }
    })
  })
}

/**
 * Transparent overlays (one per display) that let the user hover over
 * on-screen windows and click one to record. While open, a single long-lived
 * sidecar streams window-geometry updates that are pushed to every overlay, so
 * the highlight tracks moving/opening/closing windows in near real time.
 */
function showWindowPickOverlay(): Promise<WindowInfo | null> {
  if (isE2E) return Promise.resolve(null)
  if (winpickWindows.length > 0) return Promise.resolve(null)
  return new Promise((resolve) => {
    pendingWindowPick = resolve
    const ownPid = process.pid
    stopWindowWatch = watchWindows((wins) => {
      // Normal app windows only (layer 0), and never our own overlays/editor.
      const pickable = wins.filter((w) => w.pid !== ownPid && w.layer === 0)
      for (const win of winpickWindows) {
        if (!win.isDestroyed()) win.webContents.send('winpick:windows', pickable)
      }
    })
    winpickWindows = createOverlayWindows('winpick', (win) => {
      winpickWindows = winpickWindows.filter((w) => w !== win)
      if (winpickWindows.length === 0) {
        stopWindowWatch?.()
        stopWindowWatch = null
        if (pendingWindowPick) {
          pendingWindowPick(null)
          pendingWindowPick = null
        }
      }
    })
  })
}

const MEDIA_MIME: Record<string, string> = {
  '.mp4': 'video/mp4',
  '.m4v': 'video/mp4',
  '.mov': 'video/quicktime',
  '.webm': 'video/webm',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg'
}

/** Serve local files to <video>/<img> with HTTP Range support so seeking works. */
async function handleMediaRequest(request: Request): Promise<Response> {
  const url = new URL(request.url)
  if (url.hostname !== 'local') return new Response('invalid media URL', { status: 400 })
  const filePath = decodeURIComponent(url.pathname)
  const path = filePath.startsWith('/') ? filePath : '/' + filePath
  const size = statSync(path).size
  const range = request.headers.get('range')
  console.log('[media]', request.method, 'range=', range ?? 'none', 'size=', size, 'path=', path)

  let start = 0
  let end = size - 1
  if (range) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(range.trim())
    if (!match || (!match[1] && !match[2])) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
    if (!match[1]) {
      const suffixLength = Math.min(Number(match[2]), size)
      start = size - suffixLength
    } else {
      start = Number(match[1])
      if (match[2]) end = Math.min(Number(match[2]), size - 1)
    }
    if (!Number.isFinite(start) || !Number.isFinite(end) || start < 0 || start >= size || end < start) {
      return new Response(null, { status: 416, headers: { 'Content-Range': `bytes */${size}` } })
    }
  }

  return new Response(fileStream(path, start, end), {
    status: range ? 206 : 200,
    headers: {
      'Content-Type': MEDIA_MIME[extname(path).toLowerCase()] ?? 'application/octet-stream',
      'Content-Length': String(end - start + 1),
      'Accept-Ranges': 'bytes',
      // Never cache: a cached partial response served for a different range
      // makes the demuxer fail instantly with PIPELINE_ERROR_READ.
      'Cache-Control': 'no-store',
      ...(range ? { 'Content-Range': `bytes ${start}-${end}/${size}` } : {})
    }
  })
}

/**
 * Adapt a Node file stream to the web stream expected by protocol.handle().
 * Node's built-in adapter coordinates backpressure and propagates cancellation
 * to the file descriptor without the pause/resume race of a hand-rolled bridge.
 */
function fileStream(path: string, start: number, end: number): ReadableStream<Uint8Array> {
  return Readable.toWeb(createReadStream(path, { start, end })) as ReadableStream<Uint8Array>
}

function sendToWidget(channel: string, ...args: unknown[]): void {
  widgetWindow?.webContents.send(channel, ...args)
}

/**
 * macOS menu-bar (status bar) item. Uses a template image so the system tints
 * the glyph for light/dark menu bars. In dev the images live in build/; the
 * packaged build ships them via extraResources into Contents/Resources.
 */
function createTray(): void {
  if (tray) return
  const base = app.isPackaged ? process.resourcesPath : join(__dirname, '../../build')
  const icon = nativeImage.createFromPath(join(base, 'trayTemplate.png'))
  if (icon.isEmpty()) return
  icon.setTemplateImage(true)
  tray = new Tray(icon)
  tray.setToolTip('Screen Studio Dupe')
  applyTrayMenu()
  // No left-click handler: on macOS a tray with a context menu still emits
  // 'click' when the icon is clicked to open the menu, so a showWidget() here
  // would pop the recorder bar every time you open the tray menu. Start a
  // recording via the menu's "New Recording…" item instead.
}

/**
 * (Re)builds the tray dropdown. Called on creation and whenever the notch toggle
 * flips, so the "Show Notch Pill" checkmark reflects the live state.
 */
function applyTrayMenu(): void {
  if (!tray) return
  tray.setContextMenu(
    trackNativeMenu(
      Menu.buildFromTemplate([
        { label: 'New Recording…', click: () => showWidget() },
        { label: 'New Window', click: () => createEditorWindow({ show: true }) },
        { type: 'separator' },
        {
          label: 'Show Notch Pill',
          type: 'checkbox',
          checked: notchEnabled,
          click: (item) => setNotchEnabled(item.checked)
        },
        { type: 'separator' },
        { label: 'Quit Screen Studio Dupe', role: 'quit' }
      ])
    )
  )
}

// The notch window is sized to fit its content (pill + panels, plus a generous
// transparent shadow margin the renderer bakes in) and recentered at the top of
// the primary display. The shadow margin doesn't block clicks: the window is
// click-through except while the cursor is inside one of the interactive UI
// rects the renderer publishes (see the cursor poll below).
// The defaults match the renderer's fixed content box (fixed width + reserved
// tallest-state height) so the first paint is already correctly sized and
// centered; the renderer still reports its exact size via notch:resize after
// mounting. Keeping the size constant across states (hover, switcher dropdown)
// is deliberate: any resize can make macOS re-clamp this non-activating panel's
// top edge and shift the pill, so the window is sized once for the tallest state.
const NOTCH_DEFAULT_WIDTH = 740
const NOTCH_DEFAULT_HEIGHT = 480

// Window-relative rects of the notch's interactive UI (pill, files panel, open
// dropdown), published by the renderer whenever layout changes.
let notchUiRects: Rect[] = []
let notchInteractive = false
// Timestamp of the last pointer press inside the notch window. Clicking the pill
// can make the app frontmost and fire `did-become-active`/`activate`, which would
// otherwise surface the editor — but the notch must never be treated as a page.
// A recent notch press marks the ensuing activation as notch-originated so the
// activation handler suppresses it (see decideActivation's `notchInteracting`).
let lastNotchInteractionAt = 0
// How long after a notch press an activation is still considered notch-caused.
// The activation fires within a few ms of the press; this is a generous margin
// that stays well under any plausible click-then-Cmd-Tab gap.
const NOTCH_INTERACTION_WINDOW_MS = 500
// True while a native menu (app menu bar or tray) is open. The notch is an
// always-on-top interactive panel over the top-center of the screen, so a menu
// that drops over it would otherwise have its clicks eaten by the notch. While
// a menu is open we force the notch click-through so menu clicks always land.
let nativeMenuOpen = false

/** Toggle whether the notch window captures the mouse, deduped so both the
 * cursor poll and the renderer's live hit-test can drive it without spamming
 * redundant calls or fighting each other (they compute the same truth: is the
 * pointer over an interactive part of the notch). */
function setNotchInteractive(next: boolean): void {
  if (!notchWindow || notchWindow.isDestroyed()) return
  if (next === notchInteractive) return
  notchInteractive = next
  notchWindow.setIgnoreMouseEvents(!next, { forward: true })
}

/** Is the OS cursor currently over one of the notch's interactive UI rects?
 * Screen-coordinate based (like the poll), so it works even while the window is
 * click-through and without any IPC — which makes it a race-free signal for
 * "this (re)activation was caused by clicking the notch" (see runActivation). */
function pointerOverNotchUi(): boolean {
  if (!notchWindow || notchWindow.isDestroyed() || !notchWindow.isVisible()) return false
  const pt = screen.getCursorScreenPoint()
  const wb = notchWindow.getBounds()
  return pointerInNotchRects(pt.x, pt.y, wb.x, wb.y, notchUiRects)
}

/** Attach open/close tracking to a native menu so the notch yields clicks to it. */
function trackNativeMenu(menu: Menu): Menu {
  menu.on('menu-will-show', () => {
    nativeMenuOpen = true
    setNotchInteractive(false)
  })
  menu.on('menu-will-close', () => {
    nativeMenuOpen = false
  })
  return menu
}

// Toggle click-through by polling the cursor against the published UI rects.
// The renderer's live `elementFromPoint` hit-test (notch:set-interactive) is the
// primary, latency-free driver for normal mouse use; this poll is the fallback
// for native file drags, during which no mousemove reaches the window but the
// cursor position still reads, so drags can land on the pill. Both funnel through
// setNotchInteractive (which dedupes the OS call); the renderer re-asserts on
// every move rather than keeping its own dedupe memory, so the two writers can't
// drift out of sync and leave the window click-through under the cursor.
function pollNotchCursor(): void {
  // While a native menu is open, stay click-through so its items (which may drop
  // over the notch) receive the click instead of the notch eating it.
  if (nativeMenuOpen) {
    setNotchInteractive(false)
    return
  }
  if (!notchWindow || notchWindow.isDestroyed() || !notchWindow.isVisible()) return
  setNotchInteractive(pointerOverNotchUi())
}

function positionNotch(width: number, height: number): void {
  if (!notchWindow || notchWindow.isDestroyed()) return
  const area = screen.getPrimaryDisplay().bounds
  notchWindow.setBounds({
    x: Math.round(area.x + (area.width - width) / 2),
    y: area.y,
    width,
    height
  })
}

/**
 * The notch HUD: a frameless, transparent, always-on-top window pinned to the
 * top-center of the primary display (around the MacBook camera notch). It's
 * sized to hug its content so the interactive area is just the pill/panels; the
 * renderer reports its size via `notch:resize`. It surfaces the current
 * project's media files and offers a project switcher.
 */
function createNotchWindow(): void {
  if (notchWindow || isE2E) return
  const area = screen.getPrimaryDisplay().bounds
  notchWindow = new BrowserWindow({
    x: Math.round(area.x + (area.width - NOTCH_DEFAULT_WIDTH) / 2),
    y: area.y,
    width: NOTCH_DEFAULT_WIDTH,
    height: NOTCH_DEFAULT_HEIGHT,
    frame: false,
    transparent: true,
    hasShadow: false,
    resizable: false,
    movable: false,
    alwaysOnTop: true,
    fullscreenable: false,
    maximizable: false,
    minimizable: false,
    skipTaskbar: true,
    // 'panel' applies the non-activating NSPanel style mask at runtime — the
    // only reliable way to float above other apps' native-fullscreen Spaces
    // (a plain always-on-top window is trapped in its own Space). Native file
    // drops still land on the pill because the window sits below the system
    // drag layer (see the always-on-top level note below).
    ...(process.platform === 'darwin' ? { type: 'panel' as const } : {}),
    backgroundColor: '#00000000',
    webPreferences: { preload, sandbox: false, backgroundThrottling: false }
  })
  // 'pop-up-menu' (macOS level 101) floats above the Dock, menu bar, and other
  // apps — but stays BELOW the system drag layer (kCGDraggingWindowLevel=500).
  // That is what makes the pill a valid file-drop target: the window server
  // hit-tests drags against windows under the drag ghost, so a window above
  // level 500 (e.g. 'screen-saver'=1000) can never receive a drop, and the
  // ghost visibly slides underneath it. The collection-behavior options let it
  // join every Space without changing our process type.
  notchWindow.setAlwaysOnTop(true, process.platform === 'darwin' ? 'pop-up-menu' : 'floating')
  notchWindow.setVisibleOnAllWorkspaces(true, {
    visibleOnFullScreen: true,
    skipTransformProcessType: process.platform === 'darwin'
  })
  // Click-through until the cursor poll finds the pointer over the UI, so the
  // shadow margin around the pill/panels never eats clicks meant for apps
  // behind. forward:true keeps mousemove flowing for the renderer's hover UI.
  notchWindow.setIgnoreMouseEvents(true, { forward: true })
  notchInteractive = false
  const cursorPoll = setInterval(pollNotchCursor, 100)
  loadRoute(notchWindow, 'notch')
  notchWindow.once('ready-to-show', () => {
    // Only surfaces if the app isn't frontmost; otherwise it stays created but
    // hidden until we go to the background. (updateNotchVisibility re-asserts the
    // always-on-top level after showing.)
    updateNotchVisibility()
  })
  notchWindow.on('closed', () => {
    clearInterval(cursorPoll)
    notchWindow = null
  })
}

app.whenReady().then(() => {
  if (isE2E && process.platform === 'darwin') {
    app.setActivationPolicy('accessory')
    app.dock?.hide()
  }

  // In dev the app runs as raw Electron, so the Dock shows the default Electron
  // icon; the packaged build gets its icon from build/icon.icns via
  // electron-builder. Set it manually so dev matches the shipped app.
  applyDockIcon()

  // Add the menu-bar (status bar) item. Skipped in E2E, which runs headless.
  if (!isE2E) createTray()

  // The top-of-screen notch HUD (project files). Skipped in E2E.
  if (!isE2E) createNotchWindow()

  protocol.handle('media', async (request) => {
    try {
      return await handleMediaRequest(request)
    } catch (err) {
      console.error('media protocol error', err)
      return new Response('not found', { status: 404 })
    }
  })

  applyApplicationMenu()

  recorder.onError = (message) => {
    globalShortcut.unregister('CommandOrControl+Shift+2')
    restoreEditorsAfterRecording()
    sendToWidget('recording-error', message)
    if (!isE2E) widgetWindow?.show()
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

  ipcMain.handle('audio:list-apps', () => listAudioApps())

  ipcMain.handle('area:select', () => showAreaOverlay())

  ipcMain.handle('window:select', () => showWindowPickOverlay())

  ipcMain.handle('winpick:list', async () => {
    // Exclude our own windows by owning PID. All our BrowserWindows (recorder
    // island, overlay, editor, notch) belong to this process, so filtering on
    // process.pid reliably drops them — the previous media-source-id match
    // could miss a window (e.g. the transparent overlay/island), leaving it in
    // front of the list so the picker hit-tested it instead of the real window.
    const ownPid = process.pid
    // Normal app windows only: layer 0 excludes the Dock, menu bar, and other
    // system chrome that shouldn't be hover-pickable.
    return (await listWindows()).filter((w) => w.pid !== ownPid && w.layer === 0)
  })

  ipcMain.on('winpick:submit', (_e, win: WindowInfo | null) => {
    if (pendingWindowPick) {
      pendingWindowPick(win)
      pendingWindowPick = null
    }
    closeOverlayWindows(winpickWindows)
  })

  ipcMain.on('area:submit', (_e, rect: CaptureRect | null) => {
    if (pendingArea) {
      pendingArea(rect)
      pendingArea = null
    }
    closeOverlayWindows(overlayWindows)
  })

  // Global-screen bounds of the display the calling overlay covers. We return
  // the display bounds we placed the window on (not getBounds()/screenX, which
  // can be wrong in multi-monitor layouts), so the renderer can convert the
  // sidecar's global window frames into overlay-local coordinates exactly.
  ipcMain.handle('overlay:bounds', (e): OverlayBounds => {
    const win = BrowserWindow.fromWebContents(e.sender)
    const display = (win && overlayDisplays.get(win)) ?? screen.getPrimaryDisplay()
    const b = display.bounds
    return { x: b.x, y: b.y, width: b.width, height: b.height, displayId: display.id }
  })

  ipcMain.handle('recording:start', async (_e, target: CaptureTarget) => {
    const exclude = widgetWindow ? windowCgId(widgetWindow) : undefined
    // Hide the editor before frames start flowing so it never appears in the
    // capture (hiding needs to finish first when the window is fullscreen).
    if (!isE2E) await hideEditorsForRecording()
    try {
      await recorder.start(target, target.mode === 'window' ? undefined : exclude)
    } catch (err) {
      restoreEditorsAfterRecording()
      throw err
    }
    if (!isE2E) {
      globalShortcut.register('CommandOrControl+Shift+2', () => sendToWidget('stop-requested'))
    }
  })

  ipcMain.handle('recording:stop', async () => {
    globalShortcut.unregister('CommandOrControl+Shift+2')
    const meta = await recorder.stop()
    widgetWindow?.hide()
    const win = ensureEditorWindow()
    restoreEditorsAfterRecording()
    if (!isE2E) {
      if (win.isMinimized()) win.restore()
      win.show()
      win.focus()
    }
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
    restoreEditorsAfterRecording()
  })

  ipcMain.on('widget:show', () => showWidget())

  ipcMain.on('widget:hide', () => {
    widgetWindow?.hide()
    if (isE2E) return
    // Dismissing the widget should hand the user back their editor.
    if (!anyEditorVisible()) {
      const win = ensureEditorWindow()
      if (win.isMinimized()) win.restore()
      win.show()
    }
  })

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

  ipcMain.handle('window:is-fullscreen', (e) => BrowserWindow.fromWebContents(e.sender)?.isFullScreen() ?? false)

  // The home screen stays sandwiched in the work area (no fullscreen); the
  // project editor may enter a fullscreen Space.
  ipcMain.on('window:set-fullscreenable', (e, allowed: boolean) => {
    const win = BrowserWindow.fromWebContents(e.sender)
    if (!win) return
    if (!allowed && win.isFullScreen()) {
      win.once('leave-full-screen', () => win.setFullScreenable(false))
      win.setFullScreen(false)
      return
    }
    win.setFullScreenable(allowed)
  })

  ipcMain.on('recording:reveal', (_e, folder: string) => {
    if (folder) void shell.openPath(folder)
  })

  ipcMain.on('widget:set-interactive', (_e, interactive: boolean) => {
    // Toggle click-through: interactive while the pointer is over the island or
    // an open menu, click-through everywhere else so the empty canvas doesn't
    // block apps behind it.
    widgetWindow?.setIgnoreMouseEvents(!interactive, { forward: true })
  })

  // --- Notch HUD ------------------------------------------------------------

  ipcMain.on('notch:resize', (_e, width: number, height: number) => {
    if (!Number.isFinite(width) || !Number.isFinite(height)) return
    positionNotch(Math.max(1, Math.ceil(width)), Math.max(1, Math.ceil(height)))
  })

  ipcMain.on('notch:ui-rects', (_e, rects: Rect[]) => {
    notchUiRects = Array.isArray(rects) ? rects : []
    // Re-evaluate immediately so a panel appearing under a stationary cursor
    // becomes clickable without waiting for the next poll tick.
    pollNotchCursor()
  })

  // The renderer hit-tests the live DOM on every forwarded mousemove and reports
  // whether the pointer is over an interactive part of the notch. This is the
  // instant, never-stale path (the rect poll is only the drag-time fallback).
  // Ignored while a native menu is open so its items always get the click.
  ipcMain.on('notch:set-interactive', (_e, interactive: boolean) => {
    if (nativeMenuOpen) return
    setNotchInteractive(!!interactive)
  })

  // The notch reports every pointer press so the activation handler can tell a
  // pill click (which must only drop the switcher) from a genuine Cmd-Tab/Dock
  // return (which must surface the editor).
  ipcMain.on('notch:interacting', () => {
    lastNotchInteractionAt = Date.now()
  })

  ipcMain.handle('notch:get-project', () => currentProject)

  // The editor publishes its current project (or null when closed). Keep the
  // latest snapshot so a freshly-loaded notch window can pull it on mount.
  ipcMain.on('notch:update', (_e, project: NotchProject | null) => {
    currentProject = project
    // Remember the last real project so activate() can reopen it even after the
    // editor is closed and `currentProject` has been reset to null.
    if (project) lastProjectFolder = project.folder
    notchWindow?.webContents.send('notch:project', project)
  })

  ipcMain.on('notch:focus-editor', () => {
    const win = existingEditorWindow()
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
  })

  /** Bring an editor window forward and route it to a target view. */
  const routeEditor = (channel: 'editor:open-project' | 'editor:open-home', folder?: string): void => {
    const win = ensureEditorWindow()
    if (win.isMinimized()) win.restore()
    if (!isE2E) {
      win.show()
      win.focus()
    }
    if (win.webContents.isLoading()) {
      win.webContents.once('did-finish-load', () => win.webContents.send(channel, folder))
    } else {
      win.webContents.send(channel, folder)
    }
  }

  ipcMain.on('notch:open-project', (_e, folder: string) => routeEditor('editor:open-project', folder))

  ipcMain.on('notch:show-home', () => routeEditor('editor:open-home'))

  // Files dropped on the notch pill import into the project the editor already
  // has open — the editor owns the in-memory doc, so it (not the notch) must
  // perform the import or the new assets would be lost on the next save.
  ipcMain.on('notch:import-files', (_e, paths: string[]) => {
    if (!Array.isArray(paths) || paths.length === 0) return
    existingEditorWindow()?.webContents.send('editor:import-files', paths)
  })

  // --- Projects -------------------------------------------------------------

  ipcMain.handle('projects:list', () => projects.listProjects())
  ipcMain.handle('project:create', (_e, options?: { name?: string; recordingFolder?: string }) =>
    projects.createProject(options)
  )
  ipcMain.handle('project:open', (_e, folder: string) => projects.openProject(folder))
  ipcMain.handle('project:open-for-recording', (_e, recordingFolder: string) =>
    projects.openOrCreateForRecording(recordingFolder)
  )
  ipcMain.handle('project:save', (_e, folder: string, doc: ProjectDoc) => projects.saveProject(folder, doc))
  ipcMain.handle('project:delete', (_e, folder: string) => projects.deleteProject(folder))
  ipcMain.handle('project:delete-assets', (_e, folder: string, assetIds: string[]) =>
    projects.deleteProjectAssets(folder, assetIds)
  )
  ipcMain.handle('project:import-files', (_e, folder: string, paths: string[]) =>
    projects.importMediaFiles(folder, paths)
  )
  ipcMain.handle('project:import-clipboard', (_e, folder: string) => projects.importClipboardMedia(folder))
  ipcMain.handle('project:load-recording-asset', async (_e, projectFolder: string, recordingFolder: string) => {
    try {
      return await projects.adoptRecordingAsset(projectFolder, recordingFolder)
    } catch (err) {
      console.error('failed to load recording asset', err)
      return null
    }
  })
  ipcMain.handle('project:save-audio-capture', async (_e, folder: string, data: ArrayBuffer, name?: string) => {
    try {
      return await projects.saveAudioCapture(folder, data, name)
    } catch (err) {
      console.error('failed to save audio capture', err)
      return null
    }
  })
  ipcMain.handle('project:save-transcript', (_e, folder: string, transcript: Transcript) =>
    projects.saveTranscript(folder, transcript)
  )
  ipcMain.handle('project:load-transcript', (_e, folder: string) => projects.loadTranscript(folder))
  ipcMain.handle('project:save-poster', (
    _e,
    asset: { id?: string; kind: AssetKind; source: string; projectFolder?: string },
    data: ArrayBuffer
  ) =>
    projects.savePoster(asset, data)
  )

  // --- AI ---------------------------------------------------------------------

  ipcMain.handle('ai:has-key', () => ai.hasApiKey())
  ipcMain.handle('ai:set-key', (_e, key: string) => ai.setApiKey(key))
  ipcMain.handle('ai:transcribe', (_e, wav: ArrayBuffer) => ai.transcribe(wav))
  ipcMain.handle('ai:chat', (_e, payload: { system: string; messages: ChatMessage[] }) => ai.chat(payload))

  // --- Aux capture (mic/camera companion tracks) ------------------------------

  ipcMain.handle('recording:save-aux', async (_e, name: string, data: ArrayBuffer) => {
    if (name !== 'mic.webm' && name !== 'camera.webm') return false
    const folder = recorder.currentFolder
    if (!folder) return false
    await writeFile(join(folder, name), Buffer.from(data))
    return true
  })

  // Global media paste: grab clipboard media into the active editor's project
  // even when the app isn't focused.
  if (!isE2E) {
    globalShortcut.register('CommandOrControl+Shift+V', () => {
      const win = editorWindow
      if (!win || win.isDestroyed()) return
      win.webContents.send('paste-media')
      win.show()
    })
  }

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
  const initialWindow = createEditorWindow({ show: !isE2E })
  // Bring the app (and the home window) to the foreground on launch — in dev
  // Electron starts behind the terminal and never activates on its own.
  initialWindow.once('ready-to-show', () => {
    if (!isE2E) app.focus({ steal: true })
  })

  // Re-activating the app (Cmd-Tab, Dock click) should surface the editor, not
  // leave the user staring at the desktop with only the always-on-top notch
  // pill. Bring the most-recently-focused editor forward if one exists;
  // otherwise reopen the most recently opened project, falling back to home.
  // Re-activating the app (Cmd-Tab, Dock click) should surface the editor, not
  // leave the user staring at the desktop with only the always-on-top notch
  // pill. The branching lives in the pure, unit-tested `decideActivation`
  // (see src/main/activation.ts + scripts/engine-test.ts) so it can't silently
  // regress — this handler only performs the window work the decision asks for.
  const runActivation = (trigger: ActivationTrigger): void => {
    const action = decideActivation(
      {
        isE2E,
        isRecording: recorder.isRecording,
        widgetVisible: !!widgetWindow && !widgetWindow.isDestroyed() && widgetWindow.isVisible(),
        hasEditorWindow: !!existingEditorWindow(),
        editorFocused: [...editorWindows].some((w) => !w.isDestroyed() && w.isFocused()),
        currentProjectFolder: currentProject?.folder ?? null,
        lastProjectFolder,
        // Two independent signals that this activation came from the notch, so it
        // must NOT surface the editor. The timestamp catches a press even if the
        // cursor has since moved off; the live cursor hit-test is race-free (no
        // dependence on the notch:interacting IPC arriving before this fires).
        notchInteracting:
          Date.now() - lastNotchInteractionAt < NOTCH_INTERACTION_WINDOW_MS || pointerOverNotchUi()
      },
      trigger
    )
    if (action.type === 'none') return
    applyDockIcon()
    // Bring the app to the foreground first, then focus the editor window LAST.
    // Ordering matters for a fullscreen editor: it lives on its own macOS Space,
    // and win.focus() is what makes the OS switch to that Space — so it must be
    // the final call, or app.focus() would leave us on the current Space (with
    // just the pill showing).
    app.focus({ steal: true })
    if (action.type === 'focus-editor') {
      const win = existingEditorWindow()
      if (win) {
        if (win.isMinimized()) win.restore()
        win.show()
        win.focus()
      }
    } else if (action.type === 'open-project') {
      routeEditor('editor:open-project', action.folder)
    } else {
      routeEditor('editor:open-home')
    }
  }

  // `activate` (macOS applicationShouldHandleReopen) only fires on Dock click or
  // reopen *when the app has no ordinary windows* — with the pill on, the app
  // always has a window, so Cmd-Tab never triggers it. `did-become-active` fires
  // on every frontmost transition, so it's the reliable signal. Both funnel
  // through the same decision.
  app.on('activate', () => runActivation('activate'))
  app.on('did-become-active', () => runActivation('did-become-active'))
  // The app dropped to the background (user switched to another app): surface the
  // notch so its project switcher / file drop target is reachable from outside.
  // Hiding is driven by window `focus` instead (see createEditorWindow), which a
  // non-activating pill click can never trigger — so the pill's own dropdown
  // toggles in place without the notch vanishing or the editor being surfaced.
  app.on('did-resign-active', () => {
    appActive = false
    updateNotchVisibility()
  })
})

app.on('will-quit', () => {
  globalShortcut.unregisterAll()
  recorder.kill()
})

app.on('window-all-closed', () => {
  // On macOS the app is a resident tray/menu-bar app: it stays alive with no
  // windows so the notch can be toggled back on (or a recording started) from
  // the tray. Without this, toggling the notch off while it's the only open
  // window would quit the app. Explicit Quit (⌘Q / tray / menu) still works.
  if (process.platform !== 'darwin') app.quit()
})
