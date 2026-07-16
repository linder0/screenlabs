import { useState } from 'react'
import { BACKGROUNDS, backgroundCss } from '@/engine/backgrounds'
import { ASPECTS, type StyleSettings } from '@/engine/types'
import type { AttentionSegment } from '@/engine/analyzer'
import { ApertureIcon, BgIcon, CursorIcon, ExportIcon, FrameIcon } from '@/components/icons'

type TabId = 'background' | 'frame' | 'camera' | 'cursor' | 'export'

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'background', label: 'Background', icon: <BgIcon /> },
  { id: 'frame', label: 'Frame', icon: <FrameIcon /> },
  { id: 'camera', label: 'Camera', icon: <ApertureIcon /> },
  { id: 'cursor', label: 'Cursor', icon: <CursorIcon /> },
  { id: 'export', label: 'Export', icon: <ExportIcon /> }
]

interface InspectorProps {
  style: StyleSettings
  onChange: (s: StyleSettings) => void
  segments: AttentionSegment[]
  duration: number
  currentTime: number
  onSeek: (t: number) => void
}

export default function Inspector({
  style,
  onChange,
  segments,
  duration,
  currentTime,
  onSeek
}: InspectorProps): React.JSX.Element {
  const [tab, setTab] = useState<TabId>('background')
  const set = <K extends keyof StyleSettings>(key: K, value: StyleSettings[K]): void =>
    onChange({ ...style, [key]: value })
  const pct = (v: number): string => `${Math.round(v * 100)}%`

  return (
    <div className="inspector">
      <div className="inspector-tabs">
        {TABS.map((t) => (
          <button
            key={t.id}
            className={`insp-tab${tab === t.id ? ' active' : ''}`}
            onClick={() => setTab(t.id)}
            title={t.label}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      <div className="inspector-body">
        {tab === 'background' && (
          <section>
            <h4>Background</h4>
            <div className="swatches">
              {BACKGROUNDS.map((b) => (
                <button
                  key={b.id}
                  title={b.label}
                  className={`swatch${style.background === b.id ? ' active' : ''}`}
                  style={{ background: backgroundCss(b.id) }}
                  onClick={() => set('background', b.id)}
                />
              ))}
            </div>
          </section>
        )}

        {tab === 'frame' && (
          <section>
            <h4>Frame</h4>
            <Slider label="Padding" value={style.padding} min={0} max={0.2} step={0.005} onChange={(v) => set('padding', v)} format={pct} />
            <Slider label="Corner radius" value={style.cornerRadius} min={0} max={40} step={1} onChange={(v) => set('cornerRadius', v)} format={(v) => `${v}px`} />
            <Slider label="Shadow" value={style.shadow} min={0} max={1} step={0.05} onChange={(v) => set('shadow', v)} format={pct} />
          </section>
        )}

        {tab === 'camera' && (
          <section>
            <h4>Auto Camera</h4>
            <Slider label="Zoom intensity" value={style.zoomIntensity} min={0} max={1} step={0.05} onChange={(v) => set('zoomIntensity', v)} format={pct} />
            <div className="zooms-header">
              {segments.length} zoom{segments.length === 1 ? '' : 's'} detected
            </div>
            <div className="zooms-list">
              {segments.length === 0 && <div className="zooms-empty">No clicks detected — try recording with some clicks.</div>}
              {segments.map((s, i) => {
                const active = currentTime >= s.start && currentTime <= s.end
                return (
                  <button key={i} className={`zoom-item${active ? ' active' : ''}`} onClick={() => onSeek(s.start)}>
                    <span className="zoom-index">{i + 1}</span>
                    <span className="zoom-time">
                      {s.start.toFixed(1)}s – {Math.min(s.end, duration).toFixed(1)}s
                    </span>
                    <span className="zoom-clicks">{s.clickCount} click{s.clickCount === 1 ? '' : 's'}</span>
                  </button>
                )
              })}
            </div>
          </section>
        )}

        {tab === 'cursor' && (
          <section>
            <h4>Cursor</h4>
            <Slider label="Size" value={style.cursorSize} min={0.5} max={3} step={0.1} onChange={(v) => set('cursorSize', v)} format={(v) => `${v.toFixed(1)}×`} />
            <p className="insp-note">The cursor is redrawn from recorded motion — smoothed, scaled with zoom, and shown crisp at any size.</p>
          </section>
        )}

        {tab === 'export' && (
          <section>
            <h4>Aspect Ratio</h4>
            <div className="aspect-grid">
              {ASPECTS.map((a) => (
                <button
                  key={a.id}
                  className={`aspect-btn${style.aspect === a.id ? ' active' : ''}`}
                  onClick={() => set('aspect', a.id)}
                >
                  <span className={`aspect-glyph a-${a.id.replace(':', '-')}`} />
                  {a.label}
                </button>
              ))}
            </div>
            <p className="insp-note">
              Reframing is late-bound: the camera path is recomputed for the new shape rather than cropping pixels.
            </p>
          </section>
        )}
      </div>
    </div>
  )
}

interface SliderProps {
  label: string
  value: number
  min: number
  max: number
  step: number
  onChange: (v: number) => void
  format?: (v: number) => string
}

function Slider({ label, value, min, max, step, onChange, format }: SliderProps): React.JSX.Element {
  return (
    <label className="slider-field">
      <span className="slider-label">
        {label}
        <span className="slider-value">{format ? format(value) : value}</span>
      </span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => onChange(Number(e.target.value))} />
    </label>
  )
}
