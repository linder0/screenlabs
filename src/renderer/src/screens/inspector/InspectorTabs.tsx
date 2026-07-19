import {
  ApertureIcon,
  AudioIcon,
  BgIcon,
  CaptionsIcon,
  CursorIcon,
  SparklesIcon,
  TextIcon
} from '@/components/icons'
import { SegmentButton, SegmentGroup, cn } from '@/ui'

export type TabId = 'background' | 'cursor' | 'camera' | 'audio' | 'element' | 'transcript' | 'ai'

const TABS: { id: TabId; label: string; icon: React.ReactNode }[] = [
  { id: 'background', label: 'Background', icon: <BgIcon size={16} /> },
  { id: 'cursor', label: 'Cursor', icon: <CursorIcon size={16} /> },
  { id: 'camera', label: 'Camera', icon: <ApertureIcon size={16} /> },
  { id: 'audio', label: 'Audio', icon: <AudioIcon size={16} /> },
  { id: 'element', label: 'Element', icon: <TextIcon size={16} /> },
  { id: 'transcript', label: 'Transcript', icon: <CaptionsIcon size={16} /> },
  { id: 'ai', label: 'AI', icon: <SparklesIcon size={16} /> }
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
    <SegmentGroup className={cn('flex-col gap-1', className)}>
      {TABS.map((t) => (
        <SegmentButton
          key={t.id}
          icon={t.icon}
          active={tab === t.id}
          onClick={() => onTab(t.id)}
          title={t.label}
          className="h-8 w-8 justify-center"
        />
      ))}
    </SegmentGroup>
  )
}
