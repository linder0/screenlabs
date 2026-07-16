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
import { WIDGET_BASE, WIDGET_GLASS } from './widget/chrome'
import { SegmentButton, SegmentGroup, cn } from '@/ui'

const W_OPT = 'flex items-center gap-1.5 whitespace-nowrap text-[12px] text-fg-dim'
const W_MODE = 'gap-[3px] px-3 py-[7px] text-[11px]'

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
  const [systemAudio, setSystemAudio] = useState(false)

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
          await window.recorder.startRecording({ ...target, systemAudio })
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
  }, [phase, count, target, systemAudio])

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
    <div className={cn(WIDGET_BASE, 'flex-col gap-1.5 p-2')}>
      <div className={cn(WIDGET_GLASS, 'flex w-[700px] items-center gap-2 rounded-[18px] px-3 py-2')}>
        <button
          className="flex h-[30px] w-[30px] flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-none bg-white/[0.08] text-[12px] text-fg-dim hover:bg-white/[0.16] hover:text-fg"
          onClick={() => void cancel()}
          title="Close"
        >
          ✕
        </button>

        <SegmentGroup className="gap-1">
          <SegmentButton variant="solid" icon={<DisplayIcon />} active={mode === 'display' && !expanded} onClick={pickDisplayMode} title="Display" className={W_MODE}>
            Display
          </SegmentButton>
          <SegmentButton variant="solid" icon={<WindowIcon />} active={expanded === 'window' || mode === 'window'} onClick={() => void pickWindowMode()} title="Window" className={W_MODE}>
            Window
          </SegmentButton>
          <SegmentButton variant="solid" icon={<AreaIcon />} active={mode === 'area'} onClick={() => void pickArea()} title="Area" className={W_MODE}>
            Area
          </SegmentButton>
          <SegmentButton variant="solid" icon={<DeviceIcon />} disabled title="Device (coming soon)" className={W_MODE}>
            Device
          </SegmentButton>
        </SegmentGroup>

        <div className="mx-0.5 h-[34px] w-px bg-white/10" />

        <div className="flex min-w-0 flex-1 flex-col gap-[3px]">
          <span className={cn(W_OPT, 'opacity-45')} title="Camera (coming soon)">
            <CameraIcon /> No camera
          </span>
          <span className={cn(W_OPT, 'opacity-45')} title="Microphone (coming soon)">
            <MicIcon /> Microphone
          </span>
          <button
            className={cn(
              W_OPT,
              'cursor-pointer rounded-md border-none bg-transparent px-1.5 py-0.5 text-left transition-[background-color,color] duration-100 hover:text-fg',
              systemAudio && 'bg-accent/20 text-accent'
            )}
            onClick={() => setSystemAudio((v) => !v)}
            title="Capture system audio"
          >
            <AudioIcon /> System audio
          </button>
        </div>

        <button
          className="flex h-[46px] w-[46px] flex-shrink-0 cursor-pointer items-center justify-center rounded-full border-[3px] border-white/85 bg-transparent transition-transform duration-[80ms] enabled:hover:scale-[1.06] disabled:cursor-default disabled:opacity-40"
          onClick={startCountdown}
          disabled={!target}
          title="Start recording"
        >
          <span className="h-[30px] w-[30px] rounded-full bg-danger" />
        </button>
      </div>

      <div className="max-w-[680px] overflow-hidden rounded-lg bg-glass-dim px-3 py-1 text-[12px] text-ellipsis whitespace-nowrap text-fg-dim">
        {error ? <span className="text-danger-soft">{error}</span> : targetLabel}
      </div>

      {expanded === 'display' && <SourceList items={displayItems} emptyText="No displays found." />}
      {expanded === 'window' && <SourceList items={windowItems} emptyText="No capturable windows found." />}
    </div>
  )
}
