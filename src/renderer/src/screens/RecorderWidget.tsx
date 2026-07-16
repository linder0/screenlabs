import { useEffect, useState } from 'react'
import type { CaptureTarget, DisplayInfo, WindowInfo } from '@shared/types'
import {
  AreaIcon,
  AudioIcon,
  CameraIcon,
  DeviceIcon,
  DisplayIcon,
  MicIcon,
  WindowIcon
} from '@/components/icons'
import WidgetCountdown from './widget/WidgetCountdown'
import RecordingControl from './widget/RecordingControl'
import SourceList, { type SourceItem } from './widget/SourceList'

type Phase = 'idle' | 'countdown' | 'recording' | 'starting'
type Expanded = null | 'display' | 'window'

const SIZES = {
  collapsed: [720, 76],
  expanded: [720, 320],
  countdown: [260, 170],
  recording: [340, 68]
} as const

export default function RecorderWidget(): React.JSX.Element {
  const [phase, setPhase] = useState<Phase>('idle')
  const [expanded, setExpanded] = useState<Expanded>(null)
  const [displays, setDisplays] = useState<DisplayInfo[]>([])
  const [windows, setWindows] = useState<WindowInfo[]>([])
  const [target, setTarget] = useState<CaptureTarget | null>(null)
  const [targetLabel, setTargetLabel] = useState('Choose what to record')
  const [count, setCount] = useState(3)
  const [elapsed, setElapsed] = useState(0)
  const [error, setError] = useState<string | null>(null)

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

  // Keep the OS window sized to the current UI state.
  useEffect(() => {
    const [w, h] =
      phase === 'recording' || phase === 'starting'
        ? SIZES.recording
        : phase === 'countdown'
          ? SIZES.countdown
          : expanded
            ? SIZES.expanded
            : SIZES.collapsed
    window.recorder.resizeWidget(w, h)
  }, [phase, expanded])

  const stop = async (): Promise<void> => {
    setPhase('starting')
    try {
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

  // Countdown 3-2-1, then start.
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
          await window.recorder.startRecording(target)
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
  }, [phase, count, target])

  const startCountdown = (): void => {
    if (!target) return
    setError(null)
    setExpanded(null)
    setCount(3)
    setPhase('countdown')
  }

  const cancel = async (): Promise<void> => {
    await window.recorder.cancelRecording()
    setPhase('idle')
    setElapsed(0)
  }

  const pickDisplayMode = (): void => {
    setError(null)
    if (displays.length <= 1) {
      const d = displays[0]
      if (d) {
        setTarget({ mode: 'display', displayId: d.id })
        setTargetLabel(d.label)
      }
      setExpanded(null)
    } else {
      setExpanded((e) => (e === 'display' ? null : 'display'))
    }
  }

  const pickWindowMode = async (): Promise<void> => {
    setError(null)
    setExpanded('window')
    setWindows(await window.recorder.listWindows())
  }

  const pickArea = async (): Promise<void> => {
    setError(null)
    setExpanded(null)
    const rect = await window.recorder.selectArea()
    if (rect) {
      setTarget({ mode: 'area', rect })
      setTargetLabel(`Area · ${Math.round(rect.width)}×${Math.round(rect.height)}`)
    }
  }

  if (phase === 'countdown') {
    return <WidgetCountdown count={count} onCancel={() => setPhase('idle')} />
  }

  if (phase === 'recording' || (phase === 'starting' && target)) {
    return <RecordingControl elapsed={elapsed} onStop={() => void stop()} onCancel={() => void cancel()} />
  }

  const mode = target?.mode ?? 'display'

  const displayItems: SourceItem[] = displays.map((d) => ({
    key: d.id,
    icon: <DisplayIcon />,
    title: d.label,
    sub: `${d.width}×${d.height}${d.isPrimary ? ' · primary' : ''}`,
    onClick: () => {
      setTarget({ mode: 'display', displayId: d.id })
      setTargetLabel(d.label)
      setExpanded(null)
    }
  }))

  const windowItems: SourceItem[] = windows.map((w) => ({
    key: w.id,
    icon: <WindowIcon />,
    title: w.title,
    sub: w.app,
    onClick: () => {
      setTarget({ mode: 'window', windowId: w.id })
      setTargetLabel(`${w.app} · ${w.title}`)
      setExpanded(null)
    }
  }))

  return (
    <div className="widget widget-idle">
      <div className="widget-bar">
        <button className="w-close" onClick={() => void cancel()} title="Close">
          ✕
        </button>

        <div className="w-modes">
          <ModeBtn label="Display" icon={<DisplayIcon />} active={mode === 'display' && !expanded} onClick={pickDisplayMode} />
          <ModeBtn label="Window" icon={<WindowIcon />} active={expanded === 'window' || mode === 'window'} onClick={() => void pickWindowMode()} />
          <ModeBtn label="Area" icon={<AreaIcon />} active={mode === 'area'} onClick={() => void pickArea()} />
          <ModeBtn label="Device" icon={<DeviceIcon />} disabled />
        </div>

        <div className="w-divider" />

        <div className="w-options">
          <span className="w-opt disabled" title="Camera (coming soon)">
            <CameraIcon /> No camera
          </span>
          <span className="w-opt disabled" title="Microphone (coming soon)">
            <MicIcon /> Microphone
          </span>
          <span className="w-opt disabled" title="System audio (coming soon)">
            <AudioIcon /> System audio
          </span>
        </div>

        <button className="w-record" onClick={startCountdown} disabled={!target} title="Start recording">
          <span className="w-record-dot" />
        </button>
      </div>

      <div className="w-target">{error ? <span className="w-error">{error}</span> : targetLabel}</div>

      {expanded === 'display' && <SourceList items={displayItems} emptyText="No displays found." />}
      {expanded === 'window' && <SourceList items={windowItems} emptyText="No capturable windows found." />}
    </div>
  )
}

function ModeBtn({
  label,
  icon,
  active,
  disabled,
  onClick
}: {
  label: string
  icon: React.ReactNode
  active?: boolean
  disabled?: boolean
  onClick?: () => void
}): React.JSX.Element {
  return (
    <button
      className={`w-mode${active ? ' active' : ''}`}
      disabled={disabled}
      onClick={onClick}
      title={disabled ? `${label} (coming soon)` : label}
    >
      {icon}
      <span>{label}</span>
    </button>
  )
}
