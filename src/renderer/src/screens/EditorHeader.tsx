import Titlebar from '@/components/Titlebar'
import { BackIcon, ExportIcon, FolderIcon, RedoIcon, UndoIcon } from '@/components/icons'
import { Button, IconButton } from '@/ui'

export interface EditorHeaderProps {
  title: string
  onBack: () => void
  onOpenFolder: () => void
  onUndo: () => void
  onRedo: () => void
  canUndo: boolean
  canRedo: boolean
  onExport: () => void
  exportDisabled?: boolean
}

/**
 * The editor's top chrome: a file action on the left, the recording title
 * centered, and history + export actions on the right. Purely presentational —
 * every action is injected, so the header knows nothing about the pipeline.
 */
export default function EditorHeader({
  title,
  onBack,
  onOpenFolder,
  onUndo,
  onRedo,
  canUndo,
  canRedo,
  onExport,
  exportDisabled = false
}: EditorHeaderProps): React.JSX.Element {
  return (
    <Titlebar>
      <div className="flex min-w-0 flex-1 items-center gap-1">
        <IconButton className="no-drag" onClick={onBack} title="Back to home" aria-label="Back to home">
          <BackIcon size={20} />
        </IconButton>
        <IconButton className="no-drag" onClick={onOpenFolder} title="Open recording folder" aria-label="Open recording folder">
          <FolderIcon size={20} />
        </IconButton>
      </div>

      <div className="pointer-events-none absolute left-1/2 flex max-w-[50%] -translate-x-1/2 justify-center">
        <span className="truncate text-[13px] font-semibold text-fg-dim" title={title}>
          {title}
        </span>
      </div>

      <div className="flex min-w-0 flex-1 items-center justify-end gap-1.5">
        <IconButton className="no-drag" onClick={onUndo} disabled={!canUndo} title="Undo" aria-label="Undo">
          <UndoIcon size={20} />
        </IconButton>
        <IconButton className="no-drag" onClick={onRedo} disabled={!canRedo} title="Redo" aria-label="Redo">
          <RedoIcon size={20} />
        </IconButton>
        <Button variant="primary" size="sm" className="no-drag" onClick={onExport} disabled={exportDisabled}>
          <ExportIcon />
          Export
        </Button>
      </div>
    </Titlebar>
  )
}
