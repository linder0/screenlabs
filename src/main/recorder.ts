import { spawn, ChildProcess, execFile } from 'child_process'
import { app } from 'electron'
import { createInterface } from 'readline'
import { existsSync, statSync } from 'fs'
import { readdir, readFile, rm, writeFile } from 'fs/promises'
import { join } from 'path'
import { promisify } from 'util'
import type { CaptureTarget, RawEvent, RecordingInfo, RecordingMeta, WindowInfo } from '@shared/types'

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
  try {
    const { stdout } = await execFileAsync(sidecarPath(), ['list-windows'], { maxBuffer: 8 * 1024 * 1024 })
    const line = stdout.split('\n').find((l) => l.trim().startsWith('['))
    return line ? (JSON.parse(line) as WindowInfo[]) : []
  } catch (err) {
    console.error('list-windows failed', err)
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

/** Human-friendly default like "Recording Jul 15, 7:41 PM". */
function defaultRecordingName(ms: number = Date.now()): string {
  const d = new Date(ms)
  const date = d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })
  const time = d.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' })
  return `Recording ${date}, ${time}`
}

function videoUrlFor(folder: string): string {
  return 'media://' + encodeURI(join(folder, 'screen.mp4'))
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
      videoUrl: videoUrlFor(folder)
    })
  }

  infos.sort((a, b) => b.createdAt - a.createdAt)
  return infos
}

/** Delete a saved recording. Refuses paths outside the recordings directory. */
export async function deleteRecording(folder: string): Promise<boolean> {
  if (!folder.startsWith(recordingsDir())) return false
  await rm(folder, { recursive: true, force: true })
  return true
}

function buildArgs(folder: string, target: CaptureTarget, excludeWindowId?: number): string[] {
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

  async start(target: CaptureTarget, excludeWindowId?: number): Promise<void> {
    if (this.child) throw new Error('Already recording')
    const folder = join(app.getPath('userData'), 'recordings', `rec-${Date.now()}`)
    this.folder = folder

    const child = spawn(sidecarPath(), buildArgs(folder, target, excludeWindowId), {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: { ...process.env, CAPTURE_SYSTEM_AUDIO: target.systemAudio ? '1' : '0' }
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
    child.stderr!.on('data', (d: Buffer) => console.error('[sidecar]', d.toString().trim()))
    child.on('exit', () => {
      if (this.child === child) this.child = null
    })

    await this.waitForStatus('recording', 15000)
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
