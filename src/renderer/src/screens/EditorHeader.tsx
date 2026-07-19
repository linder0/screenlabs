import Titlebar from '@/components/Titlebar'
import { BackIcon, ExportIcon, BroadcastIcon } from '@/components/icons'
import { Button, cn } from '@/ui'

export interface EditorHeaderProps {
  title: string
  onBack: () => void
  onExport: () => void
  exportDisabled?: boolean
  /** Live program output (realtime stream sink) state + toggle. */
  liveActive?: boolean
  onToggleLive?: () => void
}

/**
 * The editor's top chrome: a back action on the left, the recording title
 * centered, and the export action on the right. Purely presentational — every
 * action is injected, so the header knows nothing about the pipeline. (Undo/redo
 * live in the timeline toolbar.)
 */
export default function EditorHeader({
  title,
  onBack,
  onExport,
  exportDisabled = false,
  liveActive = false,
  onToggleLive
}: EditorHeaderProps): React.JSX.Element {
  return (
    <Titlebar>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <Button
          variant="ghost"
          size="sm"
          className="no-drag h-7 gap-1.5 rounded-lg border-transparent px-2.5 py-0 text-[11px] hover:not-disabled:bg-white/[0.06] hover:not-disabled:text-fg"
          onClick={onBack}
          title="Back to home"
        >
          <BackIcon size={13} />
          Back
        </Button>
      </div>

      <div className="pointer-events-none absolute left-1/2 flex max-w-[50%] -translate-x-1/2 justify-center">
        <span className="truncate text-[13px] font-semibold text-fg-dim" title={title}>
          {title}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
        {onToggleLive && (
          <Button
            variant="secondary"
            size="sm"
            className={cn(
              'no-drag h-7 gap-1.5 rounded-lg px-2.5 py-0 text-[11px]',
              liveActive && 'bg-danger/20 text-danger hover:not-disabled:bg-danger/30'
            )}
            onClick={onToggleLive}
            title={liveActive ? 'Stop the live program output' : 'Start a live program output stream'}
            aria-pressed={liveActive}
          >
            <BroadcastIcon size={13} />
            {liveActive ? 'Live' : 'Go live'}
          </Button>
        )}
        <Button
          variant="secondary"
          size="sm"
          className="no-drag h-7 gap-1.5 rounded-lg px-2.5 py-0 text-[11px]"
          onClick={onExport}
          disabled={exportDisabled}
        >
          <ExportIcon size={13} />
          Export
        </Button>
      </div>
    </Titlebar>
  )
}
