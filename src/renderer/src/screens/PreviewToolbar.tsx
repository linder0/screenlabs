import { ASPECTS, type AspectId } from '@/engine/types'
import { AspectIcon, ChevronDownIcon, CropIcon, MaskIcon } from '@/components/icons'
import { Button, Menu, MenuItem } from '@/ui'

const PT_BTN = 'gap-[7px] rounded-[9px] px-3 py-[7px]'

interface PreviewToolbarProps {
  aspect: AspectId
  onAspectChange: (aspect: AspectId) => void
}

/** "Source" reads as "Auto" in the toolbar (matches Screen Studio). */
const labelFor = (id: AspectId): string =>
  id === 'source' ? 'Auto' : ASPECTS.find((a) => a.id === id)?.label ?? id

/**
 * The toolbar above the preview: output aspect-ratio dropdown, plus Crop and
 * Mask actions. Crop/Mask are placeholders until those features exist.
 */
export default function PreviewToolbar({ aspect, onAspectChange }: PreviewToolbarProps): React.JSX.Element {
  return (
    <div className="flex flex-shrink-0 items-center justify-center gap-2 pb-3">
      <Menu
        trigger={({ toggle }) => (
          <Button size="sm" className={PT_BTN} onClick={toggle} title="Output aspect ratio">
            <AspectIcon />
            <span>{labelFor(aspect)}</span>
            <ChevronDownIcon />
          </Button>
        )}
      >
        {ASPECTS.map((a) => (
          <MenuItem key={a.id} active={a.id === aspect} onSelect={() => onAspectChange(a.id)}>
            {labelFor(a.id)}
          </MenuItem>
        ))}
      </Menu>

      <Button size="sm" className={PT_BTN} disabled title="Crop (coming soon)">
        <CropIcon />
        <span>Crop</span>
      </Button>
      <Button size="sm" className={PT_BTN} disabled title="Mask (coming soon)">
        <MaskIcon />
        <span>Mask</span>
      </Button>
    </div>
  )
}
