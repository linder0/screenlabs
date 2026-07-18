import { ApertureIcon, AudioIcon, BgIcon, CaptionsIcon, CursorIcon, MotionIcon, SparklesIcon } from '@/components/icons'
import { SegmentButton, SegmentGroup, cn } from '@/ui'

export type TabId = 'background' | 'cursor' | 'transcript' | 'audio' | 'camera' | 'animation' | 'ai'

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'background', label: 'Background', icon: <BgIcon /> },
  { id: 'cursor', label: 'Cursor', icon: <CursorIcon /> },
  { id: 'transcript', label: 'Transcript', icon: <CaptionsIcon /> },
  { id: 'audio', label: 'Audio', icon: <AudioIcon size={18} /> },
  { id: 'camera', label: 'Camera', icon: <ApertureIcon /> },
  { id: 'animation', label: 'Animation', icon: <MotionIcon /> },
  { id: 'ai', label: 'AI', icon: <SparklesIcon /> }
]

/** The vertical tab-toggle rail. Lives on the right edge of the viewer, not in the panel. */
export function InspectorTabs({
  tab,
  onTab,
  className
}: {
  tab: TabId
  onTab: (t: TabId) => void
  className?: string
}): React.JSX.Element {
  return (
    <SegmentGroup className={cn('flex-col gap-2', className)}>
      {TABS.map((t) => (
        <SegmentButton
          key={t.id}
          icon={t.icon}
          active={tab === t.id}
          onClick={() => onTab(t.id)}
          title={t.label}
          className="h-10 w-10 justify-center"
        />
      ))}
    </SegmentGroup>
  )
}
