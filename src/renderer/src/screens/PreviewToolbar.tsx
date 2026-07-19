import { ASPECTS, type AspectId } from '@/engine/types'
import {
  AspectIcon,
  ChevronDownIcon,
  CropIcon,
  EyeIcon,
  FilmIcon,
  GridIcon,
  ImageIcon,
  MaskIcon,
  TextIcon
} from '@/components/icons'
import { Button, Menu, MenuItem, SegmentButton, SegmentGroup } from '@/ui'

const PT_BTN = 'h-7 gap-1.5 rounded-lg px-2.5 py-0 text-[11px]'

interface PreviewToolbarProps {
  mode: 'project' | 'file'
  fileName: string | null
  onModeChange: (mode: 'project' | 'file') => void
  aspect: AspectId
  onAspectChange: (aspect: AspectId) => void
  cropActive: boolean
  cropApplied: boolean
  onToggleCrop: () => void
  onResetCrop: () => void
  onAddText: () => void
  onAddImage: () => void
  gridEnabled: boolean
  onToggleGrid: () => void
}

/** "Source" reads as "Auto" in the toolbar (matches Screen Studio). */
const labelFor = (id: AspectId): string =>
  id === 'source' ? 'Auto' : ASPECTS.find((a) => a.id === id)?.label ?? id

/**
 * The toolbar above the preview: output aspect-ratio dropdown, source crop,
 * and the future Mask action.
 */
export default function PreviewToolbar({
  mode,
  fileName,
  onModeChange,
  aspect,
  onAspectChange,
  cropActive,
  cropApplied,
  onToggleCrop,
  onResetCrop,
  onAddText,
  onAddImage,
  gridEnabled,
  onToggleGrid
}: PreviewToolbarProps): React.JSX.Element {
  return (
    <div className="relative z-10 flex min-w-0 flex-shrink-0 flex-wrap items-center justify-center gap-editor-gap pb-editor-gap">
      <SegmentGroup
        className="max-w-[320px] items-center gap-0.5 rounded-[10px] bg-panel p-0.5"
        role="tablist"
        aria-label="Preview mode"
      >
        <SegmentButton
          active={mode === 'project'}
          className="h-7 flex-row gap-1.5 px-2.5 text-[11px] whitespace-nowrap"
          icon={<EyeIcon size={13} />}
          onClick={() => onModeChange('project')}
          role="tab"
          aria-selected={mode === 'project'}
        >
          Preview
        </SegmentButton>
        <SegmentButton
          active={mode === 'file'}
          className="h-7 min-w-0 flex-row gap-1.5 px-2.5 text-[11px]"
          icon={<FilmIcon size={13} />}
          onClick={() => onModeChange('file')}
          disabled={!fileName}
          title={fileName ?? 'Select a file to preview'}
          role="tab"
          aria-selected={mode === 'file'}
        >
          <span className="max-w-[150px] truncate">{fileName ?? 'File'}</span>
        </SegmentButton>
      </SegmentGroup>

      {mode === 'project' && (
        <>
          <Menu
            trigger={({ toggle }) => (
              <Button size="sm" className={PT_BTN} onClick={toggle} title="Output aspect ratio">
                <AspectIcon size={13} />
                <span>{labelFor(aspect)}</span>
                <ChevronDownIcon size={12} />
              </Button>
            )}
          >
            {ASPECTS.map((a) => (
              <MenuItem key={a.id} active={a.id === aspect} onSelect={() => onAspectChange(a.id)}>
                {labelFor(a.id)}
              </MenuItem>
            ))}
          </Menu>

          <Button
            size="sm"
            className={PT_BTN}
            variant={cropActive ? 'primary' : 'secondary'}
            onClick={onToggleCrop}
            title={cropActive ? 'Finish cropping' : 'Crop the screen recording'}
            aria-pressed={cropActive}
          >
            <CropIcon size={13} />
            <span>{cropActive ? 'Done' : 'Crop'}</span>
          </Button>
          {cropActive && cropApplied && (
            <Button size="sm" className={PT_BTN} variant="ghost" onClick={onResetCrop} title="Reset crop">
              Reset
            </Button>
          )}
          <Button size="sm" className={PT_BTN} onClick={onAddText} title="Add text">
            <TextIcon size={13} />
            <span>Text</span>
          </Button>
          <Button size="sm" className={PT_BTN} onClick={onAddImage} title="Add image overlay">
            <ImageIcon size={13} />
            <span>Image</span>
          </Button>
          <Button
            size="sm"
            className={PT_BTN}
            variant={gridEnabled ? 'primary' : 'secondary'}
            onClick={onToggleGrid}
            title="Toggle alignment grid"
            aria-pressed={gridEnabled}
          >
            <GridIcon size={13} />
            <span>Grid</span>
          </Button>
          <Button size="sm" className={PT_BTN} disabled title="Mask (coming soon)">
            <MaskIcon size={13} />
            <span>Mask</span>
          </Button>
        </>
      )}
    </div>
  )
}
