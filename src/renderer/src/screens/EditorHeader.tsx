import Titlebar from '@/components/Titlebar'
import { BackIcon, ExportIcon } from '@/components/icons'
import { Button } from '@/ui'

export interface EditorHeaderProps {
  title: string
  onBack: () => void
  onExport: () => void
  exportDisabled?: boolean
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
  exportDisabled = false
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
