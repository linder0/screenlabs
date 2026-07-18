import { spawn, ChildProcess, execFile } from 'child_process'
import { app } from 'electron'
import { createInterface } from 'readline'
import { existsSync, statSync } from 'fs'
import { readdir, readFile, rm, writeFile } from 'fs/promises'
import { isAbsolute, join, relative, resolve, sep } from 'path'
import { promisify } from 'util'
import type { AudioApp, CaptureTarget, RawEvent, RecordingInfo, RecordingMeta, WindowInfo } from '@shared/types'

const execFileAsync = promisify(execFile)

interface SidecarStatus {
  status: 'recording' | 'done' | 'error'
  duration?: number
  message?: string
}

function sidecarPath(): string {
  // Packaged: the sidecar ships as an extraResource under Contents/Resources.
  // Dev: it sits next to the source tree (app.getAppPath() is the project root).
  const path = app.isPackaged
    ? join(process.resourcesPath, 'sidecar', 'capture')
    : join(app.getAppPath(), 'sidecar', 'capture')
  if (!existsSync(path)) {
    throw new Error('Capture sidecar not built. Run: npm run build:sidecar')
  }
  return path
}

export async function listWindows(): Promise<WindowInfo[]> {
  // Isolated test runs must never query ScreenCaptureKit because doing so
  // accesses the user's real desktop and may trigger permission prompts.
  if (process.env.SS_E2E_MODE === '1') return []
  try {
    // Bound the wait and SIGKILL on overrun so a wedged query can never leave
    // an orphaned process jamming ScreenCaptureKit for later captures.
    const { stdout } = await execFileAsync(sidecarPath(), ['list-windows'], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 5000,
      killSignal: 'SIGKILL'
    })
    const line = stdout.split('\n').find((l) => l.trim().startsWith('['))
    return line ? (JSON.parse(line) as WindowInfo[]) : []
  } catch (err) {
    console.error('list-windows failed', err)
    return []
  }
}

/**
 * Stream the on-screen window list from a single long-lived sidecar process.
 * `onList` fires whenever the set of windows changes (position, z-order, open,
 * close). Returns a stop function that terminates the watcher. This avoids
 * respawning a process — and re-running ScreenCaptureKit — on every refresh,
 * so the picker updates at UI rate.
 */
export function watchWindows(onList: (wins: WindowInfo[]) => void): () => void {
  if (process.env.SS_E2E_MODE === '1') return () => {}
  let child: ChildProcess
  try {
    child = spawn(sidecarPath(), ['watch-windows'], { stdio: ['pipe', 'pipe', 'pipe'] })
  } catch (err) {
    console.error('watch-windows failed to start', err)
    return () => {}
  }
  const rl = createInterface({ input: child.stdout! })
  rl.on('line', (line) => {
    if (!line.trim().startsWith('[')) return
    try {
      onList(JSON.parse(line) as WindowInfo[])
    } catch {
      // Ignore malformed lines.
    }
  })
  child.stderr!.on('data', (d: Buffer) => console.error('[watch-windows]', d.toString().trim()))
  return () => {
    try {
      child.stdin?.write('stop\n')
    } catch {
      // stdin may already be closed.
    }
    child.kill('SIGTERM')
  }
}

export async function listAudioApps(): Promise<AudioApp[]> {
  if (process.env.SS_E2E_MODE === '1') return []
  try {
    const { stdout } = await execFileAsync(sidecarPath(), ['list-apps'], {
      maxBuffer: 8 * 1024 * 1024,
      timeout: 5000,
      killSignal: 'SIGKILL'
    })
    const line = stdout.split('\n').find((l) => l.trim().startsWith('['))
    return line ? (JSON.parse(line) as AudioApp[]) : []
  } catch (err) {
    console.error('list-apps failed', err)
    return []
  }
}

/** Persisted alongside each recording so we can restore it without the sidecar. */
interface StoredMeta {
  name: string
  createdAt: number
  videoWidth: number
  videoHeight: number
  durationSec: number
  hasAudio: boolean
}

export function recordingsDir(): string {
  return join(app.getPath('userData'), 'recordings')
}

/** Temporary capture output; successful recordings are moved into a project. */
export function captureStagingDir(): string {
  return join(app.getPath('userData'), 'capture-staging')
}

/** Human-friendly default like "Recording Jul 15, 7:41 PM". */
function defaultRecordingName(ms: number = Date.now()): string {
  const d = new Date(ms)
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `Recording ${date}, ${time}`
}

function videoUrlFor(folder: string): string {
  return 'media://local' + encodeURI(join(folder, 'screen.mp4'))
}

/** media:// URL of the cached poster thumbnail, when one has been generated. */
export function posterUrlFor(folder: string): string | null {
  const path = join(folder, 'poster.jpg')
  return existsSync(path) ? 'media://local' + encodeURI(path) : null
}

function parseEvents(raw: string): RawEvent[] {
  return raw
    .split('\n')
    .filter((l) => l.trim().length > 0)
    .map((l) => JSON.parse(l))
}

/** Reconstruct full editor metadata (including events) from a saved folder. */
export async function loadRecordingMeta(folder: string): Promise<RecordingMeta> {
  const events = parseEvents(await readFile(join(folder, 'events.jsonl'), 'utf8'))
  const metaEvent = events.find((e) => e.type === 'meta')
  if (!metaEvent || metaEvent.type !== 'meta') {
    throw new Error('Recording has no metadata (no frames captured?)')
  }

  let videoWidth = metaEvent.videoWidth
  let videoHeight = metaEvent.videoHeight
  let hasAudio = metaEvent.hasAudio ?? false
  // Fall back to the last timestamped event if no meta.json duration exists.
  let durationSec = events.reduce(
    (max, e) => ('t' in e && typeof e.t === 'number' ? Math.max(max, e.t) : max),
    0
  )

  try {
    const stored = JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')) as Partial<StoredMeta>
    if (stored.videoWidth) videoWidth = stored.videoWidth
    if (stored.videoHeight) videoHeight = stored.videoHeight
    if (typeof stored.hasAudio === 'boolean') hasAudio = stored.hasAudio
    if (stored.durationSec) durationSec = stored.durationSec
  } catch {
    // No sidecar metadata persisted (older recording); fall back to derived values.
  }

  return { videoUrl: videoUrlFor(folder), folder, videoWidth, videoHeight, durationSec, hasAudio, events }
}

/** Summaries of every saved recording, newest first, for the home screen. */
export async function listRecordings(): Promise<RecordingInfo[]> {
  const dir = recordingsDir()
  let entries
  try {
    entries = await readdir(dir, { withFileTypes: true })
  } catch {
    return []
  }

  const infos: RecordingInfo[] = []
  for (const entry of entries) {
    if (!entry.isDirectory()) continue
    const folder = join(dir, entry.name)
    if (!existsSync(join(folder, 'screen.mp4'))) continue

    let stored: Partial<StoredMeta> = {}
    try {
      stored = JSON.parse(await readFile(join(folder, 'meta.json'), 'utf8')) as Partial<StoredMeta>
    } catch {
      // Older recording without meta.json — fill in from filesystem below.
    }

    // Older recordings have no meta.json: derive the timestamp from the
    // "rec-<epochMillis>" folder name (falling back to the folder mtime).
    const stamp = Number(entry.name.replace(/^rec-/, ''))
    const createdAt = stored.createdAt ?? (Number.isFinite(stamp) ? stamp : statSync(folder).mtimeMs)
    infos.push({
      folder,
      name: stored.name ?? defaultRecordingName(createdAt),
      createdAt,
      videoWidth: stored.videoWidth ?? 0,
      videoHeight: stored.videoHeight ?? 0,
      durationSec: stored.durationSec ?? 0,
      hasAudio: stored.hasAudio ?? false,
      videoUrl: videoUrlFor(folder),
      posterUrl: posterUrlFor(folder)
    })
  }

  infos.sort((a, b) => b.createdAt - a.createdAt)
  return infos
}

/** Delete a saved recording. Refuses paths outside the recordings directory. */
export async function deleteRecording(folder: string): Promise<boolean> {
  const root = resolve(recordingsDir())
  const rel = relative(root, resolve(folder))
  const inside = rel !== '' && !rel.startsWith(`..${sep}`) && rel !== '..' && !isAbsolute(rel)
  if (!inside) return false
  await rm(folder, { recursive: true, force: true })
  return true
}

function buildArgs(folder: string, target: CaptureTarget, excludeWindowId?: number): string[] {
  // The synthetic sidecar path writes a valid MP4 without touching the display,
  // cursor, keyboard, microphone, or system audio.
  if (process.env.SS_E2E_MODE === '1') return [folder, 'synthetic']
  const exclude = excludeWindowId != null ? [String(excludeWindowId)] : []
  switch (target.mode) {
    case 'window':
      if (target.windowId == null) throw new Error('window capture requires a window')
      return [folder, 'window', String(target.windowId)]
    case 'area': {
      const r = target.rect
      if (!r) throw new Error('area capture requires a region')
      return [folder, 'area', String(r.displayId), String(Math.round(r.x)), String(Math.round(r.y)),
        String(Math.round(r.width)), String(Math.round(r.height)), ...exclude]
    }
    case 'display':
    default:
      if (target.displayId == null) throw new Error('display capture requires a display')
      return [folder, 'display', String(target.displayId), ...exclude]
  }
}

export class Recorder {
  private child: ChildProcess | null = null
  private folder: string | null = null
  private statusListeners: Array<(s: SidecarStatus) => void> = []
  onError: ((message: string) => void) | null = null

  get isRecording(): boolean {
    return this.child !== null
  }

  /** Folder of the in-progress (or just-stopped) recording, for aux captures. */
  get currentFolder(): string | null {
    return this.folder
  }

  async start(target: CaptureTarget, excludeWindowId?: number): Promise<void> {
    if (this.child) throw new Error('Already recording')
    const folder = join(captureStagingDir(), `rec-${Date.now()}`)
    this.folder = folder

    // Audio is captured when "all system audio" is on, or when specific apps are
    // chosen. An empty CAPTURE_AUDIO_APPS with audio enabled means "all apps".
    const audioApps = target.systemAudio ? [] : (target.audioApps ?? [])
    const audioEnabled = target.systemAudio || audioApps.length > 0
    const child = spawn(sidecarPath(), buildArgs(folder, target, excludeWindowId), {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        CAPTURE_SYSTEM_AUDIO: audioEnabled ? '1' : '0',
        CAPTURE_AUDIO_APPS: audioApps.join(',')
      }
    })
    this.child = child

    const rl = createInterface({ input: child.stdout! })
    rl.on('line', (line) => {
      let parsed: SidecarStatus
      try {
        parsed = JSON.parse(line)
      } catch {
        return
      }
      this.statusListeners.forEach((cb) => cb(parsed))
      if (parsed.status === 'error') {
        this.onError?.(parsed.message ?? 'unknown capture error')
        this.child = null
      }
    })
    // Keep the tail of stderr so a failed/hung start can report why.
    let stderrTail = ''
    child.stderr!.on('data', (d: Buffer) => {
      const text = d.toString()
      stderrTail = (stderrTail + text).slice(-2000)
      console.error('[sidecar]', text.trim())
    })
    child.on('exit', () => {
      if (this.child === child) this.child = null
    })

    try {
      await this.waitForStatus('recording', 15000)
    } catch (err) {
      // A hung or failed sidecar must be torn down, otherwise `this.child`
      // stays set and every later start throws "Already recording" until the
      // app is restarted. Kill it and reset so the next attempt is clean.
      try {
        child.kill('SIGKILL')
      } catch {
        // Already gone.
      }
      if (this.child === child) this.child = null
      this.folder = null
      const detail = stderrTail.trim()
      const message = err instanceof Error ? err.message : String(err)
      throw new Error(detail ? `${message}\n${detail}` : message)
    }
  }

  async stop(): Promise<RecordingMeta> {
    const child = this.child
    const folder = this.folder
    if (!child || !folder) throw new Error('Not recording')

    const done = this.waitForStatus('done', 30000)
    child.stdin!.write('stop\n')
    const status = await done
    this.child = null

    const eventsRaw = await readFile(join(folder, 'events.jsonl'), 'utf8')
    const events: RawEvent[] = eventsRaw
      .split('\n')
      .filter((l) => l.trim().length > 0)
      .map((l) => JSON.parse(l))

    const meta = events.find((e) => e.type === 'meta')
    if (!meta || meta.type !== 'meta') throw new Error('Recording has no metadata (no frames captured?)')

    const durationSec = status.duration ?? 0
    const hasAudio = meta.hasAudio ?? false

    const stored: StoredMeta = {
      name: defaultRecordingName(),
      createdAt: Date.now(),
      videoWidth: meta.videoWidth,
      videoHeight: meta.videoHeight,
      durationSec,
      hasAudio
    }
    // Persist a summary so the home screen can list this recording later.
    await writeFile(join(folder, 'meta.json'), JSON.stringify(stored, null, 2)).catch(() => {})

    return {
      videoUrl: videoUrlFor(folder),
      folder,
      videoWidth: meta.videoWidth,
      videoHeight: meta.videoHeight,
      durationSec,
      hasAudio,
      events
    }
  }

  kill(): void {
    this.child?.kill('SIGTERM')
    this.child = null
  }

  private waitForStatus(wanted: string, timeoutMs: number): Promise<SidecarStatus> {
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        cleanup()
        reject(new Error(`Timed out waiting for capture "${wanted}" (check Screen Recording permission)`))
      }, timeoutMs)
      const listener = (s: SidecarStatus): void => {
        if (s.status === wanted) {
          cleanup()
          resolve(s)
        } else if (s.status === 'error') {
          cleanup()
          reject(new Error(s.message ?? 'capture error'))
        }
      }
      const cleanup = (): void => {
        clearTimeout(timer)
        this.statusListeners = this.statusListeners.filter((l) => l !== listener)
      }
      this.statusListeners.push(listener)
    })
  }
}
