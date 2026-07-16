import { spawn, ChildProcess, execFile } from 'child_process'
import { app } from 'electron'
import { createInterface } from 'readline'
import { existsSync } from 'fs'
import { readFile } from 'fs/promises'
import { join } from 'path'
import { promisify } from 'util'
import type { CaptureTarget, RawEvent, RecordingMeta, WindowInfo } from '@shared/types'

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
      stdio: ['pipe', 'pipe', 'pipe']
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

    return {
      videoUrl: 'media://' + encodeURI(join(folder, 'screen.mp4')),
      folder,
      videoWidth: meta.videoWidth,
      videoHeight: meta.videoHeight,
      durationSec: status.duration ?? 0,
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
