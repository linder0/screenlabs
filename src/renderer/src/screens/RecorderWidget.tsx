import { useEffect, useRef, useState } from 'react'
import type { AudioApp, CaptureTarget, DisplayInfo } from '@shared/types'
import {
  AreaIcon,
  AudioIcon,
  CameraIcon,
  DeviceIcon,
  DisplayIcon,
  GearIcon,
  MicIcon,
  WindowIcon
} from '@/components/icons'
import WidgetCountdown from './widget/WidgetCountdown'
import RecordingControl from './widget/RecordingControl'
import { WidgetMenu, WidgetMenuItem, WidgetMenuSeparator } from './widget/WidgetMenu'
import { WIDGET_BASE, WIDGET_GLASS } from './widget/chrome'
import { cn } from '@/ui'

type Phase = 'idle' | 'countdown' | 'recording' | 'starting'
type MenuKind = 'display' | 'device' | 'camera' | 'mic' | 'audio' | 'settings'

interface AvDevice {
  id: string
  label: string
}

/**
 * Enumerate cameras or microphones. Device labels are empty until the user
 * grants permission, so a silent one-shot getUserMedia unlocks them.
 */
async function listMediaDevices(kind: 'videoinput' | 'audioinput'): Promise<AvDevice[]> {
  const pick = (list: MediaDeviceInfo[]): MediaDeviceInfo[] => list.filter((d) => d.kind === kind)
  let devices = pick(await navigator.mediaDevices.enumerateDevices())
  if (devices.length > 0 && devices.some((d) => !d.label)) {
    try {
      const stream = await navigator.mediaDevices.getUserMedia(
        kind === 'videoinput' ? { video: true } : { audio: true }
      )
      stream.getTracks().forEach((t) => t.stop())
      devices = pick(await navigator.mediaDevices.enumerateDevices())
    } catch {
      // Permission denied: fall through with generic labels.
    }
  }
  return devices.map((d, i) => ({
    id: d.deviceId,
    label: d.label || `${kind === 'videoinput' ? 'Camera' : 'Microphone'} ${i + 1}`
  }))
}

const COUNTDOWN_KEY = 'widget.countdownSecs'
const COUNTDOWN_CHOICES = [0, 3, 5, 10]

function loadCountdownSecs(): number {
  const raw = localStorage.getItem(COUNTDOWN_KEY)
  if (raw === null) return 3
  const v = Number(raw)
  return COUNTDOWN_CHOICES.includes(v) ? v : 3
}

function loadBool(key: string, fallback: boolean): boolean {
  const v = localStorage.getItem(key)
  return v === null ? fallback : v === '1'
}

/** Icon-over-label source mode button (Display / Window / Area / Device). */
function ModeButton({
  icon,
  label,
  active = false,
  onClick,
  title,
  refCb
}: {
  icon: React.ReactNode
  label: string
  active?: boolean
  onClick: () => void
  title: string
  refCb?: (el: HTMLButtonElement | null) => void
}): React.JSX.Element {
  return (
    <button
      ref={refCb}
      type="button"
      className={cn(
        'flex h-[54px] w-[62px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-none text-[10.5px] font-medium transition-[background-color,color] duration-150',
        active
          ? 'bg-white text-[#151419] shadow-[0_2px_10px_rgba(0,0,0,0.28)]'
          : 'bg-transparent text-fg-dim hover:bg-white/[0.07] hover:text-fg'
      )}
      onClick={onClick}
      aria-pressed={active}
      title={title}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}

/**
 * Capture-input tile (camera / mic / system audio / settings): an icon over a
 * label, matching the source-mode buttons. When `off`, a diagonal slash is drawn
 * across the icon.
 */
function AvTile({
  icon,
  label,
  off = false,
  open = false,
  toggle = false,
  onClick,
  title,
  refCb
}: {
  icon: React.ReactNode
  label: string
  off?: boolean
  open?: boolean
  toggle?: boolean
  onClick: () => void
  title: string
  refCb?: (el: HTMLButtonElement | null) => void
}): React.JSX.Element {
  return (
    <button
      ref={refCb}
      type="button"
      className={cn(
        'relative flex h-[54px] w-[62px] cursor-pointer flex-col items-center justify-center gap-1 rounded-[10px] border-none text-[10.5px] font-medium transition-[background-color,color] duration-150',
        open
          ? 'bg-white/[0.1] text-fg'
          : off
            ? 'bg-transparent text-fg-dim hover:bg-white/[0.07] hover:text-fg'
            : 'bg-transparent text-fg hover:bg-white/[0.07]'
      )}
      onClick={onClick}
      aria-expanded={toggle ? undefined : open}
      aria-pressed={toggle ? !off : undefined}
      title={title}
    >
      <span className="relative flex items-center justify-center">
        {icon}
        {off && (
          <>
            <span className="pointer-events-none absolute top-1/2 left-1/2 h-[3px] w-[24px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-full bg-[#1a1922]" />
            <span className="pointer-events-none absolute top-1/2 left-1/2 h-[1.5px] w-[22px] -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-full bg-current" />
          </>
        )}
      </span>
      <span>{label}</span>
    </button>
  )
}

/** One aux capture (mic or camera) recorded in the renderer via MediaRecorder. */
interface AuxCapture {
  name: 'mic.webm' | 'camera.webm'
  recorder: MediaRecorder
  stream: MediaStream
  chunks: Blob[]
}

export default function RecorderWidget(): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('idle')
  const [menu, setMenu] = useState<{ kind: MenuKind; left: number; containerWidth: number } | null>(null)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [target, setTarget] = useState<CaptureTarget | null>(null)
  const [, setTargetLabel] = useState('Choose what to record')
  const [pickingWindow, setPickingWindow] = useState(false)
  const [count, setCount] = useState(3)
  const [elapsed, setElapsed] = useState(0)
  const [, setError] = useState<string | null>(null)
  const [systemAudio, setSystemAudio] = useState(false)
  const [audioApps, setAudioApps] = useState<AudioApp[]>([])
  const [audioAppIds, setAudioAppIds] = useState<string[]>([])

  // AV inputs: null means "don't record".
  const [cams, setCams] = useState<AvDevice[]>([])
  const [mics, setMics] = useState<AvDevice[]>([])
  const [cameraId, setCameraId] = useState<string | null>(null)
  const [micId, setMicId] = useState<string | null>(null)
  const [micNoise, setMicNoise] = useState(() => loadBool('widget.micNoise', true))
  const [micNoAgc, setMicNoAgc] = useState(() => loadBool('widget.micNoAgc', false))
  const [countdownSecs, setCountdownSecs] = useState(loadCountdownSecs)
  const [settingsView, setSettingsView] = useState<'root' | 'countdown'>('root')

  const auxRef = useRef<AuxCapture[]>([])

  useEffect(() => localStorage.setItem(COUNTDOWN_KEY, String(countdownSecs)), [countdownSecs])
  useEffect(() => localStorage.setItem('widget.micNoise', micNoise ? '1' : '0'), [micNoise])
  useEffect(() => localStorage.setItem('widget.micNoAgc', micNoAgc ? '1' : '0'), [micNoAgc])

  useEffect(() => {
    window.recorder.listDisplays().then((list) => {
      setDisplays(list)
      const primary = list.find((d) => d.isPrimary) ?? list[0]
      if (primary) {
        setTarget({ mode: 'display', displayId: primary.id })
        setTargetLabel(primary.label)
      }
    })
  }, [])

  // The widget window is a fixed, mostly-transparent canvas. Make it capture
  // the mouse only while the pointer is actually over the island (or an open
  // menu, whose backdrop is tagged too); otherwise stay click-through so the
  // empty area doesn't block apps behind. `data-widget-ui` marks interactive
  // subtrees; elementFromPoint on every (forwarded) mousemove hit-tests them.
  useEffect(() => {
    let interactive = false
    const setInteractive = (next: boolean): void => {
      if (next === interactive) return
      interactive = next
      window.recorder.setWidgetInteractive(next)
    }
    const onMove = (e: MouseEvent): void => {
      const el = document.elementFromPoint(e.clientX, e.clientY)
      setInteractive(!!el?.closest('[data-widget-ui]'))
    }
    window.addEventListener('mousemove', onMove)
    return () => {
      window.removeEventListener('mousemove', onMove)
      window.recorder.setWidgetInteractive(false)
    }
  }, [])

  // --- Menus ----------------------------------------------------------------

  const panelRef = useRef<HTMLDivElement | null>(null)
  const triggerRefs = useRef<Partial<Record<MenuKind, HTMLButtonElement | null>>>({})

  const toggleMenu = (kind: MenuKind): void => {
    setError(null)
    if (kind === 'settings') setSettingsView('root')
    if (kind === 'camera') void listMediaDevices('videoinput').then(setCams)
    if (kind === 'mic') void listMediaDevices('audioinput').then(setMics)
    if (kind === 'audio') void window.recorder.listAudioApps().then(setAudioApps)
    setMenu((m) => {
      if (m?.kind === kind) return null
      const trigger = triggerRefs.current[kind]
      const panel = panelRef.current
      const prect = panel?.getBoundingClientRect()
      const left = trigger && prect ? trigger.getBoundingClientRect().left - prect.left : 0
      return { kind, left, containerWidth: prect?.width ?? 0 }
    })
  }

  /** Start mic/camera MediaRecorders alongside the screen capture sidecar. */
  const startAux = async (): Promise<void> => {
    auxRef.current = []
    const wanted: { name: AuxCapture['name']; constraints: MediaStreamConstraints }[] = []
    if (micId) {
      wanted.push({
        name: 'mic.webm',
        constraints: {
          audio: {
            deviceId: { exact: micId },
            noiseSuppression: micNoise,
            echoCancellation: micNoise,
            autoGainControl: !micNoAgc
          }
        }
      })
    }
    if (cameraId) {
      wanted.push({
        name: 'camera.webm',
        constraints: { video: { deviceId: { exact: cameraId }, width: 1280, height: 720 } }
      })
    }
    for (const { name, constraints } of wanted) {
      try {
        const stream = await navigator.mediaDevices.getUserMedia(constraints)
        const recorder = new MediaRecorder(stream, {
          mimeType: name === 'mic.webm' ? 'audio/webm' : 'video/webm'
        })
        const capture: AuxCapture = { name, recorder, stream, chunks: [] }
        recorder.ondataavailable = (e) => {
          if (e.data.size > 0) capture.chunks.push(e.data)
        }
        recorder.start(1000)
        auxRef.current.push(capture)
      } catch (err) {
        console.error(`${name} capture failed`, err)
      }
    }
  }

  /** Stop aux recorders and persist their tracks into the recording folder. */
  const flushAux = async (save: boolean): Promise<void> => {
    const captures = auxRef.current
    auxRef.current = []
    for (const capture of captures) {
      try {
        if (capture.recorder.state !== 'inactive') {
          await new Promise<void>((resolve) => {
            capture.recorder.onstop = () => resolve()
            capture.recorder.stop()
          })
        }
        if (save && capture.chunks.length > 0) {
          const buffer = await new Blob(capture.chunks).arrayBuffer()
          await window.recorder.saveAuxCapture(capture.name, buffer)
        }
      } catch (err) {
        console.error(`${capture.name} save failed`, err)
      } finally {
        capture.stream.getTracks().forEach((t) => t.stop())
      }
    }
  }

  const stop = async (): Promise<void> => {
    setPhase('starting')
    try {
      // Persist companion tracks first: the sidecar keeps the folder alive
      // until stopRecording resolves.
      await flushAux(true)
      await window.recorder.stopRecording()
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err))
    }
    setPhase('idle')
    setElapsed(0)
  }

  // The global stop shortcut / main-process errors. `stop` is re-read via a ref
  // so we don't resubscribe every render.
  useEffect(() => {
    const offStop = window.recorder.onStopRequested(() => void stop())
    const offErr = window.recorder.onRecordingError((m) => setError(m))
    return () => {
      offStop()
      offErr()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => {
    if (phase !== 'recording') return
    const startedAt = Date.now()
    const timer = setInterval(() => setElapsed((Date.now() - startedAt) / 1000), 200)
    return () => clearInterval(timer)
  }, [phase])

  // Countdown, then start.
  useEffect(() => {
    if (phase !== 'countdown') return
    if (count <= 0) {
      if (!target) {
        setPhase('idle')
        return
      }
      void (async () => {
        setPhase('starting')
        try {
          await window.recorder.startRecording({
            ...target,
            systemAudio,
            audioApps: systemAudio ? [] : audioAppIds
          })
          // Companion tracks start once the sidecar reports frames flowing, so
          // their clocks line up with the video's t=0 (within ~100ms).
          await startAux()
          setElapsed(0)
          setPhase('recording')
        } catch (err) {
          setError(err instanceof Error ? err.message : String(err))
          setPhase('idle')
        }
      })()
      return
    }
    const t = setTimeout(() => setCount((c) => c - 1), 700)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [phase, count, target, systemAudio, audioAppIds, micId, cameraId])

  const startCountdown = (): void => {
    if (!target) return
    setError(null)
    setMenu(null)
    setCount(countdownSecs)
    setPhase('countdown')
  }

  const cancel = async (): Promise<void> => {
    await flushAux(false)
    await window.recorder.cancelRecording()
    setPhase('idle')
    setElapsed(0)
  }

  /** Dismiss the widget entirely (idle-state ✕). */
  const close = (): void => {
    setError(null)
    setMenu(null)
    window.recorder.hideWidget()
  }

  const pickDisplayMode = (): void => {
    setError(null)
    if (displays.length <= 1) {
      const d = displays[0]
      if (d) {
        setTarget({ mode: 'display', displayId: d.id })
        setTargetLabel(d.label)
      }
      setMenu(null)
    } else {
      toggleMenu('display')
    }
  }

  const pickWindowMode = async (): Promise<void> => {
    setError(null)
    setMenu(null)
    setPickingWindow(true)
    try {
      const win = await window.recorder.selectWindow()
      if (win) {
        setTarget({ mode: 'window', windowId: win.id })
        setTargetLabel(`${win.app} · ${win.title}`)
        // Clicking a window in the picker is a commit: start the same countdown
        // the record button uses (the countdown effect reads the target we just
        // set), so recording begins without a second click.
        setCount(countdownSecs)
        setPhase('countdown')
      } else {
        // Cancelled (Esc / right-click): drop window mode back to the display
        // default rather than leaving the toolbar stuck on Window.
        const primary = displays.find((d) => d.isPrimary) ?? displays[0]
        if (primary) {
          setTarget({ mode: 'display', displayId: primary.id })
          setTargetLabel(primary.label)
        } else {
          setTarget(null)
          setTargetLabel('Choose what to record')
        }
      }
    } finally {
      setPickingWindow(false)
    }
  }

  const pickArea = async (): Promise<void> => {
    setError(null)
    setMenu(null)
    const rect = await window.recorder.selectArea()
    if (rect) {
      setTarget({ mode: 'area', rect })
      setTargetLabel(`Area · ${Math.round(rect.width)}×${Math.round(rect.height)}`)
    }
  }

  const mode = target?.mode ?? 'display'

  const menuContent = (kind: MenuKind): React.ReactNode => {
    switch (kind) {
      case 'display':
        return displays.map((d) => (
          <WidgetMenuItem
            key={d.id}
            checked={target?.mode === 'display' && target.displayId === d.id}
            hint={`${d.width}×${d.height}`}
            onSelect={() => {
              setTarget({ mode: 'display', displayId: d.id })
              setTargetLabel(d.label)
              setMenu(null)
            }}
          >
            {d.label}
            {d.isPrimary ? ' (primary)' : ''}
          </WidgetMenuItem>
        ))
      case 'device':
        return (
          <>
            <WidgetMenuItem disabled>No USB connected iOS devices</WidgetMenuItem>
            <WidgetMenuItem disabled>No USB connected iPadOS devices</WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem onSelect={() => setMenu(null)}>How to record iOS or iPadOS device?</WidgetMenuItem>
          </>
        )
      case 'camera':
        return (
          <>
            {cams.length === 0 && <WidgetMenuItem disabled>No cameras found</WidgetMenuItem>}
            {cams.map((c) => (
              <WidgetMenuItem
                key={c.id}
                checked={cameraId === c.id}
                onSelect={() => {
                  setCameraId(c.id)
                  setMenu(null)
                }}
              >
                {c.label}
              </WidgetMenuItem>
            ))}
            <WidgetMenuSeparator />
            <WidgetMenuItem
              checked={cameraId === null}
              onSelect={() => {
                setCameraId(null)
                setMenu(null)
              }}
            >
              Don&apos;t record camera
            </WidgetMenuItem>
          </>
        )
      case 'mic':
        return (
          <>
            {mics.length === 0 && <WidgetMenuItem disabled>No microphones found</WidgetMenuItem>}
            {mics.map((m) => (
              <WidgetMenuItem
                key={m.id}
                checked={micId === m.id}
                onSelect={() => {
                  setMicId(m.id)
                  setMenu(null)
                }}
              >
                {m.label}
              </WidgetMenuItem>
            ))}
            <WidgetMenuSeparator />
            <WidgetMenuItem checked={micNoise} onSelect={() => setMicNoise((v) => !v)}>
              Reduce noise and normalize volume
            </WidgetMenuItem>
            <WidgetMenuItem checked={micNoAgc} onSelect={() => setMicNoAgc((v) => !v)}>
              Disable auto gain control
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem
              checked={micId === null}
              onSelect={() => {
                setMicId(null)
                setMenu(null)
              }}
            >
              Don&apos;t record microphone
            </WidgetMenuItem>
          </>
        )
      case 'audio':
        return (
          <>
            <WidgetMenuItem checked={systemAudio} onSelect={() => setSystemAudio((v) => !v)}>
              All system audio
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            {audioApps.length === 0 && <WidgetMenuItem disabled>No apps with audio found</WidgetMenuItem>}
            {audioApps.map((a) => (
              <WidgetMenuItem
                key={a.id}
                checked={systemAudio || audioAppIds.includes(a.id)}
                disabled={systemAudio}
                onSelect={() =>
                  setAudioAppIds((prev) =>
                    prev.includes(a.id) ? prev.filter((id) => id !== a.id) : [...prev, a.id]
                  )
                }
              >
                {a.name}
              </WidgetMenuItem>
            ))}
          </>
        )
      case 'settings':
        if (settingsView === 'countdown') {
          return (
            <>
              <WidgetMenuItem onSelect={() => setSettingsView('root')}>‹ Recording countdown</WidgetMenuItem>
              <WidgetMenuSeparator />
              {COUNTDOWN_CHOICES.map((secs) => (
                <WidgetMenuItem
                  key={secs}
                  checked={countdownSecs === secs}
                  onSelect={() => {
                    setCountdownSecs(secs)
                    setMenu(null)
                  }}
                >
                  {secs === 0 ? 'Off' : `${secs} seconds`}
                </WidgetMenuItem>
              ))}
            </>
          )
        }
        return (
          <>
            <WidgetMenuItem disabled checked>
              Hide desktop icons in recorded video
            </WidgetMenuItem>
            <WidgetMenuItem disabled checked>
              Hide dock icon while recording
            </WidgetMenuItem>
            <WidgetMenuItem disabled checked>
              Highlight recorded area during recording
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem disabled checked>
              Open quick share widget after recording
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem disabled hint="⌥⌘/">
              Show speaker notes
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem hint={countdownSecs === 0 ? 'Off ›' : `${countdownSecs}s ›`} onSelect={() => setSettingsView('countdown')}>
              Recording countdown
            </WidgetMenuItem>
            <WidgetMenuItem disabled hint="›">
              Advanced
            </WidgetMenuItem>
            <WidgetMenuSeparator />
            <WidgetMenuItem disabled>Settings…</WidgetMenuItem>
          </>
        )
    }
  }

  const idlePanel = (
    <div className="relative flex w-max flex-col">
      {menu && (
        <WidgetMenu
          left={menu.left}
          containerWidth={menu.containerWidth}
          width={menu.kind === 'settings' ? 300 : 280}
          onClose={() => setMenu(null)}
        >
          {menuContent(menu.kind)}
        </WidgetMenu>
      )}

      <div ref={panelRef} className={cn(WIDGET_GLASS, 'flex w-max flex-col overflow-hidden rounded-[20px]')}>
        <div className="flex items-center gap-2.5 py-2 pr-2.5 pl-3">
          <button
            type="button"
            className="flex h-8 w-8 flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-none bg-white/[0.06] text-[12px] text-fg-dim transition-colors duration-150 hover:bg-white/[0.12] hover:text-fg"
            onClick={close}
            title="Close recorder"
            aria-label="Close recorder"
          >
            ✕
          </button>

          <div className="flex flex-shrink-0 gap-0.5 rounded-[13px] bg-black/20 p-1" role="group" aria-label="Capture source">
            <ModeButton
              icon={<DisplayIcon size={18} />}
              label="Display"
              active={mode === 'display' || menu?.kind === 'display'}
              onClick={pickDisplayMode}
              title="Record a display"
              refCb={(el) => (triggerRefs.current.display = el)}
            />
            <ModeButton
              icon={<WindowIcon size={18} />}
              label="Window"
              active={mode === 'window' || pickingWindow}
              onClick={() => void pickWindowMode()}
              title="Record a window — hover to pick"
            />
            <ModeButton
              icon={<AreaIcon size={18} />}
              label="Area"
              active={mode === 'area'}
              onClick={() => void pickArea()}
              title="Record a selected area"
            />
            <ModeButton
              icon={<DeviceIcon size={18} />}
              label="Device"
              active={menu?.kind === 'device'}
              onClick={() => toggleMenu('device')}
              title="Record an iOS or iPadOS device"
              refCb={(el) => (triggerRefs.current.device = el)}
            />
          </div>

          <div className="flex flex-shrink-0 gap-0.5 rounded-[13px] bg-black/20 p-1" role="group" aria-label="Inputs">
            <AvTile
              icon={<CameraIcon size={18} />}
              label="Camera"
              off={cameraId === null}
              open={menu?.kind === 'camera'}
              onClick={() => toggleMenu('camera')}
              title="Choose a camera"
              refCb={(el) => (triggerRefs.current.camera = el)}
            />
            <AvTile
              icon={<MicIcon size={18} />}
              label="Mic"
              off={micId === null}
              open={menu?.kind === 'mic'}
              onClick={() => toggleMenu('mic')}
              title="Choose a microphone"
              refCb={(el) => (triggerRefs.current.mic = el)}
            />
            <AvTile
              icon={<AudioIcon size={18} />}
              label="Audio"
              off={!systemAudio && audioAppIds.length === 0}
              open={menu?.kind === 'audio'}
              onClick={() => toggleMenu('audio')}
              title="Choose which audio to capture"
              refCb={(el) => (triggerRefs.current.audio = el)}
            />
          </div>

          <div className="flex flex-shrink-0 rounded-[13px] bg-black/20 p-1" role="group" aria-label="Settings">
            <AvTile
              icon={<GearIcon size={18} />}
              label="Settings"
              open={menu?.kind === 'settings'}
              onClick={() => toggleMenu('settings')}
              title="Recording settings"
              refCb={(el) => (triggerRefs.current.settings = el)}
            />
          </div>

          <button
            type="button"
            className="group flex h-[46px] w-[46px] flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-2 border-white/80 bg-transparent transition-[border-color,transform] duration-150 enabled:hover:scale-105 enabled:hover:border-white disabled:cursor-default disabled:opacity-35"
            onClick={startCountdown}
            disabled={!target}
            title="Start recording"
            aria-label="Start recording"
          >
            <span className="h-[38px] w-[38px] rounded-full bg-rec transition-transform duration-150 group-enabled:group-hover:scale-95" />
          </button>
        </div>

      </div>
    </div>
  )

  const content =
    phase === 'countdown' ? (
      <WidgetCountdown count={count} onCancel={() => setPhase('idle')} />
    ) : phase === 'recording' || (phase === 'starting' && target) ? (
      <RecordingControl elapsed={elapsed} onStop={() => void stop()} onCancel={() => void cancel()} />
    ) : (
      idlePanel
    )

  // The window is a fixed canvas; the island is bottom-anchored above the Dock
  // and its menus overlay the transparent space above it (no resize). The
  // padding is breathing room for the island's drop shadow. `data-widget-ui`
  // marks this subtree as the mouse-capturing region (see the mousemove effect).
  return (
    <div className={cn(WIDGET_BASE, 'items-end')}>
      <div data-widget-ui className="flex w-max flex-col items-center gap-1.5 px-8 pt-7 pb-10">
        {content}
      </div>
    </div>
  )
}
