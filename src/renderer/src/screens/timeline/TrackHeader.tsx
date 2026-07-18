import { AudioIcon, EyeIcon, LockIcon, TrashIcon } from '@/components/icons'
import { cn } from '@/ui'

export interface TrackHeaderProps {
  name: string
  icon: React.ReactNode
  hidden: boolean
  muted: boolean
  locked: boolean
  onToggle: (field: 'hidden' | 'muted' | 'locked') => void
  /** Overlay tracks can be dragged by their non-control header area. */
  onDragPointerDown?: (e: React.PointerEvent<HTMLDivElement>) => void
  dragging?: boolean
  /** Overlay tracks can be removed. */
  onRemove?: () => void
  /** Match the lane's height so headers stay aligned with their lanes. */
  className?: string
}

/** CapCut-style track header: name plus hide / mute / lock toggles. */
export default function TrackHeader({
  name,
  icon,
  hidden,
  muted,
  locked,
  onToggle,
  onDragPointerDown,
  dragging = false,
  onRemove,
  className
}: TrackHeaderProps): React.JSX.Element {
  return (
    <div
      className={cn(
        'group relative flex flex-col justify-center gap-0.5 overflow-hidden rounded-md border border-white/[0.07] bg-[#1d1d1a] px-2 shadow-[0_1px_2px_rgba(0,0,0,0.25)]',
        onDragPointerDown && 'cursor-grab active:cursor-grabbing',
        dragging && 'opacity-50',
        className
      )}
      onPointerDown={(e) => {
        if ((e.target as HTMLElement).closest('button')) return
        onDragPointerDown?.(e)
      }}
      title={onDragPointerDown ? `Drag to reorder ${name}` : undefined}
    >
      <div className="flex min-w-0 items-center gap-1.5 text-[9px] font-semibold tracking-[0.08em] text-fg-dim uppercase">
        <span className="flex-shrink-0 [&>svg]:block">{icon}</span>
        <span className="truncate">{name}</span>
      </div>
      <div className="flex items-center gap-0.5">
        <HeaderToggle
          active={hidden}
          title={hidden ? 'Show track' : 'Hide track'}
          onClick={() => onToggle('hidden')}
        >
          <EyeIcon size={12} />
        </HeaderToggle>
        <HeaderToggle active={muted} title={muted ? 'Unmute track' : 'Mute track'} onClick={() => onToggle('muted')}>
          <AudioIcon size={12} />
        </HeaderToggle>
        <HeaderToggle active={locked} title={locked ? 'Unlock track' : 'Lock track'} onClick={() => onToggle('locked')}>
          <LockIcon size={12} />
        </HeaderToggle>
      </div>
      {onRemove && (
        // Floats over the toggles row's right edge on hover — never reserves
        // layout space, so the track name gets the full gutter width.
        <button
          type="button"
          className="absolute right-1 bottom-1 flex h-[18px] w-[18px] cursor-pointer items-center justify-center rounded-[5px] bg-panel text-fg-dim opacity-0 transition-opacity group-hover:opacity-100 hover:bg-danger hover:text-white [&>svg]:block"
          onClick={onRemove}
          title="Delete track"
          aria-label={`Delete ${name} track`}
        >
          <TrashIcon size={11} />
        </button>
      )}
    </div>
  )
}

function HeaderToggle({
  active,
  title,
  onClick,
  children
}: {
  active: boolean
  title: string
  onClick: () => void
  children: React.ReactNode
}): React.JSX.Element {
  return (
    <button
      type="button"
      className={cn(
        'flex h-[17px] w-[17px] cursor-pointer items-center justify-center rounded-[5px] transition-colors [&>svg]:block',
        active ? 'bg-accent/25 text-accent' : 'text-fg-dim/60 hover:bg-white/[0.06] hover:text-fg'
      )}
      onClick={onClick}
      title={title}
      aria-pressed={active}
    >
      {children}
    </button>
  )
}
